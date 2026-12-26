import { expect, test } from '@playwright/test';

const COMMUNITY_ID = '11111111-1111-4111-8111-111111111111';

for (const width of [360, 1280]) {
  test(`tab-bound login, reload, and sign-out at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    let signedIn = false;
    let digest = '';
    await page.route('**/api/auth/session', route =>
      route.fulfill({
        status: signedIn ? 200 : 401,
        json: signedIn ? { authenticated: true, sessionTag: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } : { authenticated: false },
      }),
    );
    await page.route('**/api/auth/csrf', route => route.fulfill({ json: { token: 'proof' } }));
    await page.route('**/api/communities', route =>
      route.fulfill({
        status: signedIn ? 200 : 401,
        json: signedIn ? [{ id: COMMUNITY_ID, name: 'Sri Sai Avenue', roles: ['Administrator'] }] : undefined,
      }),
    );
    await page.route(`**/api/communities/${COMMUNITY_ID}`, route =>
      route.fulfill({
        status: signedIn ? 200 : 401,
        json: signedIn
          ? {
              id: COMMUNITY_ID,
              name: 'Sri Sai Avenue',
              roles: ['Administrator'],
              version: 1,
              canRename: true,
            }
          : undefined,
      }),
    );
    await page.route('**/auth/identity/start', route => {
      const request = route.request();
      expect(request.headers()['x-csrf']).toBe('proof');
      digest = request.postDataJSON().tabDigest;
      expect(request.postDataJSON()).toEqual({ returnPage: '/app', tabDigest: digest, requireMfa: true });
      return route.fulfill({ json: { navigationUrl: '/sign-in?complete=1' } });
    });
    await page.route('**/auth/identity/complete', async route => {
      const { tabSecret } = route.request().postDataJSON();
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(tabSecret));
      expect(Buffer.from(hash).toString('base64url')).toBe(digest);
      signedIn = true;
      await route.fulfill({ status: 204 });
    });
    await page.route('**/api/auth/logout', route => {
      expect(route.request().headers()['x-csrf']).toBe('proof');
      expect(route.request().headers()['x-session-tag']).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      signedIn = false;
      return route.fulfill({ status: 204 });
    });

    await page.goto('/app');
    const signIn = page.getByRole('button', { name: 'Sign in with Sankrav Identity' });
    await signIn.click();
    await expect(page).toHaveURL(new RegExp(`/app/communities/${COMMUNITY_ID}$`));
    await expect(page.getByRole('heading', { name: 'Sri Sai Avenue', exact: true })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('society.login.tab'))).toBeNull();
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sri Sai Avenue', exact: true })).toBeVisible();
    if (width < 960) {
      await page.getByRole('button', { name: 'Open menu' }).click();
    } else {
      await page.getByRole('button', { name: 'Account and appearance' }).click();
    }
    await page.getByRole('button', { name: 'Sign out of Society' }).click();
    await expect(signIn).toBeEnabled();
    await page.goto('/sign-in?complete=1');
    await expect(page.getByRole('alert')).toContainText('Start again');
    await expect(page).toHaveURL(/\/sign-in$/);
  });
}

test('clears callback errors and handles outages', async ({ page }) => {
  await page.route('**/api/auth/session', route => route.fulfill({ status: 503 }));
  await page.goto('/sign-in?error=identity');
  await expect(page.getByRole('alert')).toContainText('Start again');
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('temporarily unavailable');
});
