import { test, expect, setTheme } from './test.js';
import { chromiumOnly } from './devices.js';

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
