import { test, expect } from '@playwright/test';

/**
 * NICE's voice-screen centerpiece: La Forge, drawn on a canvas frame by
 * frame. Pinned:
 *   - it draws, sized for the screen's pixel ratio, and keeps moving,
 *   - it stops while the tab is hidden and goes on when it's back,
 *   - for anyone who asks for reduced motion it is one still frame,
 *   - nothing on the page throws.
 */

async function openCore(page, { calm = false } = {}) {
  const errors = [];
  if (calm) await page.emulateMedia({ reducedMotion: 'reduce' });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.goto('./#/');
  await page.waitForFunction(() => typeof Theme !== 'undefined' && typeof Router !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
  await page.evaluate(() => { Theme.set('nice-dark'); Router.navigate('#/voice'); });
  // Sized to its box at the screen's pixel ratio (a canvas starts 300 wide),
  // and something drawn on it.
  await page.waitForFunction(() => {
    const c = document.querySelector('canvas.tc-nice');
    if (!c || !c.clientWidth || c.width !== Math.round(c.clientWidth * Math.min(devicePixelRatio || 1, 2))) return false;
    const blank = document.createElement('canvas'); blank.width = c.width; blank.height = c.height;
    return c.toDataURL() !== blank.toDataURL();
  }, null, { timeout: 30000 });
  return errors;
}
const picture = (page) => page.evaluate(() => document.querySelector('canvas.tc-nice').toDataURL());

test('NICE\'s core draws, keeps moving, and rests while the tab is hidden', async ({ page }) => {
  const errors = await openCore(page);
  const size = await page.evaluate(() => {
    const c = document.querySelector('canvas.tc-nice'), ratio = Math.min(devicePixelRatio || 1, 2);
    return { width: c.width, want: Math.round(c.clientWidth * ratio) };
  });
  expect(size.width).toBe(size.want);
  const first = await picture(page);
  await page.waitForTimeout(300);
  expect(await picture(page)).not.toBe(first);
  // Hidden, it draws nothing more.
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(100);
  const resting = await picture(page);
  await page.waitForTimeout(300);
  expect(await picture(page)).toBe(resting);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForTimeout(300);
  expect(await picture(page)).not.toBe(resting);
  // Through a whole turn.
  for (const state of ['listening', 'streaming', 'speaking', 'idle']) {
    await page.evaluate((s) => { CoreReactor.setState(s); CoreReactor.setVol(s === 'speaking' ? 0.8 : 0); }, state);
    await page.waitForTimeout(150);
  }
  expect(errors).toEqual([]);
});

test.describe('with reduced motion', () => {
  test('NICE\'s core is one still frame', async ({ page }) => {
    const errors = await openCore(page, { calm: true });
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    // Redrawn, the same frame, each time the screen's layout settles its size.
    let still = await picture(page);
    await expect.poll(async () => { const now = await picture(page), same = now === still; still = now; return same; }, { intervals: [400], timeout: 10000 }).toBe(true);
    await page.waitForTimeout(500);
    expect(await picture(page)).toBe(still);
    expect(errors).toEqual([]);
  });

  test('NICE\'s core comes to rest when reduced motion is turned on, and moves again when it is off', async ({ page }) => {
    const errors = await openCore(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    let still = await picture(page);
    await expect.poll(async () => { const now = await picture(page), same = now === still; still = now; return same; }, { intervals: [400], timeout: 10000 }).toBe(true);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForTimeout(300);
    expect(await picture(page)).not.toBe(still);
    expect(errors).toEqual([]);
  });
});
