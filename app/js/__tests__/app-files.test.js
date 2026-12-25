import { describe, it, expect, vi } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { createHash } from 'crypto';

// A missing or renamed file fails silently in production: the host answers
// any unknown /app/ path with index.html (200), so a script tag or a
// precache entry pointing nowhere just yields HTML where JS was expected.
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const APP = join(ROOT, 'app');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

describe('files the app points to exist', () => {
  it('every local script and stylesheet in index.html', () => {
    const html = readFileSync(join(APP, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+)"/g)].map(m => m[1])
      .filter(u => !/^(https?:|data:|#)/.test(u))
      .map(u => u.split('?')[0]);
    expect(refs.length).toBeGreaterThan(50);
    const missing = refs.filter(u => !existsSync(u.startsWith('/') ? join(ROOT, u) : join(APP, u)));
    expect(missing).toEqual([]);
  });

  // The scripts and stylesheets are no longer listed in the worker: it
  // reads them from the page (see sw-offline.test.js). What is left here is
  // the short list of files it always keeps.
  it('every entry in the service worker precache list', () => {
    const sw = readFileSync(join(APP, 'sw.js'), 'utf8');
    const list = sw.slice(sw.indexOf('PRECACHE_ASSETS'), sw.indexOf('];', sw.indexOf('PRECACHE_ASSETS')));
    const paths = [...list.matchAll(/'(\/[^']+)'/g)].map(m => m[1]).filter(p => p !== '/app/' && p !== '/');
    expect(paths.length).toBeGreaterThan(2);
    expect(paths.filter(p => !existsSync(join(ROOT, p)))).toEqual([]);
  });
});

describe('the installed app\'s shortcuts', () => {
  it('call a page what the app\'s own menu calls it', () => {
    const { shortcuts } = JSON.parse(readFileSync(join(APP, 'manifest.json'), 'utf8'));
    const page = new DOMParser().parseFromString(readFileSync(join(APP, 'index.html'), 'utf8'), 'text/html');
    const inMenu = shortcuts.map(s => [s, page.querySelector(`.side-popover-item[href="${s.url.replace('/app/', '')}"]`)]).filter(([, a]) => a);
    expect(inMenu.length).toBeGreaterThan(0);
    for (const [s, a] of inMenu) expect([s.name, s.short_name]).toEqual([a.textContent.trim(), a.textContent.trim()]);
  });
});

// On a first visit nothing is kept yet: a dropped connection left the bare
// page, dark and empty, with nothing on it that said why.
describe('the page, when the app\'s script does not arrive', () => {
  const loaded = (router) => {
    document.body.innerHTML = '<div id="app-view"></div>';
    const html = readFileSync(join(APP, 'index.html'), 'utf8');
    const code = [...html.matchAll(/<script>([\s\S]*?)<\/script\b[^>]*>/gi)].map(m => m[1]).find(s => s.includes("'load'"));
    let onLoad;
    const win = { addEventListener: (type, fn) => { if (type === 'load') onLoad = fn; }, scrollTo() {}, location: { reload: vi.fn() } };
    new Function('window', 'location', 'Router', code)(win, win.location, router);
    onLoad();
    return { view: document.getElementById('app-view'), win };
  };

  it('says so, with a way to try again', () => {
    const { view, win } = loaded(undefined);
    expect(view.textContent).toContain('La Forge could not load');
    view.querySelector('button').click();
    expect(win.location.reload).toHaveBeenCalled();
    // The app running: its own pages are what is on the page.
    expect(loaded({}).view.innerHTML).toBe('');
  });
});

describe('the vendored supabase-js', () => {
  it('is byte-identical to the pinned @supabase/supabase-js in package.json', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    const version = pkg.devDependencies['@supabase/supabase-js'];
    const vendored = join(APP, 'vendor', `supabase-js-${version}.js`);
    expect(existsSync(vendored)).toBe(true);
    expect(sha(vendored)).toBe(sha(join(ROOT, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js')));
    expect(readFileSync(join(APP, 'index.html'), 'utf8')).toContain(`./vendor/supabase-js-${version}.js`);
  });
});

// Notes, favorites and a queue for changes made offline loaded with every
// page, each waiting for a button that no page had.
it('no script waits for an element that is on no page', () => {
  const html = readFileSync(join(APP, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script[^>]*\ssrc="\.\/(js\/[^"?]+)/g)].map(m => readFileSync(join(APP, m[1]), 'utf8'));
  // As markup writes an id, or a script gives one to what it makes.
  const ids = new Set([...[html, ...scripts].join('\n').matchAll(/\bid\s*[=:]\s*\\?["']([\w-]+)/gi)].map(m => m[1]));
  const sought = scripts.flatMap(s => [...s.matchAll(/getElementById\(\s*['"]([\w-]+)['"]/g)].map(m => m[1]));
  expect(sought.length).toBeGreaterThan(100);
  expect([...new Set(sought)].filter(id => !ids.has(id))).toEqual([]);
});
