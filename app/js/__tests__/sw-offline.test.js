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

const res = (body, status = 200) => ({ status, body, clone() { return this; }, text: async () => body, headers: { get: () => 'application/javascript' } });
const abs = (u) => new URL(typeof u === 'string' ? u : u.url, ORIGIN + '/app/').href;

function boot({ net }) {
  const store = new Map();
  const match = async (req, opts = {}) => {
    const url = abs(req);
    if (store.has(url)) return store.get(url);
    if (!opts.ignoreSearch) return undefined;
    const bare = url.split('?')[0];
    for (const [k, v] of store) if (k.split('?')[0] === bare) return v;
    return undefined;
  };
  const cache = {
    match,
    put: async (req, r) => { store.set(abs(req), r); },
    add: async (req) => { const r = await net(abs(req)); if (r.status !== 200) throw new Error('bad'); store.set(abs(req), r); },
    addAll: async (reqs) => { for (const q of reqs) await cache.add(q); },
  };
  const caches = { open: async () => cache, match, keys: async () => [], delete: async () => true };
  const handlers = {};
  const self = { location: { origin: ORIGIN }, addEventListener: (t, f) => { handlers[t] = f; }, registration: { scope: ORIGIN + '/app/' }, clients: { claim() {}, matchAll: async () => [] }, skipWaiting() {} };
  class Request { constructor(url) { this.url = abs(url); } }
  const fetch = (req) => net(abs(req));
  const api = new Function('self', 'caches', 'fetch', 'location', 'Request', SRC + '\nreturn { shellAssets, PRECACHE_ASSETS, WAIT };')(self, caches, fetch, { hostname: 'laforgeos.com' }, Request);
  const run = async (type, event) => { let out; const waits = []; handlers[type]({ ...event, respondWith: (p) => { out = p; }, waitUntil: (p) => { waits.push(p); } }); const r = await out; await Promise.all(waits); return r; };
  const get = (url, mode = 'no-cors') => run('fetch', { request: { url: abs(url), method: 'GET', mode } });
  return { api, store, run, get };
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

  it('keeps all of it on install, and one file that fails does not fail the install', async () => {
    const down = {};
    const base = site(down);
    const sw = boot({ net: async (url) => { if (url.includes('quick-notes.js')) return res('', 500); return base(url); } });
    await sw.run('install', {});
    const kept = [...sw.store.keys()];
    expect(kept).toContain(ORIGIN + '/app/');
    expect(kept).toContain(ORIGIN + '/app/offline.html');
    expect(kept.filter(u => /\.(js|css)(\?|$)/.test(u)).length).toBe(sw.api.shellAssets(HTML).length - 1);
    expect(kept.some(u => u.includes('quick-notes.js'))).toBe(false);
  });
});

describe('with the network gone', () => {
  let down, sw;
  beforeEach(async () => { down = {}; sw = boot({ net: site(down) }); await sw.run('install', {}); down.on = true; });

  it('serves the page and its files from what was kept at install', async () => {
    expect((await sw.get('/app/', 'navigate')).body).toBe(HTML);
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
    } finally { vi.useRealTimers(); }
  });
});
