import { expect, test } from '@playwright/test';

test('persists the selected palette and mode independently of Retail', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveAttribute('data-theme', 'light');
  const logo = page.getByRole('img', { name: 'Sankrav Society' });
  await expect(logo).toHaveAttribute('src', 'brand/logo.svg');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);

  const appearanceBtn = page.getByRole('button', { name: 'Appearance' });
  await appearanceBtn.click();
  await page.getByText('Dark', { exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'dark');
  for (const name of ['IB-Default', 'Indigo Ink', 'Cobalt', 'Graphite', 'Lagoon']) {
    await page.getByTitle(name, { exact: true }).click();
    await expect(root).toHaveAttribute('data-palette', name.toLowerCase().replace(' ', '-'));
  }

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in to Sankrav Society' })).toBeVisible();
  await expect(logo).toHaveAttribute('src', 'brand/logo-on-dark.svg');
  await expect(logo).toHaveJSProperty('complete', true);
  expect(await logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await expect(root).toHaveAttribute('data-palette', 'lagoon');
  await expect(root).toHaveCSS('background-color', 'rgb(12, 32, 36)');
  await expect(root).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => localStorage.getItem('sankrav-retail.theme.v1'))).toBeNull();

  await appearanceBtn.click();
  await page.getByText('Light', { exact: true }).click();
  await expect(root).toHaveAttribute('data-theme', 'light');
  await page.getByText('System', { exact: true }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveAttribute('data-theme', 'dark');
});
