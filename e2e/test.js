import { test as base, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * The app's `test`: someone signed out gets the sign-in window as the app
 * opens (nice.js _offerSignIn), once a visit, and it covers what most tests
 * are about. These start as a visit that has had it. A test of the window
 * itself asks for it: test.use({ signInWindow: true }). A context a test
 * makes for itself calls hadSignInWindow(context).
 */
export const hadSignInWindow = (context) => context.addInitScript(() => {
  try { sessionStorage.setItem('nice-signin-offered', '1'); } catch { /* a frame with no storage */ }
});

export const test = base.extend({
  signInWindow: [false, { option: true }],
  context: async ({ context, signInWindow }, use) => {
    if (!signInWindow) await hadSignInWindow(context);
    await use(context);
  },
});

/**
 * Put a theme on and wait for the page to be drawn again in it. The old page
 * fades out first, and until then a hover lands on a card about to go and
 * focus is taken by the new page.
 */
export const setTheme = async (page, id) => {
  await page.evaluate((t) => Theme.set(t), id);
  await page.waitForFunction(() => !!Router.drawn());
};

/**
 * What axe finds on the page that keeps someone out (WCAG 2 A and AA,
 * contrast too), each with where it is. Nothing may be fading in as it
 * looks: it reads the colors as they are.
 */
export const faults = async (page, where) => {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return violations.filter(v => v.impact === 'critical' || v.impact === 'serious')
    .flatMap(v => v.nodes.map(n => `${where}: ${v.id} ${n.target} ${(n.any[0] || n.all[0] || n.none[0])?.message || ''}`));
};

export { expect };

/** The last words standing alone under a line of text, in what `selector` finds
    with more than `few` words. */
export const alone = (page, selector, few = 3) => page.evaluate(([sel, few]) => {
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
