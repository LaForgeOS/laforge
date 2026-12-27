/**
 * What the page does with the auth client's events (nice.js _initAuth).
 * The client says SIGNED_IN far more often than someone signs in: each time
 * the window is shown again, at start-up for a stored session, and in every
 * tab when one tab hears it. Pinned here:
 *   - only a sign-in made just now lands on the chat (or the page stashed
 *     before signing in); a repeat leaves the page where it is,
 *   - a sign-in handed back in the address still lands, though the client
 *     reports it in INITIAL_SESSION first,
 *   - a two-step sign-in lands once its code is given,
 *   - an account signed out under the page is told so, in the sign-in
 *     window; a sign-out the page asked for stays quiet,
 *   - a sign-out that ended the session reloads even if its call then failed.
 */

import { describe, it, expect, beforeEach, afterEach, vi, onTestFinished } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
loadModule('lib/two-step.js');
const RealTwoStep = globalThis.TwoStep;
loadModule('nice.js');

const A = { id: 'u1', email: 'a@example.test' };
const B = { id: 'u2', email: 'b@example.test' };
const sess = (user) => ({ access_token: 'x.y.z', user });
// A session token that says which level it has (aal1: password only).
const token = (aal) => 'h.' + btoa(JSON.stringify({ sub: 'u1', aal })) + '.s';

let fire;     // hands the page an auth event, as SB.auth.onAuthChange would
let signOut;  // SB.auth.signOut

// Starts the listener. `stored` is a session kept from an earlier visit.
// `href` is what the address holds as the page starts.
function start({ stored = false, twoStep = false, href = '' } = {}) {
  if (stored) localStorage.setItem('nice-auth', JSON.stringify(sess(A)));
  if (href) location.hash = href;
  if (twoStep) { globalThis.TwoStep = RealTwoStep; RealTwoStep._test.reset(); }
  else delete globalThis.TwoStep;
  NICE._initAuth();
}

beforeEach(() => {
  sessionStorage.clear();
  fire = null;
  signOut = vi.fn(async () => {});
  globalThis.SB = {
    client: null,
    isReady: () => false,
    db: () => ({ create: async () => ({}) }),
    auth: {
      onAuthChange: (fn) => { fire = (user, event, session) => fn(user, user ? (session || sess(user)) : null, event); },
      // The start-up check is not what is tested here: it never answers.
      getUser: () => new Promise(() => {}),
      getSession: async () => null,
      signOut,
    },
  };
  globalThis.McpBridge = { watchAccount: () => {} };
  globalThis.AuditLog = { log: vi.fn() };
  globalThis.AuthModal = { open: vi.fn(), close: vi.fn() };
  globalThis.Notify = { send: vi.fn(), toast: vi.fn(), subscribePush: async () => null, load: vi.fn(), teardownRealtime: vi.fn() };
  location.hash = '#/';
});

afterEach(() => { delete globalThis.TwoStep; });

// The line outlives the account it was written for.
it('writes a sign-in down without the email address', () => {
  start();
  fire(A, 'SIGNED_IN');
  fire(null, 'SIGNED_OUT');
  expect(AuditLog.log.mock.calls.map(c => [c[0], c[1].description])).toEqual([['auth', 'Signed in'], ['auth', 'Signed out']]);
});

describe('a SIGNED_IN that is not a sign-in', () => {
  it('leaves the page where it is when the window is shown again', () => {
    start({ stored: true });
    fire(A, 'INITIAL_SESSION');
    location.hash = '#/models';
    // Hidden then shown: the client checks its session and says SIGNED_IN.
    fire(A, 'SIGNED_IN');
    expect(location.hash).toBe('#/models');
    location.hash = '#/chat/abc';
    fire(A, 'TOKEN_REFRESHED');
    fire(A, 'SIGNED_IN');
    expect(location.hash).toBe('#/chat/abc');
    expect(State.get('user')).toEqual(A);
  });

  it('leaves the page alone at start-up, when the stored session is announced before INITIAL_SESSION', () => {
    sessionStorage.setItem('nice-auth-return', '#/code');
    start({ stored: true });
    location.hash = '#/settings';
    fire(A, 'SIGNED_IN');
    fire(A, 'INITIAL_SESSION');
    expect(location.hash).toBe('#/settings');
    // And a stash left from an earlier visit is not spent on it.
    expect(sessionStorage.getItem('nice-auth-return')).toBe('#/code');
  });

  it('still leaves the page alone after the start-up check lost the account for a moment', () => {
    start({ stored: true });
    fire(A, 'INITIAL_SESSION');
    // Supabase out of reach at start-up: the check clears the account in State.
    State.set('user', null);
    location.hash = '#/models';
    fire(A, 'SIGNED_IN');
    expect(location.hash).toBe('#/models');
    expect(State.get('user')).toEqual(A);
  });
});

describe('with the auth client the app ships', () => {
  it('keeps the page when the window is hidden and shown again', async () => {
    // The vendored client itself, with a stored session far from expiry, so
    // it has no reason to use the network (and fails the test if it tries).
    const here = dirname(fileURLToPath(import.meta.url));
    const src = readFileSync(resolve(here, '../../vendor/supabase-js-2.119.2.js'), 'utf8');
    const lib = new Function(src + '\n;return supabase;')();
    const fetched = vi.fn(async () => { throw new Error('no network in this test'); });
    vi.stubGlobal('fetch', fetched);
    onTestFinished(() => vi.unstubAllGlobals());
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    const jwt = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: A.id, exp, aal: 'aal1' }) + '.sig';
    localStorage.setItem('nice-auth', JSON.stringify({ access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user: A }));
    // As lib/supabase.js makes it.
    const client = lib.createClient('https://example.test', 'anon', { auth: { persistSession: true, storageKey: 'nice-auth', autoRefreshToken: true, detectSessionInUrl: true } });
    onTestFinished(() => client.auth.stopAutoRefresh());
    const events = [];
    SB.auth.onAuthChange = (fn) => client.auth.onAuthStateChange((event, session) => { events.push(event); fn(session?.user || null, session, event); });
    const settle = (ms) => new Promise(r => setTimeout(r, ms));

    location.hash = '#/chat/abc';
    NICE._initAuth();
    await settle(150);
    expect(events).toContain('INITIAL_SESSION');
    expect(State.get('user')).toMatchObject({ id: A.id });
    expect(location.hash).toBe('#/chat/abc');

    events.length = 0;
    location.hash = '#/models';
    let vis = 'hidden';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    onTestFinished(() => { delete document.visibilityState; });
    window.dispatchEvent(new Event('visibilitychange'));
    await settle(50);
    vis = 'visible';
    window.dispatchEvent(new Event('visibilitychange'));
    await settle(150);
    // The client did say SIGNED_IN; the page stayed.
    expect(events).toContain('SIGNED_IN');
    expect(location.hash).toBe('#/models');
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe('a sign-in made just now', () => {
  it('lands on the chat, or on the page stashed before signing in', () => {
    start();
    fire(null, 'INITIAL_SESSION');
    location.hash = '#/models';
    fire(A, 'SIGNED_IN');
    expect(location.hash).toBe('#/');

    fire(null, 'SIGNED_OUT');
    location.hash = '#/profile';
    sessionStorage.setItem('nice-auth-return', '#/chat/abc');
    fire(B, 'SIGNED_IN');
    expect(location.hash).toBe('#/chat/abc');
    // Once: the same account announced again goes nowhere.
    location.hash = '#/models';
    fire(B, 'SIGNED_IN');
    expect(location.hash).toBe('#/models');
  });

  it('lands back on Credit when they signed in to buy, and on the chat from any other visit to it', () => {
    start();
    fire(null, 'INITIAL_SESSION');
    location.hash = '#/billing';
    sessionStorage.setItem('nice-auth-return', '#/billing');
    sessionStorage.setItem('nice-buy', '50');
    fire(A, 'SIGNED_IN');
    expect(location.hash).toBe('#/billing');

    fire(null, 'SIGNED_OUT');
    sessionStorage.clear();
    sessionStorage.setItem('nice-auth-return', '#/billing');
    fire(B, 'SIGNED_IN');
    expect(location.hash).toBe('#/');
  });

  it('lands after a stored session turned out to be no good', () => {
    start({ stored: true });
    fire(null, 'INITIAL_SESSION');
    location.hash = '#/profile';
    fire(A, 'SIGNED_IN');
    expect(location.hash).toBe('#/');
  });

  it('lands when the sign-in comes back in the address, which INITIAL_SESSION reports first', () => {
    // Google's return: no session stored when the page starts.
    sessionStorage.setItem('nice-auth-return', '#/chat/abc');
    start();
    location.hash = '';
    fire(A, 'INITIAL_SESSION');
    expect(location.hash).toBe('');
    fire(A, 'SIGNED_IN');
    expect(location.hash).toBe('#/chat/abc');
  });

  it('lands on a sign-in that comes back in the address over a stored session that had gone stale', () => {
    start({ stored: true, href: '#access_token=abc&refresh_token=r&token_type=bearer' });
    // The client takes the tokens and clears the address; either order lands once.
    location.hash = '';
    fire(B, 'SIGNED_IN');
    expect(location.hash).toBe('#/');
    location.hash = '#/models';
    fire(B, 'INITIAL_SESSION');
    fire(B, 'SIGNED_IN');
    expect(location.hash).toBe('#/models');
  });

  it('lands once a two-step account has given its code', () => {
    const owes = { id: 'u1', email: 'a@example.test', factors: [{ factor_type: 'totp', status: 'verified' }] };
    start({ twoStep: true });
    fire(null, 'INITIAL_SESSION');
    location.hash = '#/profile';
    // Password accepted, code still owed: held back, nothing moves.
    fire(owes, 'SIGNED_IN', { access_token: token('aal1'), user: owes });
    expect(State.get('user')).toBeNull();
    expect(location.hash).toBe('#/profile');
    // The code is given: the client reports the stronger session.
    fire(owes, 'MFA_CHALLENGE_VERIFIED', { access_token: token('aal2'), user: owes });
    expect(State.get('user')).toEqual(owes);
    expect(location.hash).toBe('#/');
  });
});

describe('an account signed out under the page', () => {
  it('is told so, in the sign-in window', () => {
    start({ stored: true });
    fire(A, 'INITIAL_SESSION');
    State.set('guestMode', false);
    // Signed out of all devices from another one; a refused refresh token.
    fire(null, 'SIGNED_OUT');
    expect(State.get('user')).toBeNull();
    expect(AuthModal.open.mock.calls).toEqual([['You are signed out. Sign in again to see your chats.', { show: true }]]);
    expect(State.get('guestMode')).toBe(true);
  });

  it('says nothing when no account was showing', () => {
    start();
    fire(null, 'INITIAL_SESSION');
    fire(null, 'SIGNED_OUT');
    expect(AuthModal.open).not.toHaveBeenCalled();
  });

  it('says nothing when the page asked for it, and is not left deaf by a sign-out that failed', async () => {
    // NICE.signOut ends in a reload, which jsdom does not have and says so.
    const vc = globalThis.jsdom.virtualConsole;
    const said = vc.listeners('jsdomError');
    vc.removeAllListeners('jsdomError');
    onTestFinished(() => said.forEach(fn => vc.on('jsdomError', fn)));
    start({ stored: true });
    fire(A, 'INITIAL_SESSION');
    signOut.mockImplementationOnce(async () => { fire(null, 'SIGNED_OUT'); });
    await NICE.signOut();
    expect(AuthModal.open).not.toHaveBeenCalled();

    // A sign-out that fails ends nothing, so a later one from elsewhere is news.
    fire(A, 'SIGNED_IN');
    signOut.mockImplementationOnce(async () => { throw new Error('no connection'); });
    await expect(NICE.signOut()).rejects.toThrow('no connection');
    fire(null, 'SIGNED_OUT');
    expect(AuthModal.open).toHaveBeenCalledTimes(1);
  });

  it('finishes a sign-out whose session ended though the server could not be told', async () => {
    // With no connection the client drops this device's session, says
    // SIGNED_OUT, and then fails. The account is out: reload as any sign-out.
    const vc = globalThis.jsdom.virtualConsole;
    const said = vc.listeners('jsdomError');
    vc.removeAllListeners('jsdomError');
    const reloads = vi.fn();
    vc.on('jsdomError', reloads);
    onTestFinished(() => { vc.removeAllListeners('jsdomError'); said.forEach(fn => vc.on('jsdomError', fn)); });
    start({ stored: true });
    fire(A, 'INITIAL_SESSION');
    signOut.mockImplementationOnce(async () => { fire(null, 'SIGNED_OUT'); throw new Error('Failed to fetch'); });
    await expect(NICE.signOut()).resolves.toBeUndefined();
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(String(reloads.mock.calls[0][0]?.message)).toMatch(/navigation/);
    expect(AuthModal.open).not.toHaveBeenCalled();

    // And a failure that ended nothing still throws, with no reload.
    fire(A, 'SIGNED_IN');
    signOut.mockImplementationOnce(async () => { throw new Error('no connection'); });
    await expect(NICE.signOut({ scope: 'global' })).rejects.toThrow('no connection');
    expect(reloads).toHaveBeenCalledTimes(1);
    expect(State.get('user')).toEqual(A);
  });

  it('says nothing when the page clears the account itself before the client reports it', () => {
    // Deleting an account, and the idle expiry: the page is already saying
    // what happened, and "sign in again" would be wrong for a deleted one.
    start({ stored: true });
    fire(A, 'INITIAL_SESSION');
    State.set('user', null);
    fire(null, 'SIGNED_OUT');
    expect(AuthModal.open).not.toHaveBeenCalled();
  });
});

// The client first gets a new token, and gives no account until it has it.
describe('opened after its token has run out', () => {
  const SAID = ['You are signed out. Sign in again to see your chats.', { show: true }];

  it('shows the account kept here at once, and keeps it while no new token comes', () => {
    SB.auth.runOut = () => sess(A);
    start({ stored: true });
    expect(State.get('user')).toEqual(A);
    fire(null, 'INITIAL_SESSION'); // half a minute later, without a connection
    expect(State.get('user')).toEqual(A);
    location.hash = '#/models';
    fire(A, 'TOKEN_REFRESHED');
    fire(A, 'SIGNED_IN');
    expect(location.hash).toBe('#/models');
    expect(AuthModal.open).not.toHaveBeenCalled();
  });

  it('says so when the session was ended elsewhere meanwhile', () => {
    SB.auth.runOut = () => sess(A);
    start({ stored: true });
    fire(null, 'SIGNED_OUT');
    fire(null, 'INITIAL_SESSION');
    expect(State.get('user')).toBeNull();
    expect(AuthModal.open.mock.calls).toEqual([SAID]);
  });

  it('waits for the code of an account with two-step sign-in', () => {
    const user = { ...A, factors: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] };
    SB.auth.runOut = () => ({ access_token: token('aal1'), user });
    start({ stored: true, twoStep: true });
    expect(State.get('user')).toBeFalsy();
    SB.auth.runOut = () => ({ access_token: token('aal2'), user });
    start({ stored: true, twoStep: true });
    expect(State.get('user')).toEqual(user);
  });
});

describe('the start-up check of the stored account', () => {
  const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

  it('keeps a signed-in account when opened offline, and checks it again once online', async () => {
    let answer = { user: A, reachable: false };
    SB.auth.checkUser = vi.fn(async () => answer);
    start({ stored: true });
    fire(A, 'INITIAL_SESSION');
    await flush();
    expect(State.get('user')).toEqual(A);
    // Back online, the server now says the session is no good.
    answer = { user: null, reachable: true };
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(SB.auth.checkUser).toHaveBeenCalledTimes(2);
    expect(State.get('user')).toBeNull();
  });

  it('shows the stored account when the client has not shown it yet', async () => {
    SB.auth.checkUser = vi.fn(async () => ({ user: A, reachable: false }));
    start({ stored: true });
    await flush();
    expect(State.get('user')).toEqual(A);
  });

  it('never puts the stored account in place of another', async () => {
    SB.auth.checkUser = vi.fn(async () => ({ user: A, reachable: false }));
    start({ stored: true });
    fire(B, 'SIGNED_IN');
    await flush();
    expect(State.get('user')).toEqual(B);
  });

  it('signs out when the server answers that the session is no good, and says so', async () => {
    SB.auth.checkUser = vi.fn(async () => ({ user: null, reachable: true }));
    start({ stored: true });
    fire(A, 'INITIAL_SESSION');
    await flush();
    expect(State.get('user')).toBeNull();
    expect(AuthModal.open).toHaveBeenCalledWith('You are signed out. Sign in again to see your chats.', { show: true });
  });
});

describe('a link or a provider that turned someone away', () => {
  const back = (code) => `https://laforgeos.com/app/#error=access_denied&error_code=${code}&error_description=Email+link+is+invalid`;

  it('says what happened in the sign-in window, and clears the address', () => {
    location.hash = '#error=access_denied&error_code=otp_expired&error_description=x';
    expect(NICE._sayRefused(back('otp_expired'))).toBe(true);
    expect(AuthModal.open).toHaveBeenLastCalledWith(expect.stringMatching(/^That link has run out .* Forgot password\?/), { show: true });
    expect(location.hash).toBe('#/');
    NICE._sayRefused(back('access_denied'));
    expect(AuthModal.open).toHaveBeenLastCalledWith(expect.stringMatching(/stopped before it finished/), { show: true });
    NICE._sayRefused(back('unexpected_failure'));
    expect(AuthModal.open).toHaveBeenLastCalledWith(expect.stringMatching(/use another way/), { show: true });
  });

  it.each(['#error=invalid_request&error_code=bad_oauth_state', '?error=access_denied&error_code=flow_state_expired'])(
    'tells app users how to restart sign-in after %s without echoing the description', params => {
      history.replaceState(null, '', '/app/' + params + '&error_description=untrusted');
      expect(NICE._sayRefused(location.href)).toBe(true);
      const [message, options] = AuthModal.open.mock.lastCall;
      expect(message).toMatch(/expired.*app.*close this tab/i);
      expect(message).not.toContain('untrusted');
      expect(options).toEqual({ show: true });
      expect(location.search + location.hash).toBe('#/');
    }
  );

  it('says it in a notice to someone signed in, and nothing when nothing came back', () => {
    State.set('user', A);
    NICE._sayRefused(back('otp_expired'));
    expect(Notify.toast).toHaveBeenCalledWith("The link didn't work", expect.stringMatching(/run out/));
    expect(NICE._sayRefused('https://laforgeos.com/app/#/billing?error=1')).toBe(false);
    expect(AuthModal.open).not.toHaveBeenCalled();
  });
});

describe('the sign-in window as the app opens', () => {
  it('comes up once a visit for someone signed out', () => {
    NICE._offerSignIn();
    expect(AuthModal.open.mock.calls).toEqual([['Sign in to chat and connect your apps, or close this to look around.']]);
    NICE._offerSignIn();
    expect(AuthModal.open).toHaveBeenCalledTimes(1);
  });

  it('leaves someone alone whose saved session is still being checked, and someone signed in', () => {
    localStorage.setItem('nice-auth', JSON.stringify(sess(A)));
    NICE._offerSignIn();
    localStorage.removeItem('nice-auth');
    State.set('user', A);
    NICE._offerSignIn();
    expect(AuthModal.open).not.toHaveBeenCalled();
  });

  it.each(['#/profile', '#/profile?redirect=/code', '#/shared/abc'])('stays away from %s', (hash) => {
    location.hash = hash;
    NICE._offerSignIn();
    expect(AuthModal.open).not.toHaveBeenCalled();
    // And has not been spent: the next page that can have it does.
    location.hash = '#/models';
    NICE._offerSignIn();
    expect(AuthModal.open).toHaveBeenCalledTimes(1);
  });
});

describe('the banner stack', () => {
  const goOffline = () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    onTestFinished(() => { delete navigator.onLine; });
    NICE._syncOffline();
  };

  it('follows its whole height, the padding the iPhone app gives the status bar included', () => {
    document.getElementById('app-banners')?.remove();
    const watched = [];
    const Real = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; watched.push(this); } observe(el, opts) { this.el = el; this.opts = opts; } disconnect() {} };
    onTestFinished(() => { globalThis.ResizeObserver = Real; document.getElementById('app-banners')?.remove(); document.documentElement.style.removeProperty('--app-banner-height'); });
    goOffline();
    const stack = document.getElementById('app-banners');
    const ro = watched.find(w => w.el === stack);
    // A content box would miss the status bar's room arriving as padding.
    expect(ro.opts).toEqual({ box: 'border-box' });
    Object.defineProperty(stack, 'offsetHeight', { configurable: true, get: () => 107 });
    ro.fn([]);
    expect(document.documentElement.style.getPropertyValue('--app-banner-height')).toBe('107px');
  });

  it('keeps the status bar\'s room in the phone app when its banner goes', () => {
    document.getElementById('app-banners')?.remove();
    const root = document.documentElement;
    onTestFinished(() => { root.classList.remove('native-app'); document.getElementById('app-banners')?.remove(); root.style.removeProperty('--app-banner-height'); });
    root.classList.add('native-app');
    goOffline();
    const stack = document.getElementById('app-banners');
    expect(stack.querySelector('#offline-banner')).not.toBeNull();
    Object.defineProperty(stack, 'offsetHeight', { configurable: true, get: () => (stack.children.length ? 95 : 62) });
    NICE._removeBanner('offline-banner');
    expect(document.getElementById('offline-banner')).toBeNull();
    expect(document.getElementById('app-banners')).toBe(stack);
    expect(root.style.getPropertyValue('--app-banner-height')).toBe('62px');
  });
});
