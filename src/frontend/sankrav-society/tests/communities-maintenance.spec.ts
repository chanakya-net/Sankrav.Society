import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const ID = '11111111-1111-4111-8111-111111111111';
const SESSION_TAG = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const COMMUNITY = { id: ID, name: 'Sri Sai Avenue', roles: ['Administrator'], version: 1, canRename: true };

async function expectNoSeriousA11yViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')).toEqual([]);
}

async function mockSociety(page: Page) {
  const flats = ['A-101', 'A-102', 'B/204'].map(unitNumber => ({
    unitNumber,
    ownerName: 'Ananya Rao',
    mobile: '+919876543210',
    email: null,
    monthlyMaintenance: null as number | null,
  }));
  await page.route('**/api/auth/session', route =>
    route.fulfill({ json: { authenticated: true, sessionTag: SESSION_TAG } }),
  );
  await page.route('**/api/auth/csrf', route => route.fulfill({ json: { token: 'csrf-token' } }));
  await page.route('**/api/communities', route => route.fulfill({ json: [COMMUNITY] }));
  await page.route(`**/api/communities/${ID}`, route => route.fulfill({ json: COMMUNITY }));
  await page.route(`**/api/communities/${ID}/owners*`, route =>
    route.fulfill({
      json: { totalCount: flats.length, filteredCount: flats.length, items: flats, nextCursor: null },
    }),
  );
  await page.route(`**/api/communities/${ID}/units/maintenance`, route => {
    expect(route.request().method()).toBe('PUT');
    const body = route.request().postDataJSON() as { unitNumber: string; amount: number | null };
    for (const flat of flats.filter(row => row.unitNumber === body.unitNumber)) {
      flat.monthlyMaintenance = body.amount;
    }
    return route.fulfill({ json: body });
  });
  await page.route(`**/api/communities/${ID}/maintenance`, route => {
    expect(route.request().method()).toBe('PUT');
    expect(route.request().headers()['x-session-tag']).toBe(SESSION_TAG);
    const { amount } = route.request().postDataJSON() as { amount: number };
    const unset = flats.filter(flat => flat.monthlyMaintenance === null);
    const kept = flats
      .filter(flat => flat.monthlyMaintenance !== null && flat.monthlyMaintenance !== amount)
      .map(flat => ({ unitNumber: flat.unitNumber, amount: flat.monthlyMaintenance }));
    for (const flat of unset) {
      flat.monthlyMaintenance = amount;
    }
    return route.fulfill({ json: { filledCount: unset.length, keptCount: kept.length, kept } });
  });
}

for (const { name, width, height } of [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`sets one flat, fills the rest and highlights the kept flat on ${name}`, async ({ page }) => {
    await mockSociety(page);
    await page.setViewportSize({ width, height });
    await page.goto(`/app/communities/${ID}`);
    await expect(page.locator('.register-row', { hasText: 'Not set' })).toHaveCount(3);

    await page.getByRole('button', { name: 'Edit monthly maintenance for flat B/204' }).click();
    const flatAmount = page.locator('#flat-maintenance-amount');
    await expect(flatAmount).toBeFocused();
    await expectNoSeriousA11yViolations(page);
    await flatAmount.fill('3,500');
    await flatAmount.press('Enter');
    await expect(page.locator('.communities-notice')).toContainText('Saved monthly maintenance for flat B/204.');

    await page.getByRole('button', { name: 'Set same amount for all' }).click();
    await page.locator('#fill-maintenance-amount').fill('2500');
    await page.getByRole('button', { name: 'Fill flats' }).click();
    await expect(page.locator('.fill-summary')).toHaveText('2 flats were filled.');
    await expect(page.locator('.kept-list__item')).toHaveText(/B\/204\s*kept ₹3,500/);
    await expectNoSeriousA11yViolations(page);
    await page.getByRole('button', { name: 'Done' }).click();

    const kept = page.locator('.register-row--kept');
    await expect(kept).toHaveCount(1);
    await expect(kept).toContainText('B/204');
    await expect(kept).toContainText('₹3,500');
    await expect(kept).toContainText('Not overwritten');
    await expect(page.locator('.register-row', { hasText: '₹2,500' })).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expectNoSeriousA11yViolations(page);
    await page.locator('.register-panel').screenshot({ path: test.info().outputPath('register.png') });

    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(kept).toHaveCount(0);
  });
}
