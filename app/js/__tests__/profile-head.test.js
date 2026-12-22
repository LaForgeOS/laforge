/**
 * The Profile page's header row (profile.js): off while the sign-in card is
 * up, which has the logo and a heading of its own, and back once signed in.
 */

import { describe, it, expect, beforeEach } from 'vitest';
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
