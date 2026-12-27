/**
 * IntegrationsView OAuth start tests
 * Locks the connect contract: the app asks the *-oauth function's POST /start
 * for a consent URL with the user's JWT (never a user id in a link), lets the
 * response set the browser-binding cookie, and only then leaves for the
 * provider. Any failure stays in the app with an error toast.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname_local = dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = resolve(__dirname_local, '..', 'views/integrations.js');

const _store = {};
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    getItem: (key) => _store[key] ?? null,
    setItem: (key, val) => { _store[key] = String(val); },
    removeItem: (key) => { delete _store[key]; },
    clear: () => { Object.keys(_store).forEach(k => delete _store[k]); },
  },
  writable: true,
});

globalThis.State = (() => {
  const _data = {};
  return {
    get: (key) => _data[key],
    set: (key, val) => { _data[key] = val; },
    on: () => {},
    off: () => {},
    _reset: () => { Object.keys(_data).forEach(k => delete _data[k]); },
  };
})();

globalThis.Utils = { esc: (s) => String(s == null ? '' : s) };

let session = null;
globalThis.SB = {
  url: 'https://x.supabase.co', client: null, isReady: () => false, isOnline: () => true,
  db: () => ({ list: async () => [], create: async (r) => r, update: async () => null, get: async () => null, remove: async () => {} }),
  auth: { getSession: async () => session },
  realtime: { subscribe: () => null, unsubscribe: () => {} },
};

globalThis.Router = { navigate: vi.fn(), path: () => '/security', on: () => {}, init: () => {}, replace: () => {} };
globalThis.Notify = { send: vi.fn(), init: () => {} };

const START_PAGE = 'https://nicespaceship.ai/app/#/connections';
const loc = { origin: 'https://nicespaceship.ai', href: START_PAGE, hash: '#/connections', search: '' };
Object.defineProperty(window, 'location', { value: loc, configurable: true, writable: true });

globalThis.fetch = vi.fn();

function loadScriptGlobal(relativePath) {
  let code = readFileSync(resolve(__dirname_local, '..', relativePath), 'utf-8');
  code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
  eval(code);
}

loadScriptGlobal('views/integrations.js');

const BASE = 'https://api.nicespaceship.ai/functions/v1/github-oauth';
const CONSENT = 'https://github.com/login/oauth/authorize?client_id=abc&state=signed';
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const lastToast = () => Notify.send.mock.calls.at(-1)?.[0];

beforeEach(() => {
  State._reset();
  State.set('user', { id: 'user-1', email: 'ben@example.com' });
  session = { access_token: 'jwt-abc' };
  loc.href = START_PAGE;
  fetch.mockReset();
  Notify.send.mockClear();
});

describe('IntegrationsView._initiateOAuthGeneric', () => {
  // Runs what is left for after the page has gone: here it never goes.
  const leave = async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    await IntegrationsView._initiateOAuthGeneric('GitHub', BASE);
    return () => { vi.runAllTimers(); vi.useRealTimers(); };
  };

  it('starts each active catalog card at its own sign-in endpoint and follows consent', async () => {
    const active = IntegrationsView.MCP_CATALOG.filter(c => !c.comingSoon);
    expect(active).toHaveLength(22);
    State.set('mcp_connections', []);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      for (const { id } of active) {
        const consent = 'https://provider.example.invalid/consent/' + id;
        fetch.mockResolvedValueOnce(reply(200, { url: consent }));
        await IntegrationsView._connectMcp(id, document.body);
        expect(fetch).toHaveBeenLastCalledWith('https://api.nicespaceship.ai/functions/v1/' + id + '-oauth/start',
          expect.objectContaining({
            method: 'POST', credentials: 'include',
            headers: expect.objectContaining({ Authorization: 'Bearer jwt-abc' }),
            body: JSON.stringify({ redirect_url: START_PAGE }),
          }));
        expect(loc.href).toBe(consent);
        vi.runAllTimers();
      }
      expect(fetch).toHaveBeenCalledTimes(22);
    } finally { vi.useRealTimers(); }
  });

  it('asks /start with the JWT and the app redirect, then goes to the consent URL', async () => {
    fetch.mockResolvedValue(reply(200, { url: CONSENT }));
    (await leave())();

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${BASE}/start`);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.headers.Authorization).toBe('Bearer jwt-abc');
    expect(JSON.parse(init.body)).toEqual({ redirect_url: 'https://nicespaceship.ai/app/#/connections' });
    expect(url).not.toContain('user_id');
    expect(init.body).not.toContain('user-1');
    expect(loc.href).toBe(CONSENT);
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('asks a signed-out visitor to sign in and calls nothing', async () => {
    State.set('user', null);
    await IntegrationsView._initiateOAuthGeneric('GitHub', BASE);
    expect(fetch).not.toHaveBeenCalled();
    expect(lastToast()).toMatchObject({ title: 'Sign in required', message: 'Please sign in to connect GitHub.' });
    expect(loc.href).toBe(START_PAGE);
  });

  it('stays put when there is no session token', async () => {
    session = null;
    await IntegrationsView._initiateOAuthGeneric('GitHub', BASE);
    expect(fetch).not.toHaveBeenCalled();
    expect(lastToast()).toMatchObject({ title: 'Connection failed', type: 'error' });
    expect(loc.href).toBe(START_PAGE);
  });

  it('stays put when /start refuses', async () => {
    fetch.mockResolvedValue(reply(401, { error: 'Sign in to connect GitHub.' }));
    await IntegrationsView._initiateOAuthGeneric('GitHub', BASE);
    expect(lastToast()).toMatchObject({ title: 'Connection failed', message: 'Could not start connecting GitHub, please try again.' });
    expect(loc.href).toBe(START_PAGE);
  });

  it('stays put when the request itself fails', async () => {
    fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    await IntegrationsView._initiateOAuthGeneric('GitHub', BASE);
    expect(lastToast()).toMatchObject({ title: 'Connection failed' });
    expect(loc.href).toBe(START_PAGE);
  });

  it('says Connecting…, starts once however often it is pressed, and ends when nobody answers', async () => {
    const el = document.body.appendChild(document.createElement('div'));
    State.set('mcp_connections', []);
    IntegrationsView.render(el);
    const btn = () => el.querySelector('button[data-catalog-id="github"]');
    const press = async () => { btn().focus(); btn().click(); await new Promise(r => setTimeout(r, 0)); };
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    let answer;
    fetch.mockImplementation(() => new Promise((yes, no) => { answer = { yes, no }; }));
    await press();
    await press();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(btn().textContent).toBe('Connecting…');
    expect(document.activeElement).toBe(btn());
    expect(fetch.mock.calls[0][1].signal).toBe(timeout.mock.results[0].value);
    expect(timeout).toHaveBeenCalledWith(20000);
    answer.no(new DOMException('signal timed out', 'TimeoutError'));
    await new Promise(r => setTimeout(r, 0));
    expect(btn().textContent).toBe('Connect');
    expect(document.activeElement).toBe(btn());
    expect(lastToast()).toMatchObject({ title: 'Connection failed' });

    // Answered, it says so until the page has gone; if it stays, the button works again.
    fetch.mockResolvedValue(reply(200, { url: CONSENT }));
    const later = await leave();
    expect(loc.href).toBe(CONSENT);
    expect(btn().textContent).toBe('Connecting…');
    later();
    expect(btn().textContent).toBe('Connect');
    timeout.mockRestore();
    el.remove();
  });

  it('never navigates to a non-https consent URL', async () => {
    for (const bad of ['javascript:alert(1)', 'http://github.com/login', '', null]) {
      fetch.mockResolvedValue(reply(200, { url: bad }));
      await IntegrationsView._initiateOAuthGeneric('GitHub', BASE);
      expect(loc.href).toBe(START_PAGE);
    }
  });
});

describe('IntegrationsView in the phone app', () => {
  afterEach(() => { delete globalThis.NativeApp; });

  // The company's sign-in would end in the phone's browser, which can't
  // hand it back to the app.
  it('says where an app can be connected, and starts nothing that can\'t end', async () => {
    globalThis.NativeApp = { isApp: () => true };
    await IntegrationsView._initiateOAuthGeneric('GitHub', BASE);
    expect(fetch).not.toHaveBeenCalled();
    expect(loc.href).toBe(START_PAGE);
    expect(lastToast()).toEqual({ title: 'Connect GitHub on the web', message: 'This app can\'t yet. Connect it on laforgeos.com or in the desktop app, and it works here too.', type: 'system' });
  });
});

describe('IntegrationsView in the desktop app', () => {
  afterEach(() => { delete window.NiceDesktop; });

  it('signs in in the user\'s browser from a server start link, with no request from the page', async () => {
    const connectorStart = vi.fn(async () => true);
    window.NiceDesktop = { isDesktop: true, connectorStart };
    await IntegrationsView._initiateOAuthGeneric('Stripe', 'https://api.laforgeos.com/functions/v1/stripe-oauth');
    expect(connectorStart).toHaveBeenCalledWith('stripe', 'jwt-abc');
    expect(fetch).not.toHaveBeenCalled();
    expect(loc.href).toBe(START_PAGE);
    expect(lastToast()).toMatchObject({ title: 'Finish in your browser', message: 'Sign in to Stripe in your browser, then come back to LaForge.' });
  });

  it('opens one browser tab for a double-click on Connect, and lets a later click start again', async () => {
    let finish;
    const connectorStart = vi.fn(() => new Promise(r => { finish = r; }));
    window.NiceDesktop = { isDesktop: true, connectorStart };
    const URL_ = 'https://api.laforgeos.com/functions/v1/stripe-oauth';
    const first = IntegrationsView._initiateOAuthGeneric('Stripe', URL_);
    const second = IntegrationsView._initiateOAuthGeneric('Stripe', URL_);
    await second;
    await new Promise(r => setTimeout(r, 0));
    finish(true);
    await first;
    expect(connectorStart).toHaveBeenCalledTimes(1);
    connectorStart.mockImplementation(async () => true);
    await IntegrationsView._initiateOAuthGeneric('Stripe', URL_);
    expect(connectorStart).toHaveBeenCalledTimes(2);
  });

  it('says so when the browser could not be sent there', async () => {
    window.NiceDesktop = { isDesktop: true, connectorStart: vi.fn(async () => { throw { code: 'ESTART', message: 'Could not start signing in.' }; }) };
    await IntegrationsView._initiateOAuthGeneric('Stripe', 'https://api.nicespaceship.ai/functions/v1/stripe-oauth');
    expect(lastToast()).toMatchObject({ title: 'Connection failed', message: 'Could not start connecting Stripe, please try again.', type: 'error' });
    expect(loc.href).toBe(START_PAGE);
  });

  it('reloads connections when the browser hands a connector back, and says it is connected only when it is', async () => {
    let rows = [];
    const list = vi.fn(async () => rows);
    const db = SB.db;
    SB.db = () => ({ list });
    try {
      rows = [{ id: 'r1', catalog_id: 'stripe', status: 'connected' }];
      await IntegrationsView.desktopConnected('stripe');
      expect(list).toHaveBeenCalledWith({ userId: 'user-1' });
      expect(State.get('mcp_connections')).toEqual(rows);
      expect(lastToast()).toMatchObject({ title: 'Stripe connected' });

      Notify.send.mockClear();
      rows = [];
      await IntegrationsView.desktopConnected('github');
      expect(Notify.send).not.toHaveBeenCalled();

      // A hyphenated connector finds its own message.
      rows = [{ id: 'r2', catalog_id: 'cf-browser', status: 'connected' }];
      await IntegrationsView.desktopConnected('cf-browser');
      expect(lastToast()).toMatchObject({ title: 'Cloudflare Browser connected' });
    } finally { SB.db = db; }
  });
});

describe('IntegrationsView claiming a desktop sign-in', () => {
  const CLAIM = 'c'.repeat(43);
  let rows;
  const list = vi.fn(async () => rows);
  let db;
  beforeEach(() => { db = SB.db; SB.db = () => ({ list }); rows = []; list.mockClear(); });
  afterEach(() => { SB.db = db; delete window.NiceDesktop; });

  it('claims it with the user\'s token, then says it is connected', async () => {
    const connectorClaim = vi.fn(async () => { rows = [{ id: 'r1', catalog_id: 'stripe', status: 'connected' }]; return true; });
    window.NiceDesktop = { isDesktop: true, connectorClaim };
    await IntegrationsView.desktopConnected('stripe', CLAIM);
    expect(connectorClaim).toHaveBeenCalledWith('stripe', CLAIM, 'jwt-abc');
    expect(lastToast()).toMatchObject({ title: 'Stripe connected' });
  });

  it('says so when the sign-in was started for another account, or expired', async () => {
    window.NiceDesktop = { isDesktop: true, connectorClaim: vi.fn(async () => { throw { code: 'EOTHERACCOUNT' }; }) };
    await IntegrationsView.desktopConnected('stripe', CLAIM);
    expect(lastToast()).toMatchObject({ title: 'Not connected', message: 'This sign-in was started for a different LaForge account.', type: 'error' });
    window.NiceDesktop.connectorClaim = vi.fn(async () => { throw { code: 'EEXPIRED' }; });
    await IntegrationsView.desktopConnected('stripe', CLAIM);
    expect(lastToast()).toMatchObject({ title: 'Not connected', message: 'This sign-in expired. Connect Stripe again.' });
    window.NiceDesktop.connectorClaim = vi.fn(async () => { throw { code: 'ECLAIM' }; });
    await IntegrationsView.desktopConnected('stripe', CLAIM);
    expect(lastToast()).toMatchObject({ title: 'Connection failed', message: 'Could not finish connecting Stripe, please try again.' });
  });

  it('says which of Google\'s boxes were left unticked, and what to do when all were', async () => {
    session = { access_token: 'jwt-abc' };
    const connectorClaim = vi.fn(async () => { rows = [{ id: 'r1', catalog_id: 'google-calendar', status: 'connected' }]; return { missing: 'gmail,drive' }; });
    window.NiceDesktop = { isDesktop: true, connectorClaim };
    await IntegrationsView.desktopConnected('google', CLAIM);
    expect(lastToast()).toMatchObject({ title: 'Google connected', message: 'Connected without Gmail and Drive: their boxes were not ticked. To add them, disconnect Google Workspace and connect it again.' });
    connectorClaim.mockResolvedValue(true);
    await IntegrationsView.desktopConnected('google', CLAIM);
    expect(lastToast()).toMatchObject({ title: 'Google connected', message: 'Your Google account is now linked.' });
    connectorClaim.mockRejectedValue({ code: 'ENOTHING' });
    await IntegrationsView.desktopConnected('google', CLAIM);
    expect(lastToast()).toMatchObject({ title: 'Not connected', message: 'No box was ticked on Google\'s page. Connect again and tick the ones LaForge may read.', type: 'error' });
  });

  it('says a sign-in declined at the provider did not connect, and claims nothing', async () => {
    const connectorClaim = vi.fn();
    window.NiceDesktop = { isDesktop: true, connectorClaim };
    await IntegrationsView.desktopConnected('stripe', undefined, true);
    expect(connectorClaim).not.toHaveBeenCalled();
    expect(lastToast()).toMatchObject({ title: 'Not connected', message: "Signing in to Stripe didn't finish. Connect it again when you're ready.", type: 'error' });
  });

  it('asks a signed-out app to sign in first', async () => {
    session = null;
    const connectorClaim = vi.fn();
    window.NiceDesktop = { isDesktop: true, connectorClaim };
    await IntegrationsView.desktopConnected('stripe', CLAIM);
    expect(connectorClaim).not.toHaveBeenCalled();
    expect(lastToast()).toMatchObject({ title: 'Sign in required', message: 'Sign in to LaForge to finish connecting Stripe.' });
  });
});

describe('integrations.js source', () => {
  it('never builds an /authorize link or puts a user id in a URL', () => {
    const src = readFileSync(SOURCE_PATH, 'utf-8');
    expect(src).not.toMatch(/\/authorize\b/);
    expect(src).not.toMatch(/user_id=/);
  });
});
