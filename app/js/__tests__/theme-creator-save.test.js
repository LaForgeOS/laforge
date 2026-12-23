/**
 * Theme Editor: what Save Settings keeps, which theme it belongs to, and
 * what happens to edits that were never saved.
 *
 * A theme sets most surfaces and borders as rgba() with a low alpha. Save
 * used to store all twelve colours as plain hex, edited or not, so the
 * next launch painted them solid. It also stored no theme, so the colours
 * saved on one theme were painted over whichever theme was picked later.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/font.js');
loadModule('views/theme-creator.js');

const root = document.documentElement;
const KEY = () => Utils.KEYS.guiSettings;
const MATRIX = {
  '--bg': '#000800', '--surface': 'rgba(0, 255, 65, 0.04)', '--border': 'rgba(0, 255, 65, 0.2)',
  '--accent': '#00ff41', '--text': '#00ff41', '--text-muted': 'rgba(0, 255, 65, 0.54)', '--glow': 'none',
};

let current;
beforeEach(() => {
  current = 'matrix';
  globalThis.Theme = { current: () => current, init: () => {}, set: () => {} };
  root.removeAttribute('style');
  for (const [k, v] of Object.entries(MATRIX)) root.style.setProperty(k, v);
});
afterEach(() => { ThemeCreatorView.destroy(); root.removeAttribute('style'); document.body.innerHTML = ''; });

function draw() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  ThemeCreatorView.render(el);
  return el;
}
// What is stored for the theme in use: the settings are kept as an entry
// for each theme, { themes: { matrix: { '--accent': ... } } }.
const stored = () => JSON.parse(localStorage.getItem(KEY()) || 'null');
const saved = () => stored()?.themes?.[current] || null;
const pick = (el, key, hex) => {
  const input = el.querySelector(`.tc-color[data-var="${key}"]`);
  input.value = hex;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
};
// The next launch: the theme is applied, then the saved settings.
const relaunch = (theme) => {
  root.removeAttribute('style');
  for (const [k, v] of Object.entries(theme)) root.style.setProperty(k, v);
  ThemeCreatorView.restoreSaved();
};

describe('Theme Editor: Save Settings', () => {
  it('saves nothing of a theme the user did not change', () => {
    const el = draw();
    el.querySelector('#tc-save').click();
    const s = saved() || {};
    for (const k of Object.keys(MATRIX)) expect(s[k]).toBeUndefined();
    relaunch(MATRIX);
    expect(root.style.getPropertyValue('--surface')).toBe(MATRIX['--surface']);
    expect(root.style.getPropertyValue('--text-muted')).toBe(MATRIX['--text-muted']);
    expect(root.style.getPropertyValue('--glow')).toBe('none');
  });

  it('saves the colour that was changed and leaves the see-through ones alone', () => {
    const el = draw();
    pick(el, '--accent', '#ff00aa');
    el.querySelector('#tc-save').click();
    expect(saved()['--accent']).toBe('#ff00aa');
    expect(saved()['--surface']).toBeUndefined();
    relaunch(MATRIX);
    expect(root.style.getPropertyValue('--accent')).toBe('#ff00aa');
    expect(root.style.getPropertyValue('--border')).toBe(MATRIX['--border']);
  });

  it('adds a second save to the first', () => {
    const el = draw();
    pick(el, '--accent', '#ff00aa');
    el.querySelector('#tc-save').click();
    pick(el, '--bg', '#101010');
    el.querySelector('#tc-save').click();
    expect(saved()['--accent']).toBe('#ff00aa');
    expect(saved()['--bg']).toBe('#101010');
  });

  it('builds a glow from a hex accent when the theme gives the accent as rgb()', () => {
    root.style.setProperty('--accent', 'rgb(0, 255, 65)');
    const el = draw();
    const glow = el.querySelector('#tc-glow-size');
    glow.value = '10';
    glow.dispatchEvent(new window.Event('input', { bubbles: true }));
    expect(root.style.getPropertyValue('--glow')).toBe('0 0 10px #00ff4140');
  });
});

describe('Theme Editor: saved settings belong to one theme', () => {
  it('does not paint one theme\'s saved colours over another', () => {
    current = 'nice';
    const el = draw();
    pick(el, '--bg', '#ffeeee');
    el.querySelector('#tc-save').click();
    ThemeCreatorView.destroy();
    // Matrix is picked on Themes, and the app is opened again.
    current = 'matrix';
    relaunch(MATRIX);
    expect(root.style.getPropertyValue('--bg')).toBe(MATRIX['--bg']);
    // Back on the theme they were saved for, they return.
    current = 'nice';
    relaunch({});
    expect(root.style.getPropertyValue('--bg')).toBe('#ffeeee');
  });

  it('does not add a save made on one theme to another theme\'s', () => {
    localStorage.setItem(KEY(), JSON.stringify({ theme: 'nice', '--bg': '#ffeeee' }));
    const el = draw();
    pick(el, '--accent', '#ff00aa');
    el.querySelector('#tc-save').click();
    expect(saved()).toEqual({ '--accent': '#ff00aa' });
    expect(stored().themes.nice).toEqual({ '--bg': '#ffeeee' });
  });

  it('gives settings saved before themes were recorded to the theme in use', () => {
    localStorage.setItem(KEY(), JSON.stringify({ '--accent': '#ff00aa' }));
    relaunch(MATRIX);
    expect(root.style.getPropertyValue('--accent')).toBe('#ff00aa');
    expect(stored()).toEqual({ themes: { matrix: { '--accent': '#ff00aa' } } });
    current = 'nice';
    relaunch({});
    expect(root.style.getPropertyValue('--accent')).toBe('');
  });

  it('takes the corner sizes off when another theme is picked, and puts them back with theirs', () => {
    localStorage.setItem(KEY(), JSON.stringify({ theme: 'matrix', '--card-radius': '12px', '--btn-radius': '8px', '--prompt-radius': '20px' }));
    relaunch(MATRIX);
    expect(root.style.getPropertyValue('--card-radius')).toBe('12px');
    current = 'nice';
    document.dispatchEvent(new window.CustomEvent('nice:theme-change', { detail: { theme: 'nice' } }));
    for (const k of ['--card-radius', '--btn-radius', '--prompt-radius']) expect(root.style.getPropertyValue(k)).toBe('');
    current = 'matrix';
    document.dispatchEvent(new window.CustomEvent('nice:theme-change', { detail: { theme: 'matrix' } }));
    expect(root.style.getPropertyValue('--card-radius')).toBe('12px');
  });
});

describe('Theme Editor: edits that were not saved', () => {
  it('puts the look back when the editor is left', () => {
    const el = draw();
    pick(el, '--accent', '#ff00aa');
    pick(el, '--panel-bg', '#222222'); // the theme set no panel colour inline
    expect(root.style.getPropertyValue('--accent')).toBe('#ff00aa');
    ThemeCreatorView.destroy();
    expect(root.style.getPropertyValue('--accent')).toBe(MATRIX['--accent']);
    expect(root.style.getPropertyValue('--panel-bg')).toBe('');
  });

  it('keeps what was saved when the editor is left', () => {
    const el = draw();
    pick(el, '--accent', '#ff00aa');
    el.querySelector('#tc-save').click();
    ThemeCreatorView.destroy();
    expect(root.style.getPropertyValue('--accent')).toBe('#ff00aa');
  });

  it('forgets them on Reset to Default', () => {
    const el = draw();
    pick(el, '--accent', '#ff00aa');
    el.querySelector('#tc-reset').click();
    el.querySelector('#tc-save')?.click();
    expect((saved() || {})['--accent']).toBeUndefined();
  });
});

describe('Theme Editor: fonts in a settings code', () => {
  const code = () => { document.querySelector('#tc-code-gen').click(); return document.querySelector('#tc-code').value; };
  const apply = (value) => { document.querySelector('#tc-code').value = value; document.querySelector('#tc-code-apply').click(); };
  const setHeading = (value) => { Font.choose = ({ onPick }) => onPick(value); document.querySelector('#tc-font-h').click(); };

  it('carries any font, and still reads the codes that give a font by number', () => {
    navigator.clipboard ||= { writeText: () => Promise.resolve() };
    draw();
    setHeading("'Lobster', sans-serif");
    const byName = code();
    setHeading("'Oswald', sans-serif");
    const byNumber = code();
    expect(byNumber.length).toBeLessThan(byName.length);
    apply(byName);
    expect(root.style.getPropertyValue('--font-h')).toBe("'Lobster', sans-serif");
    apply(byNumber);
    expect(root.style.getPropertyValue('--font-h')).toBe("'Oswald', sans-serif");
    // Number 8, as in the codes from before: Roboto.
    const old = atob(byNumber.replace(/-/g, '+').replace(/_/g, '/')).split('|');
    old[1] = '8';
    apply(btoa(old.join('|')).replace(/=+$/, ''));
    expect(root.style.getPropertyValue('--font-h')).toBe("'Roboto', sans-serif");
  });
});

describe('Theme Editor: the font for every theme', () => {
  beforeEach(() => { Theme.THEMES = [{ id: 'matrix', data: { fonts: { '--font-h': "'Fira Code', monospace", '--font-b': "'Fira Code', monospace" } } }]; });
  const pick = (which, value) => { Font.choose = ({ onPick }) => onPick(value); document.querySelector(`#tc-font-${which}`).click(); };
  const says = (which) => document.querySelector(`#tc-font-${which}`).textContent;
  const heading = () => root.style.getPropertyValue('--font-h');

  it('is kept as it is picked, shows in the two fonts under it, and stays after leaving', () => {
    Font.set('auto');
    draw();
    expect(says('all')).toBe("Theme's own");
    pick('all', "'Lora', serif");
    expect(Font.current()).toBe("'Lora', serif");
    expect([says('all'), says('h'), says('b')]).toEqual(['Lora', 'Lora', 'Lora']);
    ThemeCreatorView.destroy();
    expect(heading()).toBe("'Lora', serif");
    draw();
    pick('all', 'auto');
    expect(Font.current()).toBe('auto');
    expect(says('all')).toBe("Theme's own");
    expect(heading()).not.toContain('Lora');
  });

  it('takes over a heading font only tried here, and leaves one saved for this theme', () => {
    Font.set('auto');
    draw();
    pick('h', "'Oswald', sans-serif");
    pick('all', "'Lora', serif");
    expect(says('h')).toBe('Lora');
    pick('h', "'Oswald', sans-serif");
    document.querySelector('#tc-save').click();
    pick('all', "'Lobster', sans-serif");
    expect([says('all'), says('h'), says('b')]).toEqual(['Lobster', 'Oswald', 'Lobster']);
    ThemeCreatorView.destroy();
    expect(heading()).toBe("'Oswald', sans-serif");
    Font.set('auto');
  });
});
