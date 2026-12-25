import { test, expect } from './test.js';

/**
 * Where a price wraps, its last line holds more than one word: in the Credit
 * page's price list and task card, and in the model menu of a chat.
 */

/** The last words standing alone under a line of text, in what `selector` finds. */
const alone = (page, selector) => page.evaluate((sel) => {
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
    if (last === 1 && tops.length > 3) found.push(el.textContent.trim().replace(/\s+/g, ' '));
  }
  return found;
}, selector);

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
  await page.locator('#nc-model button').first().click();
  await expect(page.locator('.bp-cselect-note', { hasText: 'short message' }).first()).toBeVisible();
  expect(await alone(page, '.bp-cselect-note')).toEqual([]);
});
