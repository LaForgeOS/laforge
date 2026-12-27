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

test('an expired browser return explains how to restart in the app', async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.goto('./#error=invalid_request&error_code=bad_oauth_state&error_description=OAuth+state+has+expired');
  const notice = page.locator('#am-why');
  await expect(notice).toBeVisible();
  await expect(notice).toHaveText(/expired.*app.*close this tab/i);
  await expect(page).not.toHaveURL(/error/);
});

test('Android explains an interrupted Google sign-in in both the dialog and Profile', async ({ page, baseURL }) => {
  const origin = new URL(baseURL).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(() => {
    window.Capacitor = {
      isNativePlatform: () => true, getPlatform: () => 'android',
      nativePromise: async (plugin, method) => {
        if (plugin === 'WebAuth' && method === 'start') throw { code: 'NO_CALLBACK', message: 'private details' };
      },
    };
  });
  await page.goto('./');
  for (const id of ['am-si-error', 'si-error']) {
    if (id === 'si-error') await page.evaluate(() => { AuthModal.close(); Router.navigate('#/profile'); });
    const error = page.locator('#' + id);
    const google = page.getByRole('button', { name: /^(Sign in|Continue) with Google$/ });
    await google.click();
    await expect(error).toHaveText('If Google is still open, finish signing in there. Otherwise, tap Google again.');
    await expect(error).toBeVisible();
    await expect(google).toBeEnabled();
  }
});

// The source server keeps the marketing site under /site. The production
// build moves its pages and their root-relative assets to the site root.
async function siteRoot(request) {
  const app = await request.get('./');
  expect(app.ok()).toBe(true);
  return (await app.text()).includes('nice.bundle.min.js') ? '' : '/site';
}

test('the return page requests the current sign-in script', async ({ request }) => {
  const root = await siteRoot(request);
  const html = await (await request.get(root + '/desktop-return.html')).text();
  const js = await request.get(root + '/desktop-return.js');
  expect(js.ok()).toBe(true);
  const tag = createHash('sha256').update(await js.body()).digest('hex').slice(0, 12);
  const src = '/desktop-return.js' + (root ? '' : '?v=' + tag);
  expect(html).toContain(`<script src="${src}">`);
});

test('Open LaForge appears only when there is a result to return', async ({ page, request, baseURL }) => {
  const root = await siteRoot(request);
  const site = new URL(baseURL).origin;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== site) return route.abort();
    if (root && ['/desktop-return.js', '/style.css'].includes(url.pathname)) {
      url.pathname = root + url.pathname;
      return route.continue({ url: url.href });
    }
    return route.continue();
  });
  await page.goto(root + '/desktop-return.html');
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
