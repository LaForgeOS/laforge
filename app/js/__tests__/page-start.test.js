/**
 * What app/index.html does by itself, before the app's scripts load.
 * Pinned:
 *   - the storage held back while the app is open (Utils.holdRoom) is let
 *     go before supabase-js runs: it tries at once whether it can write,
 *     and with no room it never read the sign-in, so the app opened signed
 *     out, with every chat gone from sight,
 *   - with cookies blocked for the site, where the app can't start at all,
 *     the page says what to do.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const HTML = readFileSync(resolve(import.meta.dirname, '../../index.html'), 'utf8');
// The page's own scripts up to supabase-js, in order.
const early = [...HTML.slice(0, HTML.indexOf('vendor/supabase-js')).matchAll(/<script>([\s\S]*?)<\/script\b[^>]*>/gi)].map(m => m[1]);
// eslint-disable-next-line no-new-func
const start = () => early.forEach(js => new Function(js)());

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('the page before the app', () => {
  const page = () => { document.body.innerHTML = '<nav id="app-sidebar"></nav><div id="app-view"></div>'; vi.stubGlobal('matchMedia', () => ({ matches: false })); };

  it('lets go of the storage held back, before supabase-js looks', () => {
    page();
    localStorage.setItem(Utils.KEYS.room, ' '.repeat(2000));
    localStorage.setItem('nice-auth', 'kept');
    start();
    expect(localStorage.getItem(Utils.KEYS.room)).toBeNull();
    expect(localStorage.getItem('nice-auth')).toBe('kept');
    expect(document.getElementById('app-view').textContent).toBe('');
  });

  it('says so when the browser blocks cookies for the site', () => {
    page();
    vi.stubGlobal('localStorage', null);
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('Access is denied for this document.', 'SecurityError'); } });
    expect(start).not.toThrow();
    // An element, not bare text: the app's own "did not finish loading" (nice.js) then leaves it.
    expect(document.querySelector('#app-view > [role=alert]').textContent).toContain('La Forge needs cookies');
  });
});
