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
