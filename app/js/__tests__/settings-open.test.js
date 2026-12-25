/**
 * Settings opened by its address, or reloaded: it is drawn before the
 * account has been read, and the balance comes later still. Pinned:
 *   - someone signed in is not asked to sign in while that is read, and the
 *     page comes once it is,
 *   - someone whose sign-in turns out to be over is asked,
 *   - the same account told again redraws nothing: a note half typed stays,
 *   - the balance is not $0.00 until it is known, and follows what it is.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/memory-store.js');
loadModule('views/settings.js');

const USER = { id: 'u1', email: 'founder@nicespaceship.com' };

beforeEach(() => { localStorage.clear(); });
afterEach(() => { SettingsView.destroy(); document.querySelectorAll('.view-host').forEach(e => e.remove()); });

describe('Settings, before the account has been read', () => {
  it('waits for a sign-in that is kept here, then opens', async () => {
    localStorage.setItem('nice-auth', '{"user":{"id":"u1"}}');
    const { el } = await mountView(SettingsView);
    expect(el.textContent.trim()).toBe('Loading…');
    State.set('user', USER);
    expect(el.querySelector('#btn-settings-done')).toBeTruthy();
    expect(el.textContent).not.toContain('Sign in to open Settings');
  });

  it('asks for a sign-in when the one kept here is over, and when there is none', async () => {
    localStorage.setItem('nice-auth', '{"user":{"id":"u1"}}');
    let { el } = await mountView(SettingsView);
    State.set('user', null);
    expect(el.textContent).toContain('Sign in to open Settings');
    localStorage.clear();
    State._reset();
    ({ el } = await mountView(SettingsView));
    expect(el.textContent).toContain('Sign in to open Settings');
  });

  it('follows the account, and leaves the page alone when the same one is told again', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    el.querySelector('#memory-text').value = 'half typed';
    State.set('user', { ...USER });
    expect(el.querySelector('#memory-text').value).toBe('half typed');
    State.set('user', { ...USER, id: 'u2' });
    expect(el.querySelector('#memory-text').value).toBe('');
    State.set('user', null);
    expect(el.textContent).toContain('Sign in to open Settings');
    // Gone with the page: a later sign-in draws nothing over another one.
    State.destroyScoped();
    el.innerHTML = 'another page';
    State.set('user', USER);
    expect(el.textContent).toBe('another page');
  });
});

describe('Settings: the credit left', () => {
  const left = (el) => el.querySelector('#set-plan-name').textContent;
  const has = (micros) => ({ balance_micros: micros, held_micros: 0 });

  it('says nothing of an amount until it is known, then the amount, and what it becomes', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER } });
    expect(left(el)).toBe('The free models need no credit.');
    State.set('token_balance', has(24_350_000));
    expect(left(el)).toBe('$24.35 of credit left. The free models need none.');
    State.set('token_balance', has(1_000_000));
    expect(left(el)).toBe('$1.00 of credit left. The free models need none.');
    State.set('token_balance', null);
    expect(left(el)).toBe('The free models need no credit.');
  });

  it('has the amount at once when it is known already', async () => {
    const { el } = await mountView(SettingsView, { state: { user: USER, token_balance: has(0) } });
    expect(left(el)).toBe('$0.00 of credit left. The free models need none.');
  });
});
