import { test, expect } from './test.js';

// Only the SDK builds the redirect. No browser follows it to a provider.
test.use({ signInWindow: true, serviceWorkers: 'block' });
test('Microsoft uses the email scope in the sign-in window and Profile', async ({ page }) => {
  const redirects = [];
  await page.route(/supabase\.co\//, async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/auth/v1/settings') {
      return route.fulfill({ json: { external: { azure: true } }, headers: {
        'access-control-allow-origin': '*', 'access-control-allow-headers': '*',
      } });
    }
    if (url.pathname === '/auth/v1/authorize') {
      redirects.push([url.searchParams.get('provider'), url.searchParams.get('scopes'), url.searchParams.get('redirect_to')]);
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await page.goto('./');
  const back = new URL('/app/', page.url()).href;
  const button = page.getByRole('button', { name: 'Sign in with Microsoft', exact: true });
  for (let n = 1; n <= 2; n++) {
    if (n === 2) await page.evaluate(() => Router.navigate('#/profile'));
    await expect(button).toBeVisible();
    for (const tab of ['signup', 'signin']) {
      await page.locator(`.auth-tab[data-tab="${tab}"]`).click();
      const buttons = page.locator('.auth-providers:visible button');
      await expect(buttons).toHaveCount(2);
      const [google, microsoft] = await buttons.evaluateAll(list => list.map(b => {
        const { left, top, width } = b.getBoundingClientRect();
        return { name: b.title, left, top, width };
      }));
      expect([google.name, microsoft.name]).toEqual(['Google', 'Microsoft']);
      expect(google.left).toBeLessThan(microsoft.left);
      expect(google.top).toBe(microsoft.top);
      expect(Math.abs(google.width - microsoft.width)).toBeLessThan(1);
    }
    await button.press('Enter');
    await expect.poll(() => redirects.length).toBe(n);
    expect(redirects.at(-1)).toEqual(['azure', 'email', back]);
  }
});
