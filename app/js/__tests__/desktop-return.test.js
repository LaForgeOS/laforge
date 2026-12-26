/**
 * laforgeos.com/desktop-return: where the user's browser lands after signing
 * in for the desktop app. It hands back to the app through a laforge:// link
 * with only what the app needs (a connector's id, or an account sign-in's
 * PKCE code), and takes the code out of the address once it has.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '../../..');
const SRC = readFileSync(resolve(ROOT, 'site/desktop-return.js'), 'utf-8');
const HTML = readFileSync(resolve(ROOT, 'site/desktop-return.html'), 'utf-8');

function land(search, hash = '') {
  document.body.innerHTML = HTML.replace(/^[\s\S]*<body[^>]*>/, '').replace(/<\/body>[\s\S]*$/, '');
  const go = vi.fn();
  const replaceState = vi.fn();
  const api = new Function('loc', 'go', 'replaceState', SRC + '\nreturn DesktopReturn;')(
    { search, hash, pathname: '/desktop-return' }, go, replaceState);
  api.run({ search, hash, pathname: '/desktop-return' }, go, replaceState);
  return { go, replaceState, api, open: document.getElementById('open-app'), title: document.querySelector('h1').textContent, text: document.getElementById('return-text').textContent };
}

describe('desktop-return', () => {
  it('hands a connector back by its id only', () => {
    const r = land('?service=stripe&stripe_connected=true');
    expect(r.go).toHaveBeenCalledWith('laforge://connected?service=stripe');
    expect(r.open.getAttribute('href')).toBe('laforge://connected?service=stripe');
    expect(r.title).toBe('Connected');
    expect(r.text).toBe('Return to LaForge to use it.');
  });

  it('hands a held connector sign-in back with its claim, then takes the claim out of the address', () => {
    const claim = 'c'.repeat(43);
    const r = land('?service=stripe&claim=' + claim);
    expect(r.go).toHaveBeenCalledWith('laforge://connected?service=stripe&claim=' + claim);
    expect(r.replaceState).toHaveBeenCalledWith(null, '', '/desktop-return');
    expect(r.title).toBe('Almost connected');
    expect(r.text).toBe('Open LaForge to finish.');
    // Not a claim: handed back without it.
    expect(land('?service=stripe&claim=bad').go).toHaveBeenCalledWith('laforge://connected?service=stripe');
  });

  it('hands an account sign-in back by its code, then takes the code out of the address', () => {
    const r = land('?code=3f1b6c2e-9a7d-4c1e-8b2a-0d5e6f7a8b9c');
    expect(r.go).toHaveBeenCalledWith('laforge://auth?code=3f1b6c2e-9a7d-4c1e-8b2a-0d5e6f7a8b9c');
    expect(r.replaceState).toHaveBeenCalledWith(null, '', '/desktop-return');
    expect(r.title).toBe('Finish signing in');
  });

  it('says what went wrong and still hands back, so the app stops waiting', () => {
    const r = land('?error=access_denied&error_description=The+user+said+no');
    expect(r.go).toHaveBeenCalledWith('laforge://auth?error=The%20user%20said%20no');
    expect(r.title).toBe('Sign-in did not finish');
    const c = land('?service=github&error=declined');
    expect(c.go).toHaveBeenCalledWith('laforge://connected?service=github&declined=1');
    expect(c.title).toBe('Not connected');
  });

  it('opens nothing for an address it does not know', () => {
    for (const q of ['', '?service=../x', '?code=a%20b', '?next=laforge://evil']) {
      const r = land(q);
      expect(r.go, q).not.toHaveBeenCalled();
      expect(r.open.hidden, q).toBe(true);
    }
  });

  it('never says how many services LaForge connects to, and uses no em dashes', () => {
    expect(HTML + SRC).not.toMatch(/—/);
    expect(HTML).not.toMatch(/\d+\+? (apps|services|connectors)/);
  });
});

describe('the site serves desktop-return', () => {
  it('with a strict policy, no referrer and no caching', () => {
    const headers = readFileSync(resolve(ROOT, '_headers'), 'utf-8').replace(/\r\n/g, '\n');
    const block = headers.split(/\n(?=\/)/).find(b => b.startsWith('/desktop-return\n'));
    expect(block).toBeTruthy();
    expect(block).toMatch(/Content-Security-Policy: default-src 'none'; script-src 'self'/);
    expect(block).toMatch(/Referrer-Policy: no-referrer/);
    expect(block).toMatch(/Cache-Control: no-store/);
  });
});
