/**
 * The service worker's offline behaviour. It once kept a hand-written list
 * of half the app's scripts, under addresses the page never asked for (no
 * ?v=), so the app opened offline as bare HTML after a first visit or an
 * update. It now keeps what the page itself lists, at the page's own
 * addresses, and falls back to a kept copy when the network is gone,
 * failing or stalled.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = readFileSync(join(APP, 'sw.js'), 'utf8');
const HTML = readFileSync(join(APP, 'index.html'), 'utf8');
const ORIGIN = 'https://laforgeos.com';

const res = (body, status = 200, type = 'application/javascript') => ({ status, body, clone() { return this; }, text: async () => body, headers: { get: () => type } });
const abs = (u) => new URL(typeof u === 'string' ? u : u.url, ORIGIN + '/app/').href;

// `version` as build-site.js stamps a deploy's worker; without one it is the
// repository's own. `stores`: another worker's, for two releases on one device.
function boot({ net, version, stores = new Map() }) {
  // Each named cache its own store, as a browser keeps them.
  const storeOf = (name) => { if (!stores.has(name)) stores.set(name, new Map()); return stores.get(name); };
  const matchIn = (list) => async (req, opts = {}) => {
    const url = abs(req);
    for (const store of list()) if (store.has(url)) return store.get(url);
    if (!opts.ignoreSearch) return undefined;
    const bare = url.split('?')[0];
    for (const store of list()) for (const [k, v] of store) if (k.split('?')[0] === bare) return v;
    return undefined;
  };
  const cacheOf = (name) => {
    const store = storeOf(name);
    const cache = {
      match: matchIn(() => [store]),
      put: async (req, r) => { store.set(abs(req), r); },
      add: async (req) => { const r = await net(abs(req)); if (r.status !== 200) throw new Error('bad'); store.set(abs(req), r); },
      addAll: async (reqs) => { for (const q of reqs) await cache.add(q); },
    };
    return cache;
  };
  const caches = { open: async (name) => cacheOf(name), match: matchIn(() => [...stores.values()]), keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name) };
  const handlers = {};
  const self = { location: { origin: ORIGIN }, addEventListener: (t, f) => { handlers[t] = f; }, registration: { scope: ORIGIN + '/app/' }, clients: { claim() {}, matchAll: async () => [] }, skipWaiting() {} };
  class Request { constructor(url) { this.url = abs(url); } }
  const fetch = (req) => net(abs(req), req);
  const src = version ? SRC.replace(/const CACHE_VERSION = \d+/, `const CACHE_VERSION = ${version}`) : SRC;
  const api = new Function('self', 'caches', 'fetch', 'location', 'Request', src + '\nreturn { shellAssets, PRECACHE_ASSETS, WAIT, CACHE_NAME, DATA_CACHE };')(self, caches, fetch, { hostname: 'laforgeos.com' }, Request);
  const seen = { answered: false };
  const run = async (type, event) => { let out; const waits = []; seen.answered = false; handlers[type]({ ...event, respondWith: (p) => { out = p; seen.answered = true; }, waitUntil: (p) => { waits.push(p); } }); const r = await out; await Promise.all(waits); return r; };
  const headersOf = (h) => ({ get: (name) => { const k = Object.keys(h).find(x => x.toLowerCase() === String(name).toLowerCase()); return k ? h[k] : null; } });
  const get = (url, mode = 'no-cors', headers = {}) => run('fetch', { request: { url: abs(url), method: 'GET', mode, headers: headersOf(headers) } });
  return { api, store: storeOf(api.CACHE_NAME), data: storeOf(api.DATA_CACHE), stores, seen, run, get };
}

const site = (down) => async (url) => {
  if (down.on) throw new TypeError('Failed to fetch');
  const path = new URL(url).pathname;
  if (path === '/app/' || path === '/app/index.html') return res(HTML);
  return res('// ' + path);
};

describe('what the worker keeps', () => {
  it('reads every local script and stylesheet out of the page, at the page\'s own address', () => {
    const { api } = boot({ net: site({}) });
    const list = api.shellAssets(HTML);
    const inPage = [...HTML.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+)"/g)].map(m => m[1])
      .filter(u => !/^https?:/.test(u) && /\.(js|css)(\?|$)/.test(u));
    expect(inPage.length).toBeGreaterThan(50);
    expect(list).toHaveLength(new Set(inPage).size);
    expect(list).toContain('/app/js/nice.js' + (HTML.match(/nice\.js(\?v=\w+)/) || [, ''])[1]);
    expect(list.every(u => u.startsWith('/app/') || u.startsWith('/public/'))).toBe(true);
    // Nothing from another site (the font stylesheet).
    expect(list.some(u => /fonts|googleapis/.test(u))).toBe(false);
  });

  it('keeps the screens laforgeos.com loads when first opened, which its page lists as prefetches', () => {
    const { api } = boot({ net: site({}) });
    // As build-site.js writes them, after the bundle.
    const built = '<script defer src="./js/nice.bundle.min.js?v=9"></script>\n'
      + '<link rel="prefetch" as="script" data-view="VaultView" href="./js/lazy/VaultView.js?v=9">\n'
      + '<link rel="prefetch" as="script" data-view="DocsView" href="./js/lazy/DocsView.js?v=9">\n';
    expect(api.shellAssets(built)).toEqual(['/app/js/nice.bundle.min.js?v=9', '/app/js/lazy/VaultView.js?v=9', '/app/js/lazy/DocsView.js?v=9']);
  });

  it('keeps all of it on install, and one file that fails does not fail the install', async () => {
    const down = {};
    const base = site(down);
    const sw = boot({ net: async (url) => { if (url.includes('font-picker.js')) return res('', 500); return base(url); } });
    await sw.run('install', {});
    const kept = [...sw.store.keys()];
    expect(kept).toContain(ORIGIN + '/app/');
    expect(kept).toContain(ORIGIN + '/app/offline.html');
    expect(kept.filter(u => /\.(js|css)(\?|$)/.test(u)).length).toBe(sw.api.shellAssets(HTML).length - 1);
    expect(kept.some(u => u.includes('font-picker.js'))).toBe(false);
  });
});

describe('with the network gone', () => {
  let down, sw;
  beforeEach(async () => { down = {}; sw = boot({ net: site(down) }); await sw.run('install', {}); down.on = true; });

  it('serves the page and its files from what was kept at install', async () => {
    expect((await sw.get('/app/', 'navigate')).body).toBe(HTML);
    const logo = '/assets/laforge/LaForge-wordmark-black.svg';
    expect((await sw.get(logo)).body).toBe('// ' + logo);
    for (const u of sw.api.shellAssets(HTML)) expect((await sw.get(u)).body).toBe('// ' + u.split('?')[0]);
  });

  it('serves a file kept under another ?v=', async () => {
    expect((await sw.get('/app/js/nice.js?v=an-older-deploy')).body).toBe('// /app/js/nice.js');
  });

  it('opens the app for an address with a query, not the offline page', async () => {
    expect((await sw.get('/app/?credit=5', 'navigate')).body).toBe(HTML);
  });

  it('shows the offline page only when nothing is kept', async () => {
    sw.store.delete(ORIGIN + '/app/');
    const page = await sw.get('/app/', 'navigate');
    expect(await page.text()).toContain("You're offline");
  });
});

describe('with the server failing or stalled', () => {
  it('opens the kept app when the server answers 5xx', async () => {
    const down = {};
    const base = site(down);
    let failing = false;
    const sw = boot({ net: async (url) => (failing ? res('Bad gateway', 502) : base(url)) });
    await sw.run('install', {});
    failing = true;
    expect((await sw.get('/app/', 'navigate')).body).toBe(HTML);
    // A file is passed through as the server gave it: a broken script is not hidden.
    expect((await sw.get('/app/js/nice.js?v=x')).status).toBe(502);
  });

  // A network that wants a sign-in, or a company's filter, can give a page of
  // its own for every address, as a 200. It took the app's place offline.
  it('shows the page a network puts in front of the app, and does not keep it', async () => {
    const down = {};
    const base = site(down);
    let network = false;
    const PAGE = '<!DOCTYPE html><h1>Hotel Wi-Fi</h1>';
    const sw = boot({ net: async (url) => (network ? res(PAGE, 200, 'text/html; charset=utf-8') : base(url)) });
    await sw.run('install', {});
    network = true;
    const script = sw.api.shellAssets(HTML).find(u => u.includes('nice.js'));
    const API = 'https://abcdefgh.supabase.co/rest/v1/notifications?select=*';
    expect((await sw.get('/app/', 'navigate')).body).toBe(PAGE);
    for (const u of [script, '/app/icons/icon-192.png', API]) await sw.get(u);
    network = false;
    down.on = true;
    expect((await sw.get('/app/', 'navigate')).body).toBe(HTML);
    expect((await sw.get(script)).body).toBe('// /app/js/nice.js');
    expect((await sw.get('/app/icons/icon-192.png')).body).toBe('// /app/icons/icon-192.png');
    expect(sw.data.size).toBe(0);
  });

  // A deploy's files are not asked for again once kept: a wrong one would stay.
  it('keeps no page in the place of a script at install either', async () => {
    const base = site({});
    let wrong = true;
    const sw = boot({ version: 1790000001000, net: async (url) => (wrong && url.includes('/nice.js') ? res('<!DOCTYPE html>', 200, 'text/html') : base(url)) });
    await sw.run('install', {});
    wrong = false;
    const script = sw.api.shellAssets(HTML).find(u => u.includes('/nice.js'));
    expect((await sw.get(script)).body).toBe('// /app/js/nice.js');
  });

  it('serves the kept copy after a wait, and lets the request finish', async () => {
    vi.useFakeTimers();
    try {
      const base = site({});
      let hang = false; let finish;
      const sw = boot({ net: (url) => (hang ? new Promise(r => { finish = () => r(res('fresh')); }) : base(url)) });
      await sw.run('install', {});
      hang = true;
      const asked = sw.api.shellAssets(HTML).find(u => u.includes('nice.js'));
      let got;
      const p = new Promise(done => sw.run('fetch', { request: { url: ORIGIN + asked, method: 'GET', mode: 'no-cors' } }).then(r => { got = r; done(); }));
      await vi.advanceTimersByTimeAsync(sw.api.WAIT - 100);
      expect(got).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      await p;
      expect(got.body).toBe('// /app/js/nice.js');
      // The slow answer still lands, and is the copy kept for next time.
      finish();
      await vi.advanceTimersByTimeAsync(1);
      expect(sw.store.get(ORIGIN + asked).body).toBe('fresh');
      // The app too, whatever query its address carries.
      let page;
      sw.get('/app/?ref=abc', 'navigate').then(r => { page = r; });
      await vi.advanceTimersByTimeAsync(sw.api.WAIT + 100);
      expect(page && page.body).toBe(HTML);
    } finally { vi.useRealTimers(); }
  });
});

/* The site answers a script's address with the newest release's file,
   whatever ?v= it carries. A window still running an older release was
   handed that file and broke, though its own was kept on the device; and
   every visit fetched every file again. */
describe('a release, once kept', () => {
  const V1 = 1790000001000, V2 = 1790000002000;
  const LAZY = '/app/js/lazy/SettingsView.js?v=';
  const pageOf = (v) => `<main id="app-view"></main><script defer src="./js/nice.bundle.min.js?v=${v}"></script>\n`
    + `<link rel="prefetch" as="script" data-view="SettingsView" href="./js/lazy/SettingsView.js?v=${v}">`;
  // What the site serves now, and how often it is asked.
  let live, asked, down;
  const net = async (url) => {
    asked.push(url.replace(ORIGIN, ''));
    if (down === 'gone') throw new TypeError('Failed to fetch');
    if (down) return res('Service unavailable', down, 'text/html');
    const path = new URL(url).pathname;
    return path === '/app/' ? res(pageOf(live), 200, 'text/html') : res(`${path} of ${live}`);
  };
  const deploy = async (version, stores) => {
    live = version;
    const sw = boot({ net, version, stores });
    await sw.run('install', {});
    return sw;
  };
  beforeEach(() => { asked = []; down = null; });

  it('opens a screen from the page\'s own release after another has gone out', async () => {
    const sw = await deploy(V1);
    live = V2;
    expect((await sw.get(LAZY + V1)).body).toBe(`/app/js/lazy/SettingsView.js of ${V1}`);
  });

  it('is not fetched again on the next visit', async () => {
    const sw = await deploy(V1);
    asked.length = 0;
    await sw.get('/app/js/nice.bundle.min.js?v=' + V1);
    await sw.get(LAZY + V1);
    expect(asked).toEqual([]);
    // The page is asked for each time, so a new release is seen.
    await sw.get('/app/', 'navigate');
    expect(asked).toEqual(['/app/']);
    // So are the repository's own files, whose ?v= stays as they are edited.
    const dev = boot({ net: site({}) });
    await dev.run('install', {});
    const address = [...dev.store.keys()].find(u => u.includes('/nice.js?v='));
    dev.store.set(address, res('before the edit'));
    expect((await dev.get(address)).body).toBe('// /app/js/nice.js');
  });

  it('opens the app when the site answers 503', async () => {
    const sw = await deploy(V1);
    down = 503;
    expect((await sw.get('/app/', 'navigate')).body).toBe(pageOf(V1));
    expect((await sw.get('/app/js/nice.bundle.min.js?v=' + V1)).body).toBe(`/app/js/nice.bundle.min.js of ${V1}`);
  });

  it('stays for a window that still runs it when another takes the update, and goes with the next', async () => {
    const first = await deploy(V1);
    await first.get('/app/?credit=5', 'navigate');
    const second = await deploy(V2, first.stores);
    await second.run('activate', {});
    // The new worker answers both windows now.
    expect((await second.get(LAZY + V1)).body).toBe(`/app/js/lazy/SettingsView.js of ${V1}`);
    expect((await second.get(LAZY + V2)).body).toBe(`/app/js/lazy/SettingsView.js of ${V2}`);
    // Only the scripts and styles: offline, the app that opens is the new one.
    down = 'gone';
    expect((await second.get('/app/', 'navigate')).body).toBe(pageOf(V2));
    expect((await second.get('/app/?credit=5', 'navigate')).body).toBe(pageOf(V2));
    expect((await second.get('/app/icons/icon-192.png')).body).toBe(`/app/icons/icon-192.png of ${V2}`);
    down = null;
    const third = await deploy(1790000003000, first.stores);
    await third.run('activate', {});
    expect([...first.stores.keys()].filter(k => k.includes(String(V1)))).toEqual([]);
  });

  it('leaves the voice and speech models a person downloaded where they are', async () => {
    const first = await deploy(V1);
    first.stores.set('laforge-hearing', new Map([['model', res('27 MB')]]));
    first.stores.set('phonon-webgpu', new Map());
    first.stores.set(`nice-v${V1}-data`, new Map());
    const second = await deploy(V2, first.stores);
    await second.run('activate', {});
    expect(first.stores.has('laforge-hearing')).toBe(true);
    expect(first.stores.has('phonon-webgpu')).toBe(true);
    // The last release's copies of the account's answers do go.
    expect(first.stores.has(`nice-v${V1}-data`)).toBe(false);
  });

});

/* What the account's API answers are kept for: the same account, offline.
   They were once kept by address alone, and no address names the account:
   on a shared browser the next person's failed request was answered with
   the last person's rows, and ChatSync then sent them into the wrong account. */
describe('answers from the account\'s API', () => {
  const API = 'https://abcdefgh.supabase.co';
  const ROWS = API + '/rest/v1/notifications?select=*&order=created_at.desc&limit=50';
  const USER = API + '/auth/v1/user';
  const KEY = 'project-anon-key';
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const token = (claims) => b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(claims) + '.signature';
  const as = (sub) => ({ apikey: KEY, Authorization: 'Bearer ' + token({ sub, role: 'authenticated', email: sub + '@example.test' }) });
  const nobody = { apikey: KEY, Authorization: 'Bearer ' + KEY };

  // The server answers by who asks, as row security does.
  let down, sw;
  const whoAsked = (req) => { const a = req.headers.get('authorization') || ''; const m = /"sub":"([^"]+)"/.exec(a.includes('.') ? Buffer.from(a.split('.')[1], 'base64').toString() : ''); return m ? m[1] : 'nobody'; };
  beforeEach(() => {
    down = {};
    sw = boot({ net: async (url, req) => { if (down.on) throw new TypeError('Failed to fetch'); return res('answer for ' + whoAsked(req)); } });
  });
  const offline = async (url, headers) => { down.on = true; try { return await sw.get(url, 'cors', headers); } catch (e) { return undefined; } finally { down.on = false; } };

  it('are never given to another account, or to someone signed out', async () => {
    expect((await sw.get(ROWS, 'cors', as('user-a'))).body).toBe('answer for user-a');
    expect((await sw.get(USER, 'cors', as('user-a'))).body).toBe('answer for user-a');
    // The next person on this browser, whose own request fails.
    expect(await offline(ROWS, as('user-b'))).toBeUndefined();
    expect(await offline(USER, as('user-b'))).toBeUndefined();
    expect(await offline(ROWS, nobody)).toBeUndefined();
    expect(await offline(ROWS, {})).toBeUndefined();
  });

  it('are still there for the same account when the network is gone', async () => {
    await sw.get(ROWS, 'cors', as('user-a'));
    await sw.get(ROWS, 'cors', as('user-b'));
    expect((await offline(ROWS, as('user-a'))).body).toBe('answer for user-a');
    expect((await offline(ROWS, as('user-b'))).body).toBe('answer for user-b');
    // A later sign-in of the same account carries a new token: still its own.
    const later = { apikey: KEY, Authorization: 'Bearer ' + token({ sub: 'user-a', role: 'authenticated', iat: 2 }) };
    expect((await offline(ROWS, later)).body).toBe('answer for user-a');
  });

  // An old answer read as news from another device put old chats back over
  // newer ones; and a connection's row holds the keys to another account.
  it('are never kept, or given from a copy, for synced chats, their files and connections', async () => {
    for (const url of [
      API + '/rest/v1/chat_sync_items?select=kind,item_id,data,deleted,updated_at&order=updated_at.asc&limit=500',
      API + '/rest/v1/mcp_connections?select=*&user_id=eq.user-a',
      API + '/storage/v1/object/chat-files/user-a/m1.0.json',
    ]) {
      await sw.get(url, 'cors', as('user-a'));
      expect(sw.seen.answered).toBe(false);
      expect(await offline(url, as('user-a'))).toBeUndefined();
    }
    expect(sw.data.size).toBe(0);
    // A table whose name only begins the same is another table.
    await sw.get(API + '/rest/v1/mcp_connections_log?select=*', 'cors', as('user-a'));
    expect(sw.data.size).toBe(1);
  });

  it('keeps what anyone may read for whoever is signed out', async () => {
    await sw.get(API + '/rest/v1/catalog?select=*', 'cors', nobody);
    expect((await offline(API + '/rest/v1/catalog?select=*', nobody)).body).toBe('answer for nobody');
    expect(await offline(API + '/rest/v1/catalog?select=*', as('user-a'))).toBeUndefined();
  });

  it('keeps nothing when it cannot tell whose the answer is', async () => {
    const odd = { apikey: KEY, Authorization: 'Bearer not-a-token-it-can-read' };
    // Left to the network alone: the worker does not answer, or keep.
    await sw.get(ROWS, 'cors', odd);
    expect(sw.seen.answered).toBe(false);
    expect(sw.data.size).toBe(0);
    expect(await offline(ROWS, odd)).toBeUndefined();
  });

  it('never serves a copy kept by address alone, as older versions kept them', async () => {
    sw.data.set(ROWS, res('rows of whoever was here before'));
    sw.store.set(ROWS, res('rows of whoever was here before'));
    expect(await offline(ROWS, as('user-b'))).toBeUndefined();
    expect(await offline(ROWS, nobody)).toBeUndefined();
  });

  // "The last 30 days" is another address a moment later. Kept with its time,
  // each look left one more copy, and offline none of them was found.
  it('are one copy for a read since some time, and found again later', async () => {
    const since = (time, more = '') => API + '/rest/v1/credit_transactions?select=*&' + new URLSearchParams({ created_at: 'gte.' + time }) + '&order=created_at.desc' + more;
    await sw.get(since('2026-11-24T10:00:00.000Z'), 'cors', as('user-a'));
    await sw.get(since('2026-11-24T10:05:30.123Z'), 'cors', as('user-a'));
    expect(sw.data.size).toBe(1);
    expect((await offline(since('2026-11-25T09:00:00.000Z'), as('user-a'))).body).toBe('answer for user-a');
    // The rest of the address still counts, and whose it is.
    expect(await offline(since('2026-11-25T09:00:00.000Z', '&offset=1000'), as('user-a'))).toBeUndefined();
    expect(await offline(since('2026-11-24T10:00:00.000Z'), as('user-b'))).toBeUndefined();
  });

  it('drops them all when the page says the account is out', async () => {
    await sw.get(ROWS, 'cors', as('user-a'));
    expect(sw.data.size).toBe(1);
    await sw.run('message', { data: { type: 'FORGET_ACCOUNT_DATA' } });
    expect(sw.stores.has(sw.api.DATA_CACHE)).toBe(false);
    expect(await offline(ROWS, as('user-a'))).toBeUndefined();
  });

  it('drops one that was still on its way when the account went out', async () => {
    let answer;
    const slow = boot({ net: () => new Promise(done => { answer = () => done(res('answer for user-a')); }) });
    const asked = slow.get(ROWS, 'cors', as('user-a'));
    await slow.run('message', { data: { type: 'FORGET_ACCOUNT_DATA' } });
    answer();
    expect((await asked).body).toBe('answer for user-a');
    expect((slow.stores.get(slow.api.DATA_CACHE) || new Map()).size).toBe(0);
  });

  it('keeps the app itself when the account\'s answers are dropped', async () => {
    const app = boot({ net: site({}) });
    await app.run('install', {});
    const kept = app.store.size;
    expect(kept).toBeGreaterThan(50);
    await app.run('message', { data: { type: 'FORGET_ACCOUNT_DATA' } });
    expect(app.store.size).toBe(kept);
  });
});
