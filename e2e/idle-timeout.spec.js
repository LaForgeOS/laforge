import { test, expect } from './test.js';

/**
 * The idle sign-out across two tabs of La Forge, on a fake clock. Signing
 * out ends the session in every tab, so a tab left alone must not sign
 * the user out while they work in another. Pinned:
 *   - a tab untouched for an hour stays signed in while the other is used,
 *   - idle in both, both warn, and "I'm still here" in one puts both away;
 *     the warning has the keyboard, and a screen reader is told of it,
 *   - it comes over a theme or font window left open, where it can be pressed,
 *   - Back leaves it up: the sign-out still comes,
 *   - idle to the end, it signs out.
 */
test('the idle sign-out goes by use in any tab', async ({ context }) => {
  await context.clock.install({ time: new Date('2026-12-09T12:00:00Z') });
  await context.route(/supabase\.co\//, (r) => r.abort());
  const open = async () => {
    const p = await context.newPage();
    await p.goto('./#/');
    await p.waitForFunction(() => typeof IdleTimeout !== 'undefined' && !!document.querySelector('#app-view'), null, { timeout: 30000 });
    await p.evaluate(() => State.set('user', { id: 'idle-e2e', email: 'idle@e2e.test' }));
    return p;
  };
  const a = await open(), b = await open();
  await a.bringToFront();
  const warning = (p) => p.locator('#idle-warning-modal');
  const signedIn = (p) => p.evaluate(() => !!State.get('user'));

  for (let i = 0; i < 6; i++) {
    await context.clock.fastForward('10:00');
    await a.mouse.move(10 + i, 10 + i);
    await a.mouse.move(40 + i, 40 + i);
  }
  await expect(warning(b)).toHaveCount(0);
  expect(await signedIn(b)).toBe(true);

  await context.clock.fastForward('31:00');
  await expect(warning(a)).toHaveCount(1);
  await expect(warning(b)).toHaveCount(1);
  await expect(a.getByRole('alertdialog', { name: 'Session expiring', exact: true })).toHaveAccessibleDescription(/5 minutes/);
  // Its button on a computer, the window itself on a touch screen (Utils.openWindow).
  const mouse = await a.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches);
  await expect(a.locator(mouse ? '#idle-dismiss-btn' : '#idle-warning-modal [role="alertdialog"]')).toBeFocused();
  // Nobody pressed a key: a window that takes the focus itself shows no ring.
  if (!mouse) expect(await a.locator('#idle-warning-modal [role="alertdialog"]').evaluate(el => getComputedStyle(el).outlineStyle)).toBe('none');
  // A click alone (the fake clock holds the frames a pointer click waits for).
  await a.locator('#idle-dismiss-btn').dispatchEvent('click');
  await expect(warning(a)).toHaveCount(0);
  await expect(warning(b)).toHaveCount(0);
  await context.clock.fastForward('20:00');
  expect(await signedIn(b)).toBe(true);

  await a.mouse.move(60, 60);
  await a.evaluate(() => { const d = document.createElement('dialog'); d.id = 'over'; document.body.append(d); d.showModal(); });
  await context.clock.fastForward('31:00');
  await expect(warning(a)).toHaveCount(1);
  expect(await a.evaluate(() => {
    const b = document.querySelector('#idle-dismiss-btn'), r = b.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
  })).toBe(true);
  await a.evaluate(() => { document.querySelector('#over').close(); location.hash = '#/settings'; });
  await a.waitForFunction(() => location.hash === '#/settings' && !!document.querySelector('#app-view .settings-row, #app-view .settings-grid'));
  await expect(warning(a)).toBeVisible();
  await a.locator('#idle-dismiss-btn').dispatchEvent('click');
  await expect(warning(a)).toHaveCount(0);
  await a.evaluate(() => document.querySelector('#over').remove());
  await context.clock.fastForward('20:00');

  await context.clock.fastForward('16:00');
  await expect.poll(() => signedIn(b)).toBe(false);
  await expect.poll(() => a.evaluate(() => location.hash)).toBe('#/profile');
});
