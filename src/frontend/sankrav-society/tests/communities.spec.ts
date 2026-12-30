import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

interface MockCommunity {
  id: string;
  name: string;
  roles: string[];
  version: number;
  canRename: boolean;
}

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

async function mockAuth(page: Page, sessionTag = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'): Promise<void> {
  await page.route('**/api/auth/session', route => route.fulfill({ json: { authenticated: true, sessionTag } }));
  await page.route('**/api/auth/csrf', route => route.fulfill({ json: { token: 'csrf-token' } }));
}

const EMPTY_PAGE = { totalCount: 0, filteredCount: 0, items: [], nextCursor: null };

async function expectNoSeriousA11yViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  const severe = results.violations.filter(v => v.impact === 'critical' || v.impact === 'serious');
  expect(severe).toEqual([]);
}

async function fillStep1(page: Page): Promise<void> {
  await page.locator('#create-community-name').fill('Sri Sai Avenue');
  await page.locator('#create-community-address').fill('Plot 14, Madhapur\nHyderabad');
  await page.locator('#create-community-state').selectOption('IN-TG');
  await page.locator('#create-community-pin').fill('500081');
  await page.locator('#create-community-phone').fill('98765 43210');
  await page.locator('#create-community-email').fill('Office.Admin@SriSai.org');
}

test('onboards zero-membership user with six fields, retries uncertain POST with same requestId, and opens as admin', async ({
  page,
}) => {
  await mockAuth(page);
  const communities: MockCommunity[] = [];
  const createPayloads: Record<string, unknown>[] = [];
  let failFirstCreate = true;

  await page.route('**/api/communities', async route => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: communities.map(({ id, name, roles }) => ({ id, name, roles })) });
    }
    expect(route.request().headers()['x-csrf']).toBe('csrf-token');
    const body = route.request().postDataJSON() as Record<string, unknown>;
    createPayloads.push(body);
    if (failFirstCreate) {
      failFirstCreate = false;
      return route.fulfill({ status: 503 });
    }
    const created: MockCommunity = {
      id: ID_A,
      name: String(body['name']),
      roles: ['Administrator'],
      version: 1,
      canRename: true,
    };
    communities.push(created);
    return route.fulfill({ status: 201, json: created });
  });

  await page.route(`**/api/communities/${ID_A}`, route => {
    const found = communities.find(c => c.id === ID_A);
    return found ? route.fulfill({ json: found }) : route.fulfill({ status: 404 });
  });
  await page.route(`**/api/communities/${ID_A}/owners*`, route => route.fulfill({ json: EMPTY_PAGE }));

  await page.goto('/app');
  await expect(page).toHaveURL(/\/app\/communities\/new$/);
  await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.locator('#create-community-name')).toBeFocused();
  await fillStep1(page);
  await expectNoSeriousA11yViolations(page);

  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page.getByRole('heading', { name: 'No residents added yet' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(createPayloads).toHaveLength(0);

  await page.getByRole('button', { name: 'Finish' }).click();
  await page.getByRole('button', { name: 'I’ll add later' }).click();
  await expect(page.getByRole('alert')).toContainText('Your entries are still here');
  await page.getByRole('button', { name: 'Retry same submission' }).click();

  await expect(page).toHaveURL(new RegExp(`/app/communities/${ID_A}$`));
  await expect(page.locator('.communities-notice')).toContainText('Sri Sai Avenue created. You can add owners anytime.');
  expect(createPayloads).toHaveLength(2);
  expect(createPayloads[1]['requestId']).toBe(createPayloads[0]['requestId']);
  expect('owners' in createPayloads[1]).toBe(false);
});

async function mockRenameWithOneConflict(page: Page, store: readonly MockCommunity[]): Promise<void> {
  let forceConflict = true;
  await page.route('**/api/communities/*', route => {
    const id = route.request().url().split('/').pop() ?? '';
    const item = store.find(c => c.id === id.toLowerCase());
    if (!item) {
      return route.fulfill({ status: 404 });
    }
    if (route.request().method() === 'PATCH') {
      const { name, version } = route.request().postDataJSON() as { name: string; version: number };
      if (forceConflict) {
        forceConflict = false;
        item.name = 'Sri Sai Phase 1';
        item.version = 2;
        return route.fulfill({ status: 409, json: { code: 'Community.VersionConflict' } });
      }
      expect(version).toBe(2);
      item.name = name;
      item.version = version + 1;
      return route.fulfill({ json: item });
    }
    return route.fulfill({ json: item });
  });
}

test('supports keyboard/mobile switching, back navigation, rename 409 recovery, non-admin restriction, and a11y', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await mockAuth(page);
  const store: MockCommunity[] = [
    { id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true },
    { id: ID_B, name: 'Sri Sai Avenue', roles: ['Owner'], version: 1, canRename: false },
  ];
  let listCalls = 0;

  await page.route('**/api/communities', route => {
    listCalls++;
    return route.fulfill({ json: store.map(({ id, name, roles }) => ({ id, name, roles })) });
  });
  await page.route('**/api/communities/*/owners*', route => route.fulfill({ json: EMPTY_PAGE }));
  await mockRenameWithOneConflict(page, store);

  await page.goto('/app');
  await expect(page).toHaveURL(/\/app\/communities$/);
  expect(listCalls).toBe(1);
  // Duplicate names show stable references, never contact details, and zero horizontal overflow on 360px
  await expect(page.getByText('Ref 11111111')).toBeVisible();
  await expect(page.getByText('Ref 22222222')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expectNoSeriousA11yViolations(page);

  // Open B (non-admin) -> Rename and Add owners hidden
  await page.locator(`a[href="/app/communities/${ID_B}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/app/communities/${ID_B}$`));
  await expect(page.getByRole('button', { name: /Rename/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Add owners/ })).toHaveCount(0);

  // Switch via keyboard to A (admin)
  await page.getByRole('button', { name: 'Switch community' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/app/communities/${ID_A}$`));
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('link', { name: 'Community settings', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/communities/${ID_A}/settings$`));
  const renameBtn = page.getByRole('button', { name: 'Rename community' });
  await expect(renameBtn).toBeVisible();

  // Dark theme accessibility check on settings (open mobile drawer -> Dark -> close drawer)
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByText('Dark', { exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'Close menu' }).click();
  await expect(page.locator('.settings-note')).toHaveCSS('color', 'rgb(209, 213, 219)');
  await expectNoSeriousA11yViolations(page);
  await renameBtn.click();
  await page.locator('#rename-community-name').fill('Sri Sai Residency');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('alert')).toContainText('Sri Sai Phase 1');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.summary-dl')).toContainText('Sri Sai Residency');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Sri Sai Residency', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/app/communities/${ID_B}$`));
});

test('keeps two tabs independently scoped to different communities across reload', async ({ context }) => {
  const communities: MockCommunity[] = [
    { id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true },
    { id: ID_B, name: 'Lotus Heights', roles: ['Owner'], version: 1, canRename: false },
  ];

  const tabA = await context.newPage();
  const tabB = await context.newPage();
  let nonAdminOwnerRequests = 0;
  for (const tab of [tabA, tabB]) {
    await mockAuth(tab);
    await tab.route('**/api/communities', route =>
      route.fulfill({ json: communities.map(({ id, name, roles }) => ({ id, name, roles })) }),
    );
    await tab.route('**/api/communities/*/owners*', route => {
      if (route.request().url().includes(ID_B)) {
        nonAdminOwnerRequests++;
      }
      return route.fulfill({ json: EMPTY_PAGE });
    });
    await tab.route('**/api/communities/*', route => {
      const id = route.request().url().split('/').pop() ?? '';
      const found = communities.find(c => c.id === id);
      return found ? route.fulfill({ json: found }) : route.fulfill({ status: 404 });
    });
  }

  await tabA.goto(`/app/communities/${ID_A}`);
  await tabB.goto(`/app/communities/${ID_B}`);
  await expect(tabA.getByRole('heading', { name: 'Sri Sai Avenue', exact: true })).toBeVisible();
  await expect(tabA.getByRole('heading', { name: 'Registered flats' })).toBeVisible();
  await expect(tabB.getByRole('heading', { name: 'Lotus Heights', exact: true })).toBeVisible();
  expect(nonAdminOwnerRequests).toBe(0);

  await Promise.all([tabA.reload(), tabB.reload()]);
  await expect(tabA.getByRole('heading', { name: 'Sri Sai Avenue', exact: true })).toBeVisible();
  await expect(tabA.getByRole('heading', { name: 'Registered flats' })).toBeVisible();
  await expect(tabB.getByRole('heading', { name: 'Lotus Heights', exact: true })).toBeVisible();
  expect(nonAdminOwnerRequests).toBe(0);
});

test('reloads switcher list cleanly after delayed list is invalidated by a successful rename', async ({ page }) => {
  await mockAuth(page);
  const store: MockCommunity[] = [
    { id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true },
    { id: ID_B, name: 'Lotus Heights', roles: ['Owner'], version: 1, canRename: false },
  ];

  let releaseFirstList!: () => void;
  const firstListGate = new Promise<void>(resolve => {
    releaseFirstList = resolve;
  });
  let listCount = 0;

  await page.route('**/api/communities', async route => {
    listCount++;
    if (listCount === 1) {
      await firstListGate;
      return route.fulfill({
        json: [
          { id: ID_A, name: 'Sri Sai Avenue', roles: ['Administrator'] },
          { id: ID_B, name: 'Lotus Heights', roles: ['Owner'] },
        ],
      });
    }
    return route.fulfill({ json: store.map(({ id, name, roles }) => ({ id, name, roles })) });
  });

  await page.route('**/api/communities/*/owners*', route => route.fulfill({ json: EMPTY_PAGE }));
  await page.route('**/api/communities/*', route => {
    const id = route.request().url().split('/').pop() ?? '';
    const item = store.find(c => c.id === id);
    if (!item) {
      return route.fulfill({ status: 404 });
    }
    if (route.request().method() === 'PATCH') {
      const { name, version } = route.request().postDataJSON() as { name: string; version: number };
      item.name = name;
      item.version = version + 1;
      return route.fulfill({ json: item });
    }
    return route.fulfill({ json: item });
  });

  await page.goto(`/app/communities/${ID_A}`);
  await expect(page.getByRole('heading', { name: 'Sri Sai Avenue', exact: true })).toBeVisible();

  // Open Switch community while first list is delayed, press Escape
  await page.getByRole('button', { name: 'Switch community' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');

  // Rename A successfully
  await page.getByRole('button', { name: 'Account and appearance' }).click();
  await page.getByRole('link', { name: 'Community settings', exact: true }).click();
  await page.getByRole('button', { name: 'Rename community' }).click();
  await page.locator('#rename-community-name').fill('Sri Sai Updated');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.summary-dl')).toContainText('Sri Sai Updated');

  // Release delayed first list, then reopen switcher -> must reload and show BOTH communities!
  releaseFirstList();
  await page.getByRole('button', { name: 'Switch community' }).click();
  await expect(page.getByRole('menuitem', { name: 'Sri Sai Updated' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Lotus Heights' })).toBeVisible();
});

test('wraps 120-character unbroken community names without horizontal overflow at 360px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await mockAuth(page);
  const longName = 'W'.repeat(120);
  const renamedLong = 'M'.repeat(120);
  const current: MockCommunity = {
    id: ID_A,
    name: longName,
    roles: ['Administrator'],
    version: 1,
    canRename: true,
  };

  await page.route('**/api/communities', route =>
    route.fulfill({ json: [{ id: current.id, name: current.name, roles: current.roles }] }),
  );
  await page.route(`**/api/communities/${ID_A}/owners*`, route => route.fulfill({ json: EMPTY_PAGE }));
  await page.route(`**/api/communities/${ID_A}`, route => {
    if (route.request().method() === 'PATCH') {
      const { name, version } = route.request().postDataJSON() as { name: string; version: number };
      current.name = name;
      current.version = version + 1;
    }
    return route.fulfill({ json: current });
  });

  // Home with 120x 'W'
  await page.goto(`/app/communities/${ID_A}`);
  await expect(page.getByRole('heading', { name: longName, exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // Switch community open with 120x 'W'
  await page.getByRole('button', { name: 'Switch community' }).click();
  await expect(page.getByRole('menu')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.keyboard.press('Escape');

  // Rename to 120x 'M' so workspace summary AND success notice banner display 120 unbroken chars
  await page.goto(`/app/communities/${ID_A}/settings`);
  await page.getByRole('button', { name: 'Rename community' }).click();
  await page.locator('#rename-community-name').fill(renamedLong);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.locator('.summary-dl')).toContainText(renamedLong);
  await expect(page.getByRole('status')).toContainText(renamedLong);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // My communities list with 120x 'M' (via bottom nav on 360px mobile)
  await page.getByRole('link', { name: 'Communities', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/communities$/);
  await expect(page.getByText(renamedLong, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  // 120-char unbroken search empty state wraps cleanly inside its container at 360px
  await page.getByRole('searchbox', { name: 'Filter communities' }).fill('Q'.repeat(120));
  const emptyMsg = page.locator('.directory-empty');
  await expect(emptyMsg).toBeVisible();
  const emptyOverflow = await emptyMsg.evaluate(el => el.scrollWidth > el.clientWidth);
  expect(emptyOverflow).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('keeps desktop account popover accessible, traps mobile drawer focus, and keeps route nav state accurate', async ({
  page,
}) => {
  await mockAuth(page);
  const current: MockCommunity = {
    id: ID_A,
    name: 'Sri Sai Avenue',
    roles: ['Administrator'],
    version: 1,
    canRename: true,
  };
  await page.route('**/api/communities', route =>
    route.fulfill({ json: [{ id: current.id, name: current.name, roles: current.roles }] }),
  );
  await page.route(`**/api/communities/${ID_A}/owners*`, route => route.fulfill({ json: EMPTY_PAGE }));
  await page.route(`**/api/communities/${ID_A}`, route => route.fulfill({ json: current }));

  // Desktop: open Account popover -> axe clean; navigate Home -> New -> breadcrumb updates to Add an apartment
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/app/communities/${ID_A}`);
  await expect(page.locator('.header-crumb__current')).toHaveText('Sri Sai Avenue');
  await page.getByRole('button', { name: 'Account and appearance' }).click();
  await expect(page.getByRole('dialog', { name: 'Account and appearance' })).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.getByRole('link', { name: 'Community settings', exact: true }).click();
  await expect(page.locator('.header-crumb__current')).toHaveText('Community settings');
  await expect(page.getByRole('dialog', { name: 'Account and appearance' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Community workspace' })).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.locator('.sidebar-nav').getByRole('link', { name: 'Community home' }).click();
  await expect(page.locator('.header-crumb__current')).toHaveText('Sri Sai Avenue');

  await page.locator('.shell-sidebar a[href="/app/communities/new"]').click();
  await expect(page).toHaveURL(/\/app\/communities\/new$/);
  await expect(page.locator('.header-crumb__current')).toHaveText('Add an apartment');
  await expect(page.getByRole('button', { name: 'Switch community' })).toHaveCount(0);

  // Mobile 360px: on directory only Communities is active; drawer traps focus and restores it on Escape
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/app/communities');
  await expect(page.locator('.mobile-bottom-nav [aria-current="page"]')).toHaveCount(1);
  await expect(page.locator('.mobile-bottom-nav [aria-current="page"]')).toHaveText('Communities');

  const openMenu = page.getByRole('button', { name: 'Open menu' });
  await openMenu.click();
  await expect(page.locator('.ib-sheet-drawer')).toBeVisible();
  const focusInDrawer = () => page.evaluate(() => Boolean(document.activeElement?.closest('.ib-sheet-drawer')));
  await expect.poll(focusInDrawer).toBe(true);
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    expect(await focusInDrawer()).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('.ib-sheet-drawer')).toHaveCount(0);
  await expect(openMenu).toBeFocused();
});
