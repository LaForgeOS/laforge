/**
 * Utils.hasAuthSession: the quick "is a session saved here?" check that the
 * chat and Billing pages use before the account has loaded. The app keeps
 * its session under 'nice-auth' (lib/supabase.js); the check once looked
 * only for supabase-js's default name and so always said no.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { installViewMocks } from './helpers/view-harness.js';

installViewMocks();

beforeEach(() => { localStorage.clear(); });

describe('Utils.hasAuthSession', () => {
  it('is false with nothing saved', () => {
    expect(Utils.hasAuthSession()).toBe(false);
  });

  it('finds the session under the app\'s own key', () => {
    localStorage.setItem('nice-auth', JSON.stringify({ access_token: 'x' }));
    expect(Utils.hasAuthSession()).toBe(true);
  });

  it('still finds one under supabase-js\'s default name', () => {
    localStorage.setItem('sb-abc-auth-token', JSON.stringify({ access_token: 'x' }));
    expect(Utils.hasAuthSession()).toBe(true);
  });

  it('does not count an emptied entry', () => {
    localStorage.setItem('nice-auth', 'null');
    expect(Utils.hasAuthSession()).toBe(false);
    localStorage.setItem('nice-auth', '""');
    expect(Utils.hasAuthSession()).toBe(false);
  });
});
