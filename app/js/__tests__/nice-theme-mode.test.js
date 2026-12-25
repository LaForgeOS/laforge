/**
 * Match system, light and dark as one choice (Theme.mode, Theme.setMode in
 * nice.js), and the three buttons for it beside Themes in the account menu.
 */

import { describe, it, expect, beforeEach, onTestFinished, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
let systemDark = false;
window.matchMedia = (q) => ({ matches: /dark/.test(q) && systemDark, addEventListener() {}, removeEventListener() {} });
loadModule('nice.js');

const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
const html = readFileSync(resolve(__dirname, '..', '..', 'index.html'), 'utf-8');

beforeEach(() => {
  systemDark = false;
  localStorage.removeItem('ns-theme-auto');
  Theme.set('nice');
});

describe('light, dark or the system\'s', () => {
  it('picks one half of the pair in use, and turns Match system off', () => {
    expect(Theme.mode()).toBe('light');
    Theme.setMode('dark');
    expect([Theme.current(), Theme.mode()]).toEqual(['nice-dark', 'dark']);
    Theme.setMode('system');
    expect([Theme.current(), Theme.mode(), Theme.followsSystem()]).toEqual(['nice', 'system', true]);
    // Dark while the system is light: it stays, as Match system is off.
    Theme.setMode('dark');
    expect([Theme.current(), Theme.mode(), Theme.followsSystem()]).toEqual(['nice-dark', 'dark', false]);
    Theme.set('office');
    Theme.setMode('dark');
    expect(Theme.current()).toBe('office-dark');
  });

  it('follows a dark system', () => {
    systemDark = true;
    Theme.setMode('system');
    expect(Theme.current()).toBe('nice-dark');
  });

  it('is none of them on a theme with one look, and goes to NICE from there', () => {
    Theme.set('hal-9000');
    expect(Theme.mode()).toBeNull();
    Theme.setMode('sepia');
    expect(Theme.current()).toBe('hal-9000');
    Theme.setMode('dark');
    expect([Theme.current(), Theme.mode()]).toEqual(['nice-dark', 'dark']);
    Theme.set('hal-9000');
    Theme.setMode('system');
    expect([Theme.current(), Theme.mode()]).toEqual(['nice', 'system']);
  });
});

// Drawn again when the system turned dark, a page lost what was half typed
// on it and went back to its top, and a chat to its end.
describe('the page, when light turns dark', () => {
  it('stays as it is, but where the look itself is drawn on it', () => {
    const was = Router.refresh, refresh = Router.refresh = vi.fn();
    onTestFinished(() => { Router.refresh = was; document.body.innerHTML = ''; });
    const redrawn = (go) => { refresh.mockClear(); go(); return refresh.mock.calls.length; };
    const page = (html) => { document.body.innerHTML = `<main id="app-view">${html}</main>`; };
    page('<textarea></textarea>');
    expect(redrawn(() => Theme.setMode('dark'))).toBe(0);
    expect(Theme.current()).toBe('nice-dark');
    expect(redrawn(() => Theme.setMode('system'))).toBe(0);
    // Another theme has other words, and marks of its own.
    expect([redrawn(() => Theme.set('office')), redrawn(() => Theme.set('office-dark')), redrawn(() => Theme.set('hal-9000'))]).toEqual([1, 0, 1]);
    // The reactor, and the cards on Themes, which say which one is in use.
    for (const part of ['<canvas></canvas>', '<div class="theme-card"></div>']) {
      page(part);
      Theme.set('nice');
      expect(redrawn(() => Theme.set('nice-dark'))).toBe(1);
    }
    // The Theme Editor puts its own theme on again.
    page('<input />');
    Theme.wear(Theme.getTheme('matrix'));
    expect(redrawn(() => Theme.set('nice'))).toBe(1);
  });
});

// "Toggle Theme" in search passed over the two dark looks, so someone who
// left the one they had never came back to it.
describe('the command for the next theme', () => {
  it('goes through every theme, and back to the first', () => {
    const next = NavCommands.COMMANDS.find(c => c.id === 'cycle-theme').run;
    const all = Theme.list().map(t => t.id);
    const seen = all.map(() => { next(); return Theme.current(); });
    expect([...seen].sort()).toEqual([...all].sort());
    expect(seen.at(-1)).toBe('nice');
  });
});

describe('the look the app starts in', () => {
  const start = (saved) => {
    localStorage.clear();
    Object.entries(saved).forEach(([k, v]) => localStorage.setItem(k, v));
    Theme.init();
    return Theme.current();
  };

  it('is NICE dark, whatever the system says', () => {
    expect(start({})).toBe('nice-dark');
    expect(Theme.mode()).toBe('dark');
    localStorage.clear();
    expect(Theme.current()).toBe('nice-dark');
  });

  it('turns a light theme no one chose dark, once', () => {
    expect(start({ 'ns-theme': 'nice' })).toBe('nice-dark');
    // Light picked on the Themes page after that stays.
    Theme.set('nice');
    Theme.init();
    expect(Theme.current()).toBe('nice');
  });

  it('leaves every choice alone', () => {
    expect(start({ 'ns-theme': 'nice', 'ns-theme-auto': '0' })).toBe('nice');
    expect(start({ 'ns-theme': 'nice', 'ns-theme-auto': '1' })).toBe('nice');
    expect(start({ 'ns-theme': 'office' })).toBe('office');
    expect(start({ 'ns-theme': 'hal-9000' })).toBe('hal-9000');
  });

  it('colors the page before nice.js has run', () => {
    expect(html).toMatch(/<html[^>]* data-theme="nice-dark"/);
    const css = readFileSync(resolve(__dirname, '..', '..', '..', 'public', 'css', 'theme.css'), 'utf-8');
    const [, block] = css.match(/\n\[data-theme="nice-dark"\] \{([^}]*)\}/);
    const first = Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]));
    const { colors } = Theme.getTheme('nice-dark').data;
    expect(first).toEqual(colors);
    expect(html).toContain(`<meta name="theme-color" content="${colors['--bg']}" />`);
    const manifest = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'manifest.json'), 'utf-8'));
    expect([manifest.theme_color, manifest.background_color]).toEqual([colors['--bg'], colors['--bg']]);
  });
});

describe('the dark edges some themes have', () => {
  it('are behind the page, never over its words', () => {
    const css = readFileSync(resolve(__dirname, '..', '..', '..', 'public', 'css', 'theme.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '');
    const layers = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, , body]) => /inset:\s*0/.test(body) && /radial-gradient\([^;]*rgba\((?:\d|1\d),/.test(body));
    expect(layers.map(([, sel]) => sel.trim())).toEqual(['matrix', 'cyberpunk'].map(t => `[data-theme="${t}"] .app-main::before`));
    layers.forEach(([, , body]) => expect(body).toMatch(/z-index:\s*-1;/));
  });
});

describe('a device with no room left', () => {
  const full = (then) => {
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    try { then(); } finally { localStorage.setItem = real; }
  };

  it('has the theme on until the page is closed', () => {
    full(() => Theme.set('hal-9000'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('hal-9000');
    expect(Theme.current()).toBe('hal-9000');
    expect(localStorage.getItem('ns-theme')).toBe('nice');
    // Room again: the next one is kept.
    Theme.set('matrix');
    expect([Theme.current(), localStorage.getItem('ns-theme')]).toEqual(['matrix', 'matrix']);
  });

  it('starts all the same', () => {
    localStorage.clear();
    full(() => Theme.init());
    expect(Theme.current()).toBe('nice-dark');
  });

  it('starts from a link someone sent, too', () => {
    const fn = src.match(/\n  function _captureUTM\(\) \{\n[\s\S]*?\n  \}\n/)[0];
    const capture = new Function('Router', `${fn} return _captureUTM;`)({ query: () => ({}), hashQuery: () => ({ ref: 'a1b2c3d4' }) });
    localStorage.clear();
    expect(() => full(capture)).not.toThrow();
    capture(); // room again: who sent it is kept
    expect(JSON.parse(localStorage.getItem('nice-utm-first'))).toEqual({ ref: 'a1b2c3d4' });
  });
});

describe('its buttons in the account menu', () => {
  let went = [], menu;
  const on = () => [...menu.querySelectorAll('[aria-checked="true"]')].map(b => b.dataset.themeMode);
  beforeEach(() => {
    const row = html.match(/<div class="side-menu-row"[\s\S]*?<div class="side-modes"[\s\S]*?<\/div>\s*<\/div>/)[0];
    const fn = src.match(/\n  function _initMenuModes\(menu\) \{\n[\s\S]*?\n  \}\n/)[0];
    document.body.innerHTML = row;
    menu = document.body;
    went = [];
    new Function('Theme', 'Router', 'document', `${fn} return _initMenuModes;`)(Theme, { path: () => '/themes', refresh: () => went.push('refresh') }, document)(menu);
  });

  it('are three, named, with the one in use on, wherever it was changed', () => {
    const btns = [...menu.querySelectorAll('.side-modes button')];
    expect(btns.map(b => b.getAttribute('aria-label'))).toEqual(['Match system', 'Light', 'Dark']);
    expect(on()).toEqual(['light']);
    btns[2].click();
    expect(Theme.current()).toBe('nice-dark');
    expect(on()).toEqual(['dark']);
    Theme.setFollowSystem(true);
    expect(on()).toEqual(['system']);
    Theme.set('matrix');
    expect(on()).toEqual([]);
  });

  it('redraw the Themes page when the theme itself did not change', () => {
    menu.querySelector('[data-theme-mode="system"]').click();
    expect(Theme.current()).toBe('nice');
    expect(went).toEqual(['refresh']);
  });
});
