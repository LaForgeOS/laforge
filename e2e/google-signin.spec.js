import { createHash } from 'node:crypto';
import { test, expect } from './test.js';

// Exercise the web path with the real SDK, stopping before it leaves for Google.
test.use({ signInWindow: true, serviceWorkers: 'block' });

test('Google sign-in uses the web callback from both the dialog and Profile', async ({ page, baseURL }) => {
  const app = new URL('/app/', baseURL);
  const attempts = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === app.origin) return route.continue();
    if (url.hostname.endsWith('.supabase.co') && url.pathname === '/auth/v1/authorize') {
      const q = url.searchParams;
      attempts.push([q.get('provider'), q.get('redirect_to'), q.get('scopes')]);
      return route.fulfill({ status: 204 });
    }
    return route.abort();
  });
  await page.goto('./');
  for (const count of [1, 2]) {
    if (count === 2) await page.evaluate(() => Router.navigate('#/profile'));
    const name = count === 1 ? 'Sign in with Google' : 'Continue with Google';
    const button = page.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    await button.press('Enter');
    await expect.poll(() => attempts.length).toBe(count);
    expect(attempts.at(-1)).toEqual(['google', app.href, null]);
  }
});

test('the built return page requests the current sign-in script', async ({ request }) => {
  const built = (await (await request.get('./')).text()).includes('nice.bundle.min.js');
  const html = await (await request.get('/desktop-return.html')).text();
  const js = await request.get('/desktop-return.js');
  expect(js.ok()).toBe(true);
  const tag = createHash('sha256').update(await js.body()).digest('hex').slice(0, 12);
  const src = '/desktop-return.js' + (built ? '?v=' + tag : '');
  expect(html).toContain(`<script src="${src}">`);
});

test('Open LaForge appears only when there is a result to return', async ({ page, baseURL }) => {
  const site = new URL(baseURL).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === site ? route.continue() : route.abort());
  await page.goto('/desktop-return.html');
  const open = page.locator('#open-app');
  await expect(open).toHaveCount(1);
  await expect(open).toBeHidden({ timeout: 2000 });

  // Capture the handoff in memory so the system never opens an installed app.
  const link = await page.evaluate(() => {
    let result;
    DesktopReturn.run({ search: '?code=example', hash: '', pathname: '/desktop-return' },
      url => { result = url; }, () => {});
    return result;
  });
  expect(link).toBe('laforge://auth?code=example');
  await expect(open).toBeVisible();
  await expect(open).toHaveAttribute('href', link);
  await expect(page.getByRole('heading')).toHaveText('Finish signing in');
});
