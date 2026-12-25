import { test, expect, setTheme } from './test.js';
import { chromiumOnly } from './devices.js';

/** Work the browser is spared. */

/**
 * GRID, Cyberpunk and JARVIS move for as long as they are on, and so does the
 * outline round NICE: up to half a processor core. In a window nobody is
 * using they stand still, and go on from there when it is used again.
 */
for (const theme of ['grid', 'cyberpunk', 'jarvis', 'nice-dark']) {
  test(`${theme} stands still in a window nobody is using`, async ({ page }) => {
    chromiumOnly('the same styles and events everywhere');
    await page.goto('./');
    await setTheme(page, theme);
    const moving = () => page.evaluate(() => document.getAnimations()
      .filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity).map(a => a.animationName).sort());
    const use = (on) => page.evaluate((v) => { document.hasFocus = () => v; window.dispatchEvent(new Event(v ? 'focus' : 'blur')); }, on);
    const all = await moving();
    expect(all).toContain('side-ring-drift');
    await use(false);
    expect(await moving()).toEqual([]);
    await use(true);
    expect(await moving()).toEqual(all);
  });
}

/**
 * A row of the sidebar out of sight is not drawn until it is scrolled to:
 * two thousand chats took most of the start. It keeps its place, and the
 * ring round one the keyboard is on is not cut off.
 */
test('the chats out of sight in a long sidebar are drawn when they are scrolled to', async ({ page }) => {
  chromiumOnly('Safari has no room for the ring round such a row yet, and draws them all');
  await page.goto('./');
  await page.evaluate(() => { for (let i = 0; i < 150; i++) ChatStore.renameChat(ChatStore.createChat().id, 'Chat ' + i); });
  const rows = page.locator('#side-group-chats-list > .side-ship-row');
  await expect(rows).toHaveCount(150);
  const drawn = (row) => row.locator('.side-link').evaluate(e => e.checkVisibility({ contentVisibilityAuto: true }));
  await expect.poll(() => drawn(rows.first())).toBe(true);
  expect(await drawn(rows.last())).toBe(false);
  const long = () => page.evaluate(() => document.querySelector('.side-ships').scrollHeight);
  const before = await long();
  await rows.last().locator('.side-link').focus();
  await expect.poll(() => drawn(rows.last())).toBe(true);
  expect(Math.abs(await long() - before)).toBeLessThan(150);
  const ring = await rows.last().evaluate((row) => { const s = getComputedStyle(row.querySelector('.side-link')); return [parseFloat(getComputedStyle(row).overflowClipMargin), parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset)]; });
  expect(ring[0]).toBeGreaterThanOrEqual(ring[1]);
});
