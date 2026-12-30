import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

interface MockCommunity {
  id: string;
  name: string;
  roles: string[];
  version: number;
  canRename: boolean;
}

interface MockOwner {
  unitNumber: string;
  ownerName: string;
  mobile: string;
  email: string | null;
}

const ID_A = '11111111-1111-4111-8111-111111111111';
const SESSION_TAG_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

async function mockAuth(page: Page, sessionTag = SESSION_TAG_A): Promise<void> {
  await page.route('**/api/auth/session', route =>
    route.fulfill({ json: { authenticated: true, sessionTag } }),
  );
  await page.route('**/api/auth/csrf', route => route.fulfill({ json: { token: 'csrf-token' } }));
}

async function expectNoSeriousA11yViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const severe = results.violations.filter(v => v.impact === 'critical' || v.impact === 'serious');
  expect(severe).toEqual([]);
}

function buildOwnersPage(owners: readonly MockOwner[], url: string) {
  const parsed = new URL(url);
  const q = (parsed.searchParams.get('q') ?? '').trim().toLowerCase();
  const limit = Number(parsed.searchParams.get('limit') ?? '25') || 25;
  const after = parsed.searchParams.get('after');
  const sorted = [...owners].sort((a, b) =>
    a.unitNumber.toUpperCase().localeCompare(b.unitNumber.toUpperCase()),
  );
  const filtered = q
    ? sorted.filter(
        o =>
          o.unitNumber.toLowerCase().includes(q) ||
          o.ownerName.toLowerCase().includes(q) ||
          o.mobile.includes(q.replace(/[\s-]/g, '')) ||
          (o.email?.toLowerCase().includes(q) ?? false),
      )
    : sorted;
  const start = after ? filtered.findIndex(o => o.unitNumber.toUpperCase() > after) : 0;
  const slice = start < 0 ? [] : filtered.slice(start, start + limit);
  const hasMore = start >= 0 && start + limit < filtered.length;
  return {
    totalCount: owners.length,
    filteredCount: filtered.length,
    items: slice,
    nextCursor: hasMore ? slice[slice.length - 1].unitNumber.toUpperCase() : null,
  };
}

async function setupWizardRoutes(page: Page) {
  await mockAuth(page);
  const communities: MockCommunity[] = [];
  const owners: MockOwner[] = [];
  const createPayloads: Record<string, unknown>[] = [];
  let rejectFirstCreate = true;

  await page.route('**/api/communities', async route => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: communities.map(({ id, name, roles }) => ({ id, name, roles })) });
    }
    expect(route.request().headers()['x-session-tag']).toBe(SESSION_TAG_A);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    createPayloads.push(body);
    if (rejectFirstCreate) {
      rejectFirstCreate = false;
      return route.fulfill({
        status: 400,
        json: { code: 'Community.InvalidOwners', fields: ['owners[0].mobile'] },
      });
    }
    const created: MockCommunity = {
      id: ID_A,
      name: String(body['name']),
      roles: ['Administrator'],
      version: 1,
      canRename: true,
    };
    communities.push(created);
    if (Array.isArray(body['owners'])) {
      owners.push(...(body['owners'] as MockOwner[]));
    }
    return route.fulfill({ status: 201, json: created });
  });

  await page.route(`**/api/communities/${ID_A}/owners*`, async route =>
    route.fulfill({ json: buildOwnersPage(owners, route.request().url()) }),
  );

  await page.route(`**/api/communities/${ID_A}`, route => {
    const found = communities.find(c => c.id === ID_A);
    return found ? route.fulfill({ json: found }) : route.fulfill({ status: 404 });
  });

  return { createPayloads };
}

test('completes 2-step apartment + owners wizard with Back state-select preservation and indexed 400 recovery', async ({
  page,
}) => {
  const { createPayloads } = await setupWizardRoutes(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/app');
  await expect(page).toHaveURL(/\/app\/communities\/new$/);

  await page.locator('#create-community-name').fill('Sri Sai Avenue');
  await page.locator('#create-community-address').fill('Plot 14, Madhapur, Hyderabad');
  await page.locator('#create-community-state').selectOption('IN-TG');
  await page.locator('#create-community-pin').fill('500081');
  await page.locator('#create-community-phone').fill('98765 43210');
  await page.locator('#create-community-email').fill('office@srisai.org');

  await page.getByRole('button', { name: 'Next' }).click();
  expect(createPayloads).toHaveLength(0);
  await expect(page.getByText('Add up to 100 flats per save.')).toBeVisible();
  await expectNoSeriousA11yViolations(page);

  const rows = page.locator('tr.owner-row');
  await rows.nth(0).locator('input').nth(0).fill('A-101');
  await rows.nth(0).locator('input').nth(1).fill('Ananya Rao');
  await rows.nth(0).locator('input').nth(2).fill('98765 43210');

  await page.getByRole('button', { name: 'Add another owner' }).click();
  await expect(rows.nth(1).locator('input').nth(0)).toBeFocused();
  await rows.nth(1).locator('input').nth(0).fill('B-204');
  await rows.nth(1).locator('input').nth(1).fill('Ravi Kumar');
  await rows.nth(1).locator('input').nth(2).fill('98765 43211');
  await rows.nth(1).locator('input').nth(3).fill('ravi@example.com');

  // Verify Back preserves both rows AND visibly restores the selected state in the recreated <select>
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('button', { name: 'Finish' })).toHaveCount(0);
  await expect(page.locator('#create-community-state')).toHaveValue('IN-TG');
  await expect(page.getByText('2 flats ready in step 2')).toBeVisible();

  await page.getByRole('button', { name: 'Next' }).click();
  await expect(rows.nth(0).locator('input').nth(0)).toHaveValue('A-101');

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(rows.nth(0).locator('input').nth(2)).toHaveAttribute('aria-invalid', 'true');
  await rows.nth(0).locator('input').nth(2).fill('98765 43212');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(page).toHaveURL(new RegExp(`/app/communities/${ID_A}$`));
  await expect(page.locator('.communities-notice')).toContainText('Sri Sai Avenue created with 2 flats saved.');
  await expect(page.getByRole('heading', { name: 'Registered flats' })).toBeVisible();
  await expect(page.locator('.register-panel__count')).toHaveText('2 flats');
  await expect(page.locator('tr.register-row')).toHaveCount(2);
  await expect(page.locator('.register-table')).toContainText('Ananya Rao');
  await expect(page.locator('.register-table')).toContainText('+91 98765 43212');
  await expect(page.locator('.register-table')).toContainText('ravi@example.com');
  await expectNoSeriousA11yViolations(page);
  expect(createPayloads[1]['owners']).toEqual([
    { unitNumber: 'A-101', ownerName: 'Ananya Rao', mobile: '+919876543212', email: null },
    { unitNumber: 'B-204', ownerName: 'Ravi Kumar', mobile: '+919876543211', email: 'ravi@example.com' },
  ]);
});

async function setupTwoTabRoutes(tabs: readonly Page[]) {
  const current: MockCommunity = {
    id: ID_A,
    name: 'Sri Sai Avenue',
    roles: ['Administrator'],
    version: 1,
    canRename: true,
  };
  const storedOwners: MockOwner[] = [];
  const addOwnersPayloads: Record<string, unknown>[] = [];
  let rejectFirst = true;
  let signedOut = false;

  for (const tab of tabs) {
    await tab.route('**/api/auth/session', route =>
      signedOut
        ? route.fulfill({ status: 401 })
        : route.fulfill({ json: { authenticated: true, sessionTag: SESSION_TAG_A } }),
    );
    await tab.route('**/api/auth/csrf', route => route.fulfill({ json: { token: 'csrf-token' } }));
    await tab.route('**/api/auth/logout', route => {
      signedOut = true;
      return route.fulfill({ status: 204 });
    });
    await tab.route('**/api/communities', route =>
      route.fulfill({ json: [{ id: current.id, name: current.name, roles: current.roles }] }),
    );
    await tab.route(`**/api/communities/${ID_A}`, route => route.fulfill({ json: current }));
    await tab.route(`**/api/communities/${ID_A}/owners*`, route => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ json: buildOwnersPage(storedOwners, route.request().url()) });
      }
      const body = route.request().postDataJSON() as Record<string, unknown>;
      addOwnersPayloads.push(body);
      if (rejectFirst) {
        rejectFirst = false;
        return route.fulfill({
          status: 409,
          json: { code: 'Community.UnitExists', fields: ['owners[0].unitNumber'] },
        });
      }
      if (Array.isArray(body['owners'])) {
        storedOwners.push(...(body['owners'] as MockOwner[]));
      }
      return route.fulfill({ status: 200, json: current });
    });
  }
  return { addOwnersPayloads };
}

test('adds owners later on 390px mobile with backdrop Keep editing, 409 recovery, and cross-tab logout clearing', async ({
  context,
}) => {
  const page = await context.newPage();
  const tabB = await context.newPage();
  const { addOwnersPayloads } = await setupTwoTabRoutes([page, tabB]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/app/communities/${ID_A}`);
  await page.getByRole('link', { name: 'Add owners in community settings' }).click();
  await expect(page.locator('.summary-dl')).toContainText('0 flats added yet');
  await page.getByRole('button', { name: 'Add owners' }).click();

  const dialogForm = page.locator('#add-community-owners-form');
  await expect(dialogForm).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expectNoSeriousA11yViolations(page);

  const modalRow = dialogForm.locator('tr.owner-row').first();
  await modalRow.locator('input').nth(0).fill('A-101');
  await modalRow.locator('input').nth(1).fill('Meera Nair');
  await modalRow.locator('input').nth(2).fill('98765 43219');

  await page.locator('.cdk-overlay-backdrop.ib-modal-backdrop').click({ position: { x: 5, y: 5 }, force: true });
  await expect(page.getByRole('button', { name: 'Keep editing' })).toBeVisible();
  await page.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialogForm).toBeVisible();
  await expect(modalRow.locator('input').nth(0)).toHaveValue('A-101');

  await page.getByRole('button', { name: 'Save' }).click();
  await expect(modalRow.locator('input').nth(0)).toHaveAttribute('aria-invalid', 'true');

  await modalRow.locator('input').nth(0).fill('C-301');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(dialogForm).toHaveCount(0);
  await expect(page.locator('.communities-notice')).toContainText('Saved 1 flat for Sri Sai Avenue.');
  await expect(page.locator('.summary-dl')).toContainText('1 flat');
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.locator('.register-table')).toContainText('Meera Nair');
  expect(addOwnersPayloads).toHaveLength(2);

  await tabB.setViewportSize({ width: 1280, height: 800 });
  await tabB.goto(`/app/communities/${ID_A}`);
  await expect(tabB.locator('.register-table')).toContainText('Meera Nair');
  await tabB.getByRole('button', { name: 'Account and appearance' }).click();
  await tabB.getByRole('button', { name: 'Sign out' }).click();
  await expect(tabB).toHaveURL(/\/sign-in$/);
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.locator('.register-table')).toHaveCount(0);
});
