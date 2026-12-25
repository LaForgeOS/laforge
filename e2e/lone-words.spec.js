import { test, expect } from './test.js';

/**
 * Where a price wraps, its last line holds more than one word: in the Credit
 * page's price list and task card, and in the model menu of a chat. So does
 * a note under a reply, and the small print of the Credit page, Settings,
 * Models and Usage.
 */

/** The last words standing alone under a line of text, in what `selector` finds
    with more than `few` words. */
const alone = (page, selector, few = 3) => page.evaluate(([sel, few]) => {
  const found = [], range = document.createRange();
  for (const el of document.querySelectorAll(sel)) {
    if (!el.checkVisibility()) continue;
    const tops = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      for (const m of n.textContent.matchAll(/\S+/g)) {
        range.setStart(n, m.index);
        range.setEnd(n, m.index + m[0].length);
        tops.push(Math.round(range.getClientRects()[0].bottom));
      }
    }
    const last = tops.filter(t => Math.abs(t - tops.at(-1)) < 5).length;
    if (last === 1 && tops.length > few) found.push(el.textContent.trim().replace(/\s+/g, ' '));
  }
  return found;
}, [selector, few]);

test.beforeEach(async ({ page }) => {
  await page.route(/supabase\.co\//, (route) => route.abort());
});

test('no word stands alone under a price', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 900 });
  await page.goto('./#/billing');
  await page.locator('.wallet-price-row').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  expect(await alone(page, '.wallet-price-row > *, .wallet-task-out > *, .wallet-buys-item > *')).toEqual([]);
  // Signed in: someone signed out is offered the free models only.
  await page.evaluate(() => { State.set('user', { id: 'words-e2e', email: 'words@e2e.test' }); State.set('guestMode', false); Router.navigate('#/'); });
  // On a phone the model's button shows once there is something to send.
  await page.locator('#nc-input').fill('Hello');
  await page.locator('#nc-model button').first().click();
  await expect(page.locator('.bp-cselect-note', { hasText: 'short message' }).first()).toBeVisible();
  expect(await alone(page, '.bp-cselect-note')).toEqual([]);
});

// The widths of common phones, and a computer's: each breaks these lines elsewhere.
for (const [name, route, ready, words] of [
  ['the Credit page', '#/billing', '.wallet-price-row', '.wallet-price-row > *, .wallet-buys-item > *, .wallet-buys-pace, .wallet-note'],
  ['Settings', '#/settings', '.settings-row-desc', '.settings-row-desc'],
  ['Models', '#/models', '.vault-model-card', '.vault-model-desc, .vault-model-cost, .vault-pay-note, .vault-subsection-note'],
  ['Usage', '#/usage', '.wallet-section-sub', '.wallet-section-sub'],
]) {
  test(`no word stands alone in ${name} at any width`, async ({ page }) => {
    await page.goto('./');
    await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
    await page.evaluate((to) => { State.set('user', { id: 'words-e2e', email: 'words@e2e.test' }); State.set('guestMode', false); Router.navigate(to); }, route);
    await page.locator(ready).first().waitFor({ state: 'visible', timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 360, 390, 412, 430, 450, 540, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await alone(page, '.vault-model-docs', 1), `links at ${width}px`).toEqual([]);
      expect(await alone(page, words), `at ${width}px`).toEqual([]);
      // In the price list a model's name too: "Claude Haiku" over "5.5".
      expect(await alone(page, '.wallet-price-row > :first-child', 1), `names at ${width}px`).toEqual([]);
    }
  });
}

test('no word stands alone in the text of a page or the sidebar', async ({ page }) => {
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
  await page.evaluate(() => { State.set('user', { id: 'words-e2e', email: 'words@e2e.test' }); State.set('guestMode', false); });
  const project = await page.evaluate(() => ChatStore.createProject('Roastery').id);
  for (const route of ['#/nice', '#/project/' + project, '#/profile', '#/themes/library', '#/code']) {
    await page.evaluate((to) => Router.navigate(to), route);
    await page.locator('#app-view p').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 344, 353, 375, 390, 450, 768, 1024]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await alone(page, 'p'), `${route} at ${width}px`).toEqual([]);
    }
  }
});

test('no word stands alone in a note under a reply', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await page.locator('#nc-input').waitFor({ state: 'visible', timeout: 30000 });
  await page.evaluate(() => {
    State.set('user', { id: 'words-e2e', email: 'words@e2e.test' }); State.set('guestMode', false);
    const c = ChatStore.createChat();
    ChatStore.addMessage(c.id, { role: 'user', text: 'Six times seven?' });
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '42.', model: 'gemini-2-5-pro' });
    ChatStore.updateMessage(c.id, m.id, { insteadOf: 'gpt-5-4-pro', searchNote: 'limit', cut: true });
    Router.navigate('#/chat/' + c.id);
  });
  await page.locator('.nc-instead').waitFor();
  await page.evaluate(() => document.fonts.ready);
  expect(await alone(page, '.nc-msg-assistant .nc-note')).toEqual([]);
});

test("no word stands alone in the website's footer on a small phone", async ({ page }) => {
  test.skip(process.env.E2E_ROOT !== 'dist', 'checks the built site');
  await page.goto('/open-source');
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await alone(page, '.foot a, .foot p', 2), `at ${width}px`).toEqual([]);
  }
});
