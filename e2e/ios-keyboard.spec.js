import { test, expect } from './test.js';

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ context, page, baseURL }) => {
  test.skip(test.info().project.name !== 'iphone', 'iPhone WKWebView keyboard geometry');
  const local = new URL(baseURL);
  expect(['localhost', '127.0.0.1', '[::1]']).toContain(local.hostname);
  await context.route('**/*', route => new URL(route.request().url()).origin === local.origin
    ? route.continue() : route.abort());
  await context.routeWebSocket('**/*', socket => socket.close());
  await page.addInitScript(() => {
    window.Capacitor = {
      isNativePlatform: () => true, getPlatform: () => 'ios', nativePromise: async () => ({}),
      Plugins: { App: { addListener() {}, getLaunchUrl: async () => null }, SystemBars: { setStyle: async () => {} } },
    };
  });
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('./');
  await expect(page.locator('.native-ios .nc-home #nc-input')).toBeVisible();
});

// WKWebView kept the full 852 × 393 layout on rotation. Only the top 169px
// were visible above the keyboard, so a button at y=328 passed an innerHeight check.
const checkPrompt = async (page, draft) => {
  await expect(page.locator('#nc-input')).toHaveValue(draft);
  await expect.poll(() => page.evaluate(() => {
    const v = window.visualViewport;
    const hidden = [];
    for (const id of ['nc-input', 'nc-send', 'nc-more']) {
      const el = document.getElementById(id);
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height || b.top < v.offsetTop || b.bottom > v.offsetTop + v.height ||
          b.left < v.offsetLeft || b.right > v.offsetLeft + v.width ||
          !el.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))) {
        hidden.push({ id, top: b.top, bottom: b.bottom, visibleHeight: v.height });
      }
    }
    return hidden;
  }), { timeout: 3000 }).toEqual([]);
};

for (const screen of ['home', 'chat', 'NICE']) {
  test('iPhone keeps the draft and controls above the keyboard after rotation on ' + screen, async ({ page, context }) => {
    if (screen === 'chat') {
      await page.evaluate(() => {
        const chat = ChatStore.createChat({ title: 'Rotation' });
        ChatStore.addMessage(chat.id, { role: 'user', text: 'A previous message' });
        ChatStore.addMessage(chat.id, { role: 'assistant', text: 'A previous reply' });
        Router.navigate('#/chat/' + chat.id);
      });
      await page.locator('#nc-thread .nc-msg').first().waitFor();
    } else if (screen === 'NICE') {
      await page.evaluate(() => Router.navigate('#/nice'));
      await page.locator('.nc-conductor #nc-input').waitFor();
    }
    await context.setOffline(true);
    await expect(page.locator('#offline-banner')).toBeVisible();
    const input = page.locator('#nc-input');
    await input.fill('One line');
    await expect(input).toBeFocused();
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, 'height', {
        configurable: true, get: () => innerWidth > innerHeight ? 169 : 510,
      });
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.setViewportSize({ width: 852, height: 393 });
    await page.evaluate(() => window.visualViewport.dispatchEvent(new Event('resize')));
    await expect(input).toBeFocused();
    await checkPrompt(page, 'One line');
    if (screen === 'home') {
      await expect.poll(() => page.evaluate(() => {
        const top = document.getElementById('app-banners').getBoundingClientRect().bottom;
        const bottom = document.getElementById('nc-prompt').getBoundingClientRect().top;
        return ['.nc-cta', '.nc-temp-home'].every(selector => {
          const button = document.querySelector('.nc-hero-home ' + selector);
          const b = button.getBoundingClientRect();
          return b.height > 0 && b.top >= top && b.bottom <= bottom &&
            button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
        });
      }), { timeout: 3000 }).toBe(true);
    }
    const longer = 'A longer draft\nwith several\nlines';
    await input.fill(longer);
    await checkPrompt(page, longer);

    // Dismiss the keyboard without rotating back. The dock should reclaim the space.
    await input.blur();
    await page.evaluate(() => {
      delete window.visualViewport.height;
      window.visualViewport.dispatchEvent(new Event('resize'));
    });
    await checkPrompt(page, longer);
    await expect.poll(() => page.locator('#nc-send').evaluate(el => el.getBoundingClientRect().bottom)).toBeGreaterThan(169);
    if (screen === 'home') await expect(page.locator('.nc-greeting')).toBeVisible();
    await page.setViewportSize({ width: 393, height: 852 });
    await checkPrompt(page, longer);
  });
}
