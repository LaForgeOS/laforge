/**
 * The Profile page's header row (profile.js): off while the sign-in card is
 * up, which has a heading of its own, and back once signed in.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('views/profile.js');

describe('the Profile header row', () => {
  let el, user, changed;
  const head = () => document.getElementById('app-page-head');
  beforeEach(() => {
    document.body.innerHTML = '<header id="app-page-head"><h1>Profile</h1></header><div id="app-view"></div>';
    el = document.getElementById('app-view');
    user = null;
    State.get = (k) => (k === 'user' ? user : null);
    State.onScoped = (k, fn) => { if (k === 'user') changed = fn; };
  });

  it('is off for the sign-in card, whose title is the page\'s heading', () => {
    ProfileView.render(el);
    expect(head().hidden).toBe(true);
    expect(el.querySelector('h1').textContent).toBe('Sign in to La Forge');
  });

  it('comes back on signing in, and goes again on signing out', () => {
    ProfileView.render(el);
    changed({ id: 'u1', email: 'a@example.com', user_metadata: {} });
    expect(head().hidden).toBe(false);
    expect(el.querySelector('.auth-wrap')).toBeNull();
    changed(null);
    expect(head().hidden).toBe(true);
  });
});

describe('copying the referral link', () => {
  it('says so, with the link, when the browser does not let it be copied', async () => {
    document.body.innerHTML = '<header id="app-page-head"></header><div id="app-view"></div>';
    const el = document.getElementById('app-view');
    State.get = (k) => (k === 'user' ? { id: 'a1b2c3d4-0000', email: 'a@example.com', user_metadata: {} } : null);
    State.onScoped = () => {};
    Notify.toast = vi.fn();
    ProfileView.render(el);
    const btn = el.querySelector('#btn-copy-referral');
    const press = async (clipboard) => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard });
      btn.click();
      await new Promise(r => setTimeout(r));
    };
    const link = expect.stringMatching(/^https?:\/\/.*\/app\/#\/\?ref=a1b2c3d4$/);
    await press({ writeText: async () => { throw new DOMException('Write permission denied.', 'NotAllowedError'); } });
    await press(undefined);
    expect(Notify.toast.mock.calls).toEqual([['The link could not be copied', link], ['The link could not be copied', link]]);
    expect(btn.textContent.trim()).toBe('Copy referral link');
    await press({ writeText: async () => {} });
    expect(btn.textContent).toBe('Copied');
    delete navigator.clipboard;
  });
});

describe('changing the profile photo', () => {
  it('is a button with a name and a camera on show, which opens the file picker', () => {
    document.body.innerHTML = '<header id="app-page-head"></header><div id="app-view"></div>';
    const el = document.getElementById('app-view');
    State.get = (k) => (k === 'user' ? { id: 'u1', email: 'a@example.com', user_metadata: {} } : null);
    State.onScoped = () => {};
    ProfileView.render(el);
    const btn = el.querySelector('#profile-avatar-wrap');
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('aria-label')).toBe('Change profile photo');
    expect(btn.querySelector('.profile-avatar-badge svg')).toBeTruthy();
    const input = el.querySelector('#profile-avatar-input');
    expect(btn.contains(input)).toBe(false);
    let opened = 0;
    input.click = () => { opened++; };
    btn.click();
    expect(opened).toBe(1);
  });
});
