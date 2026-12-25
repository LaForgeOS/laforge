import { test, expect } from './test.js';
import { form } from './devices.js';

/**
 * The Android app's page, with the parts of the phone it talks to stood in
 * for:
 *   - Back closes what lies on top (a menu, the sidebar, a window, the panel
 *     over a chat) before it goes a page back, and leaves the app from the
 *     first page,
 *   - a chat at its end stays there when the keyboard takes room, and what
 *     was just sent shows,
 *   - the keyboard's new-line key makes a new line; a real keyboard's sends,
 *   - a box to tick looks different ticked,
 *   - Connectors stays on the screen with Android's largest text.
 */
test.beforeEach(async ({ page }) => {
  test.skip(form() !== 'phone' || test.info().project.name !== 'android', 'the Android app');
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.addInitScript(() => {
    window.__left = 0;
    const app = {
      addListener: (name, fn) => { if (name === 'backButton') window.__back = fn; },
      getLaunchUrl: async () => null,
      minimizeApp: async () => { window.__left++; },
    };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', nativePromise: async () => ({}), Plugins: { App: app, SystemBars: { setStyle: async () => {} } } };
  });
});

const start = async (page) => {
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
};
// As Android does: it says whether there is a page to go back to.
const back = (page) => page.evaluate(() => window.__back({ canGoBack: true }));
const where = (page) => page.evaluate(() => location.hash);
const chat = async (page, lines) => {
  await page.evaluate((n) => {
    State.set('user', { id: 'android-e2e', email: 'android@e2e.test' }); State.set('guestMode', false);
    const c = ChatStore.createChat({ title: 'Trip' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'Tell me' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: Array.from({ length: n }, (_, i) => `Line ${i}`).join('\n\n') + '\n\n```html\n<!DOCTYPE html><html><body><p>Hello</p></body></html>\n```' });
    Router.navigate('#/chat/' + c.id);
  }, lines);
  await page.locator('.nc-thread .nc-msg').first().waitFor();
  return where(page);
};

test('Back closes what is on top of a chat, then goes a page back', async ({ page }) => {
  await start(page);
  const here = await chat(page, 3);
  for (const [open, shown] of [
    ['[data-act="chat-menu"]', '.nc-chat-menu'],
    ['#nc-more', '#nc-menu'],
    ['#nc-model [aria-haspopup]', '#nc-model :is(.bp-cselect-menu, .mode-menu-pop)'],
    ['[data-act="details"]', 'dialog.nc-details'],
    ['[data-act="artifact"]', '.nc-side'],
    ['#mobile-sidebar-toggle', '.app-sidebar.open'],
  ]) {
    await page.locator(open).first().click();
    await expect(page.locator(shown).first(), open).toBeVisible();
    await back(page);
    await expect(page.locator(shown).filter({ visible: true }), open).toHaveCount(0);
    expect(await where(page), open).toBe(here);
  }
  await back(page);
  await expect.poll(() => where(page)).not.toBe(here);
});

test('Back closes the sign-in window, the account menu and Search on the first page, then leaves', async ({ page }) => {
  await start(page);
  const leave = () => page.evaluate(() => window.__back({ canGoBack: false }));
  for (const [open, shown] of [
    [() => AuthModal.open(), '.auth-modal'],
    [() => CommandPalette.open(), '.cmd-palette.open'],
    [() => { document.getElementById('mobile-sidebar-toggle').click(); document.getElementById('side-more-btn').click(); }, '#side-popover.open'],
  ]) {
    await page.evaluate(open);
    await expect(page.locator(shown).first()).toBeVisible();
    await leave();
    await expect(page.locator(shown).filter({ visible: true })).toHaveCount(0);
    expect(await page.evaluate(() => window.__left)).toBe(0);
  }
  await leave();   // the sidebar the account menu stood in
  await expect(page.locator('.app-sidebar.open')).toHaveCount(0);
  await leave();
  expect(await page.evaluate(() => window.__left)).toBe(1);
});

const gap = (page) => page.evaluate(() => { const t = document.querySelector('#nc-thread'); return Math.round(t.scrollHeight - t.scrollTop - t.clientHeight); });

test('Back shuts a window that is part of its page, and stays there', async ({ page }) => {
  await start(page);
  await page.evaluate(() => { State.set('user', { id: 'android-e2e', email: 'android@e2e.test' }); State.set('guestMode', false); State.set('mcp_connections', []); });
  for (const [hash, open, box] of [
    ['#/settings', '#btn-delete-account', '#modal-delete-account'],
    ['#/connections', '#btn-add-custom-mcp', '#modal-add-mcp'],
  ]) {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await page.locator(open).click();
    await expect(page.locator(box)).toBeVisible();
    await back(page);
    await expect(page.locator(box)).toBeHidden();
    expect(await where(page)).toBe(hash);
  }
});

test('a chat at its end stays there when the keyboard comes up', async ({ page }) => {
  await start(page);
  await chat(page, 60);
  await expect.poll(() => gap(page)).toBeLessThan(2);
  await page.waitForTimeout(3200);   // past the hold a chat opens with
  const size = page.viewportSize();
  await page.setViewportSize({ width: size.width, height: size.height - 340 });
  await expect.poll(() => gap(page)).toBeLessThan(2);
  // Someone reading further up is left where they are.
  await page.evaluate(() => { document.querySelector('#nc-thread').scrollTop = 40; });
  await page.waitForTimeout(100);
  await page.setViewportSize(size);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => document.querySelector('#nc-thread').scrollTop)).toBe(40);
});

test('what was just sent shows, however far up the reader was', async ({ page }) => {
  await start(page);
  await chat(page, 60);
  await page.waitForTimeout(3200);
  await page.evaluate(() => { document.querySelector('#nc-thread').scrollTop = 0; });
  await page.locator('#nc-input').fill('And the second day?');
  await page.locator('#nc-send').click();
  const mine = page.locator('.nc-msg-user').last();
  await expect(mine).toContainText('And the second day?');
  await expect(mine).toBeInViewport();
  await expect.poll(() => gap(page)).toBeLessThan(80);
});

test('the new-line key of the on-screen keyboard makes a new line', async ({ page }) => {
  await start(page);
  const here = await chat(page, 3);
  const input = page.locator('#nc-input');
  const size = page.viewportSize();
  await input.fill('First');
  // The keyboard comes up, and takes a good part of the page's height.
  await page.setViewportSize({ width: size.width, height: size.height - 340 });
  await input.press('Enter');
  await input.pressSequentially('second');
  await expect(input).toHaveValue('First\nsecond');
  // With none on the screen, the key is a real keyboard's.
  await page.setViewportSize(size);
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(page.locator('.nc-msg-user').last()).toContainText('second');
  expect(await where(page)).toBe(here);
});

test('a ticked box looks different from an empty one, in light and dark', async ({ page }) => {
  await start(page);
  for (const id of ['nice', 'nice-dark']) {
    await page.evaluate((t) => Theme.set(t), id);
    await page.waitForFunction(() => !!Router.drawn());
    await page.evaluate(() => AuthModal.open());
    const tick = page.locator('#am-si-remember');
    await expect(tick).toBeVisible();
    const fill = () => tick.evaluate((n) => [getComputedStyle(n).backgroundColor, getComputedStyle(n, '::after').borderBottomColor]);
    await expect(tick).toBeChecked();
    const [on, mark] = await fill();
    await tick.press('Space'); // two taps this quick, one in each window, are a double
    await expect(tick).not.toBeChecked();
    const [off] = await fill();
    expect(on, id).not.toBe(off);
    expect(mark, id).not.toBe(on);
    await back(page);
    await expect(tick).toHaveCount(0);
  }
});

test('Connectors stays on the screen with the largest text', async ({ page }) => {
  await start(page);
  await page.evaluate(() => {
    State.set('user', { id: 'android-e2e', email: 'android@e2e.test' }); State.set('guestMode', false);
    State.set('mcp_connections', [{ id: 'a0000000-0000-4000-8000-000000000001', catalog_id: 'github', name: 'GitHub', status: 'connected', available_tools: [{ name: 'list_repos' }] }, { id: 'a0000000-0000-4000-8000-000000000002', catalog_id: 'notion', name: 'Notion', status: 'error', available_tools: [{ name: 'search' }] }]);
    document.documentElement.style.fontSize = '32px';
    Router.navigate('#/connections');
  });
  await page.locator('.mcp-catalog-card button').first().waitFor();
  const over = await page.evaluate(() => [...document.querySelectorAll('.app-main button, .app-main .intg-stat')].filter(n => n.getClientRects().length && n.getBoundingClientRect().right > innerWidth + 1).map(n => n.textContent.trim().slice(0, 40)));
  expect(over).toEqual([]);
  // And the link for keyboards is off the screen, whatever its height.
  const foot = await page.evaluate(() => document.querySelector('.skip-to-content').getBoundingClientRect().bottom);
  expect(foot).toBeLessThanOrEqual(0);
});
