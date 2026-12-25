import { expect, test } from '@playwright/test';

test('serves the Society apartment icon for tabs and home screens', async ({ page, request }) => {
  await page.goto('/');
  const vector = page.locator('link[rel="icon"][type="image/svg+xml"]');
  await expect(vector).toHaveAttribute('href', 'icons/install-icon.svg');
  const source = await request.get('/icons/install-icon.svg');
  expect(source.headers()['content-type']).toContain('image/svg+xml');
  expect(await (await request.get('/favicon.svg')).body()).toEqual(await source.body());
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', 'icons/apple-touch-icon.png');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', 'manifest.webmanifest');
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.name).toBe('Sankrav Society');
  const files = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll(
    links => links.map(link => link.getAttribute('href')),
  );
  for (const path of [...files, ...manifest.icons.map((icon: { src: string }) => icon.src)]) {
    const response = await request.get(path);
    expect(response.ok(), path).toBe(true);
    expect(response.headers()['content-type'], path).toMatch(/^image\//);
  }
});
