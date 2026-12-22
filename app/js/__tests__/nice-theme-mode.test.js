/**
 * Match system, light and dark as one choice (Theme.mode, Theme.setMode in
 * nice.js), and the three buttons for it beside Themes in the account menu.
 */

import { describe, it, expect, beforeEach } from 'vitest';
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
