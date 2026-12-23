import { test as base, expect } from '@playwright/test';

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

export { expect };
