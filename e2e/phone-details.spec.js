import { test, expect, setTheme } from './test.js';
import { SIZES, form, onlyAt, chromiumOnly } from './devices.js';

/**
 * What the readiness test of 24 Dec 2026 found wrong on a phone and a
 * tablet, as it should look:
 *   - the question about syncing chats moves the page down, over nothing,
 *   - a notice is solid: nothing under it shows through, in any theme,
 *   - the preview of a page covers the screen, its name in sight and its
 *     buttons big enough for a thumb,
 *   - a quote in a reply has its bar,
 *   - the chat's menu shows no keyboard letters,
 *   - Documentation has room for its text beside an open menu,
 *   - a window of Settings or Connectors lies over the open menu,
 *   - search, which fills a phone's screen, has a button that closes it,
 *   - on a phone held sideways, the lists over the message box stay on the
 *     screen and scroll,
 *   - put on an iPhone's home screen, nothing to press is under the clock
 *     or the camera cut-out.
 */
test.beforeEach(async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
});

const start = async (page, size) => {
  onlyAt(size);
  if (!form()) await page.setViewportSize(SIZES[size].viewport);
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
};
const chat = (page, text) => page.evaluate((t) => {
  State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' }); State.set('guestMode', false);
  const c = ChatStore.createChat();
  ChatStore.addMessage(c.id, { role: 'user', text: 'Go on' });
  ChatStore.addMessage(c.id, { role: 'assistant', text: t });
  Router.navigate('#/chat/' + c.id);
}, text);
const box = (page, sel) => page.locator(sel).first().boundingBox();

for (const size of ['phone', 'tablet']) {
  test(`asks about syncing chats above the page, not over it, ${size}`, async ({ page }) => {
    await start(page, size);
    await page.evaluate(async () => {
      const read = { select: () => ({ limit: async () => ({ data: [{ item_id: 'chat:1' }], error: null }) }) };
      Object.defineProperty(SB, 'client', { value: { from: () => read }, configurable: true });
      Object.defineProperty(SB, 'isReady', { value: () => true, configurable: true });
      State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' });
      await ChatSync.offerOnce();
    });
    const ask = page.locator('.chat-sync-ask');
    await expect(ask).toBeVisible();
    const at = await box(page, '.chat-sync-ask');
    const wide = await page.evaluate(() => innerWidth);
    expect(at.x).toBe(0);
    expect(at.width).toBe(wide);
    const top = await page.evaluate(() => Math.min(...['.app-main', '.app-mobile-bar'].map(s => document.querySelector(s)).filter(e => e && e.offsetParent !== null || e && getComputedStyle(e).position === 'fixed' && getComputedStyle(e).display !== 'none').map(e => e.getBoundingClientRect().top)));
    expect(top).toBeGreaterThanOrEqual(at.y + at.height - 1);
    await ask.getByRole('button', { name: 'Not now' }).click();
    await expect(ask).toHaveCount(0);
  });
}

test('a notice is solid in every theme', async ({ page }) => {
  await start(page, 'phone');
  for (const id of await page.evaluate(() => Theme.list().map(t => t.id))) {
    await setTheme(page, id);
    const alpha = await page.evaluate(() => {
      const n = document.createElement('div'); n.className = 'notify-toast'; document.body.append(n);
      const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      c.fillStyle = getComputedStyle(n).backgroundColor; c.fillRect(0, 0, 1, 1); n.remove();
      return c.getImageData(0, 0, 1, 1).data[3];
    });
    expect(alpha, id).toBe(255);
  }
});

test('the preview of a page shows its name and buttons a thumb can press', async ({ page }) => {
  await start(page, 'phone');
  await chat(page, 'Here it is:\n\n```html\n<!DOCTYPE html><html><body><p>Hello</p></body></html>\n```');
  await page.locator('[data-act="artifact"]').click();
  const name = page.locator('.nc-side-tab');
  await expect(name).toHaveText('Page');
  // What is drawn on top at the name is the name.
  const hit = await name.evaluate((n) => { const r = n.getBoundingClientRect(); return n.contains(document.elementFromPoint(r.left + 14, r.top + r.height / 2)); });
  expect(hit).toBe(true);
  for (const b of await page.locator('.nc-side-tabs button').all()) {
    const r = await b.boundingBox();
    expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44);
    expect(r.x + r.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  }
  await page.locator('[data-act="artifact-close"]').click();
  await expect(page.locator('#mobile-sidebar-toggle')).toBeVisible();
});

test('a quote in a reply has its bar, and the menu no keyboard letters', async ({ page }) => {
  await start(page, 'phone');
  await chat(page, 'She said:\n\n> Keep it short\n\nSo do.');
  const quote = page.locator('.nc-thread .monitor-quote');
  await expect(quote).toHaveText('Keep it short');
  const look = await quote.evaluate((q) => { const s = getComputedStyle(q); return [parseFloat(s.borderLeftWidth), parseFloat(s.paddingLeft)]; });
  expect(look[0]).toBeGreaterThan(0);
  expect(look[1]).toBeGreaterThan(0);
  if (form()) {
    await page.locator('[data-act="chat-menu"]').click();
    await expect(page.locator('.nc-chat-menu .nc-menu-item').first()).toBeVisible();
    for (const k of await page.locator('.nc-chat-menu .nc-menu-key').all()) await expect(k).toBeHidden();
  }
});

test('a window in the page lies over the menu beside it', async ({ page }) => {
  await start(page, 'tablet');
  await page.evaluate(() => { State.set('user', { id: 'phone-e2e', email: 'phone@e2e.test' }); State.set('guestMode', false); });
  for (const [route, id] of [['#/settings', 'modal-delete-account'], ['#/connections', 'modal-add-mcp']]) {
    await page.evaluate((r) => Router.navigate(r), route);
    await page.waitForFunction((i) => !!document.getElementById(i), id);
    await page.evaluate((i) => Utils.openWindow(document.getElementById(i)), id);
    const win = page.locator('.modal-overlay.open .modal-box');
    await expect(win).toBeVisible();
    // The menu reaches under it, and its title is what is on top there.
    await expect.poll(() => win.evaluate((w) => {
      const t = w.querySelector('.modal-title').getBoundingClientRect();
      return document.querySelector('.app-sidebar').getBoundingClientRect().right > t.left + 4
        && w.contains(document.elementFromPoint(t.left + 4, t.top + t.height / 2));
    }), route).toBe(true);
    // A press on the menu shuts the window and goes nowhere.
    await page.mouse.click(40, 600);
    await expect(win).toHaveCount(0);
    expect(await page.evaluate(() => location.hash)).toBe(route);
  }
});

test('Documentation has room for its text beside the menu', async ({ page }) => {
  await start(page, 'tablet');
  await page.evaluate(() => Router.navigate('#/docs'));
  await page.waitForFunction(() => !!Router.drawn() && !!document.querySelector('.docs-content p'));
  const text = await box(page, '.docs-content p');
  expect(text.width).toBeGreaterThan(400);
});

test('search has a button that closes it', async ({ page }) => {
  await start(page, 'phone');
  await page.evaluate(() => CommandPalette.open());
  await expect(page.locator('#cmd-palette')).toHaveClass(/open/);
  const close = page.locator('#cmd-palette').getByRole('button', { name: 'Close search' });
  const r = await close.boundingBox();
  expect(Math.round(Math.min(r.width, r.height))).toBeGreaterThanOrEqual(44);
  expect(r.x + r.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
  // The results have the rest of the screen, not a third of it.
  const list = await box(page, '#cmd-results');
  expect(list.y + list.height).toBeGreaterThan(await page.evaluate(() => innerHeight) - 20);
  // A page of its own there: the one under it does not show through.
  expect(await page.locator('.cmd-palette-box').evaluate(b => getComputedStyle(b).backgroundColor)).toMatch(/^rgb\(/);
  // Drawn as the X every window has, not as the name of a key.
  await expect(close.locator('.icon')).toBeVisible();
  await expect(close.getByText('ESC')).toBeHidden();
  await close.click();
  await expect(page.locator('#cmd-palette')).not.toHaveClass(/open/);
});

const SIDEWAYS = { width: 740, height: 340 };

test('held sideways, the list of models is on the screen, to its end', async ({ page }) => {
  await start(page, 'phone');
  await page.setViewportSize(SIDEWAYS);
  await page.locator('#nc-input').click();
  await page.locator('#nc-model .bp-cselect-trigger').click();
  const menu = await box(page, '#nc-model .bp-cselect-menu');
  expect(menu.y).toBeGreaterThanOrEqual(0);
  expect(menu.y + menu.height).toBeLessThanOrEqual(SIDEWAYS.height);
  // More than the filter row over it.
  expect(menu.height).toBeGreaterThan(120);
  const left = await page.locator('#nc-model .bp-cselect-list').evaluate(async (l) => {
    l.scrollTop = l.scrollHeight;
    await new Promise(r => setTimeout(r, 200));
    return Math.round(l.scrollHeight - l.clientHeight - l.scrollTop);
  });
  expect(left).toBeLessThanOrEqual(1);
});

test('held sideways, the + menu is on the screen, whatever is typed', async ({ page }) => {
  await start(page, 'phone');
  await page.setViewportSize(SIDEWAYS);
  await page.locator('#nc-input').fill('One\nTwo\nThree');
  await page.locator('#nc-more').click();
  await expect(page.locator('#nc-menu')).toBeVisible();
  const top = async () => (await box(page, '#nc-menu')).y;
  expect(await top()).toBeGreaterThanOrEqual(0);
  // Every tool in it can be brought into view above the message box.
  const last = page.locator('#nc-menu .nc-mitem:visible').last();
  await last.evaluate(b => b.scrollIntoView({ block: 'nearest' }));
  const b = await last.boundingBox();
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.y + b.height).toBeLessThanOrEqual((await box(page, '#nc-prompt')).y);
  // Turned upright and back while it is open.
  await page.setViewportSize(SIZES.phone.viewport);
  await expect.poll(() => page.locator('#nc-menu').evaluate(m => m.scrollHeight - m.clientHeight)).toBeLessThanOrEqual(0);
  await page.setViewportSize(SIDEWAYS);
  await expect.poll(top).toBeGreaterThanOrEqual(0);
});

// Opened from an iPhone's home screen, the page has the whole screen, clock
// and cut-out included. Chromium can be told how much of it they take.
test('on the home screen, nothing to press is under the clock or the cut-out', async ({ page }) => {
  chromiumOnly('only Chromium can be told that a screen has a cut-out');
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await start(page, 'phone');
  const cdp = await page.context().newCDPSession(page);
  const cutOut = async (viewport, insets) => { await page.setViewportSize(viewport); await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets }); };
  const under = (insets) => page.locator('button:visible, a:visible, input:visible, textarea:visible').evaluateAll((all, i) => all.filter((e) => {
    const r = e.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth || !e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) return false;
    return r.top < i.top || r.left < i.left || r.right > innerWidth - i.right;
  }).map(e => (e.getAttribute('aria-label') || e.textContent).trim()), insets);

  const upright = { top: 59, right: 0, bottom: 34, left: 0 };
  await cutOut({ width: 393, height: 852 }, upright);
  await chat(page, 'Here it is:\n\n```html\n<!DOCTYPE html><html><body><p>Hello</p></body></html>\n```');
  await expect(page.locator('[data-act="artifact"]')).toBeVisible();
  await expect.poll(() => under(upright), 'a chat').toEqual([]);
  await page.locator('[data-act="artifact"]').click();
  await expect(page.locator('.nc-side')).toBeVisible();
  await expect.poll(() => under(upright), 'a preview').toEqual([]);
  await page.locator('[data-act="artifact-close"]').click();
  await page.evaluate(() => Router.navigate('#/voice'));
  await expect(page.locator('.voice-view')).toBeVisible();
  await expect.poll(() => under(upright), 'Voice').toEqual([]);
  // The clock is white there, whatever the theme: it is on black.
  await setTheme(page, 'nice');
  expect(await page.locator('#app-banners').evaluate(b => getComputedStyle(b).backgroundColor)).toBe('rgb(0, 0, 0)');

  const side = { top: 0, right: 47, bottom: 21, left: 47 };
  await cutOut({ width: 693, height: 320 }, side);
  await page.evaluate(() => CommandPalette.open());
  await expect(page.locator('#cmd-palette')).toHaveClass(/open/);
  await expect.poll(() => under(side), 'search, held sideways').toEqual([]);
});
