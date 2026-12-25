import { test, expect } from './test.js';
import { SIZES, form, onlyAt } from './devices.js';

/**
 * The page is as tall as the screen, whatever stands over it: the offline
 * and update banners, or the phone app's status bar. Pinned here: with that
 * room taken the page does not scroll, so typing in a chat can't leave its
 * title under the clock, as it did in the iPad app.
 */
test.beforeEach(async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
});

for (const [size, use] of Object.entries(SIZES)) {
  test(`fits the screen under a banner, ${size}`, async ({ page }) => {
    onlyAt(size);
    if (!form()) await page.setViewportSize(use.viewport);
    await page.goto('./');
    await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
    await page.evaluate(() => document.documentElement.style.setProperty('--app-banner-height', '40px'));
    for (const route of ['#/', '#/settings', '#/docs', '#/models']) {
      await page.evaluate((r) => Router.navigate(r), route);
      await page.waitForFunction(() => !!Router.drawn());
      const got = await page.evaluate(() => {
        window.scrollTo(0, 999);
        return { over: document.documentElement.scrollHeight - innerHeight, scrolled: scrollY, main: Math.round(document.querySelector('.app-main').getBoundingClientRect().bottom - innerHeight) };
      });
      expect(got, route).toEqual({ over: 0, scrolled: 0, main: 0 });
    }
  });
}
