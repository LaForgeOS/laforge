/**
 * Theme Editor: saved settings are kept as one entry for each theme.
 *
 * They were one entry for all themes, stamped with a theme. Save Settings
 * on a second theme threw away what was saved on the first, even with
 * nothing changed. The light and dark twin of a theme counted as two, so a
 * heading font saved by day went when Match system turned the app dark.
 * And a save from the build before only the changes were kept (all twelve
 * colours, see-through ones flattened to plain hex) was applied as it was.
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
const LOOKS = { matrix: MATRIX };
const PAIRS = { nice: 'nice-dark', office: 'office-dark' };

let current;
// Theme.set as the app's does it: the old theme's variables go, the new
// theme's own go on, and the page is told.
function setTheme(id) {
  current = id;
  ['--bg', '--bg2', '--surface', '--surface2', '--border', '--border-hi', '--accent', '--accent2', '--text', '--text-muted',
    '--glow', '--glow-hi', '--panel-bg', '--font-h', '--font-d', '--font-b', '--radius'].forEach(k => root.style.removeProperty(k));
  for (const [k, v] of Object.entries(LOOKS[id] || {})) root.style.setProperty(k, v);
  document.dispatchEvent(new window.CustomEvent('nice:theme-change', { detail: { theme: id } }));
}

beforeEach(() => {
  localStorage.removeItem(KEY());
  root.removeAttribute('style');
  globalThis.Theme = {
    current: () => current,
    set: setTheme,
    init: () => setTheme(current),
    pairOf: (id) => {
      if (PAIRS[id]) return { light: id, dark: PAIRS[id] };
      const light = Object.keys(PAIRS).find(k => PAIRS[k] === id);
      return light ? { light, dark: id } : null;
    },
  };
  setTheme('nice');
});
afterEach(() => { ThemeCreatorView.destroy(); root.removeAttribute('style'); document.body.innerHTML = ''; });

function draw() {
  document.body.innerHTML = '';
  const el = document.createElement('div');
  document.body.appendChild(el);
  ThemeCreatorView.render(el);
  return el;
}
const saved = () => JSON.parse(localStorage.getItem(KEY()) || 'null');
const get = (k) => root.style.getPropertyValue(k);
const pick = (el, key, hex) => {
  const input = el.querySelector(`.tc-color[data-var="${key}"]`);
  input.value = hex;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
};
const pickFont = (el, value) => {
  // The picker, with this one picked in it.
  Font.choose = ({ onPick }) => onPick(value);
  el.querySelector('#tc-font-h').click();
};
const slide = (el, id, value) => {
  const input = el.querySelector('#' + id);
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
};
// Open the editor on the theme in use, change something or not, press Save.
function saveOn(change) {
  const el = draw();
  if (change) change(el);
  el.querySelector('#tc-save').click();
  ThemeCreatorView.destroy();
}

describe('Theme Editor: each theme keeps its own saved settings', () => {
  it('keeps the first theme\'s save when Save is pressed on a second with nothing changed', () => {
    saveOn(el => pick(el, '--accent', '#ff00aa'));
    setTheme('matrix');
    saveOn();
    expect(get('--accent')).toBe(MATRIX['--accent']);
    setTheme('nice');
    expect(get('--accent')).toBe('#ff00aa');
  });

  it('keeps the first theme\'s save when a change is saved on a second', () => {
    saveOn(el => pick(el, '--accent', '#ff00aa'));
    setTheme('matrix');
    saveOn(el => pick(el, '--bg', '#101010'));
    expect(saved().themes.nice).toEqual({ '--accent': '#ff00aa' });
    expect(saved().themes.matrix).toEqual({ '--bg': '#101010' });
    setTheme('nice');
    expect(get('--accent')).toBe('#ff00aa');
    expect(get('--bg')).toBe('');
    setTheme('matrix');
    expect(get('--bg')).toBe('#101010');
    expect(get('--accent')).toBe(MATRIX['--accent']);
  });

  it('moves a save stamped with one theme into that theme\'s entry', () => {
    localStorage.setItem(KEY(), JSON.stringify({ theme: 'matrix', '--accent': '#ff00aa' }));
    ThemeCreatorView.restoreSaved();
    expect(get('--accent')).toBe('');
    expect(saved()).toEqual({ themes: { matrix: { '--accent': '#ff00aa' } } });
    setTheme('matrix');
    expect(get('--accent')).toBe('#ff00aa');
  });

  it('applies only theme variables from an entry', () => {
    localStorage.setItem(KEY(), JSON.stringify({ themes: { nice: { display: 'none', '--accent': '#ff00aa', '--bg': 7 }, matrix: 'x' } }));
    ThemeCreatorView.restoreSaved();
    expect(root.style.display).toBe('');
    expect(get('--accent')).toBe('#ff00aa');
    expect(get('--bg')).toBe('');
    setTheme('matrix');
    expect(get('--accent')).toBe(MATRIX['--accent']);
  });
});

describe('Theme Editor: Reset to Default is for the theme on screen', () => {
  it('forgets this theme\'s save and keeps another theme\'s', () => {
    saveOn(el => pick(el, '--accent', '#ff00aa'));
    setTheme('matrix');
    saveOn(el => pick(el, '--bg', '#101010'));
    draw().querySelector('#tc-reset').click();
    expect(get('--bg')).toBe(MATRIX['--bg']);
    expect(saved()).toEqual({ themes: { nice: { '--accent': '#ff00aa' } } });
    setTheme('nice');
    expect(get('--accent')).toBe('#ff00aa');
  });

  it('leaves nothing stored when it was the only save', () => {
    saveOn(el => pick(el, '--accent', '#ff00aa'));
    draw().querySelector('#tc-reset').click();
    expect(localStorage.getItem(KEY())).toBeNull();
    expect(get('--accent')).toBe('');
  });

  it('takes back the font and corners its twin lent, and keeps the twin\'s colours', () => {
    saveOn(el => { pick(el, '--accent', '#ff00aa'); pickFont(el, 'Oswald, sans-serif'); slide(el, 'tc-card-radius', '12'); });
    setTheme('nice-dark');
    expect(get('--font-h')).toBe('Oswald, sans-serif');
    draw().querySelector('#tc-reset').click();
    expect(get('--font-h')).toBe('');
    expect(get('--card-radius')).toBe('');
    expect(saved()).toEqual({ themes: { nice: { '--accent': '#ff00aa' } } });
  });
});

describe('Theme Editor: the light and dark twin of a theme', () => {
  it('keeps the font and corner sizes saved by day when the system goes dark', () => {
    saveOn(el => { pick(el, '--accent', '#ff00aa'); pickFont(el, 'Oswald, sans-serif'); slide(el, 'tc-card-radius', '12'); });
    setTheme('nice-dark');
    expect(get('--font-h')).toBe('Oswald, sans-serif');
    expect(get('--font-d')).toBe('Oswald, sans-serif');
    expect(get('--card-radius')).toBe('12px');
    // The colour was picked against white: it stays with the light twin.
    expect(get('--accent')).toBe('');
    setTheme('nice');
    expect(get('--accent')).toBe('#ff00aa');
    expect(get('--card-radius')).toBe('12px');
  });

  it('does not lose the day\'s save to a save made in the dark', () => {
    saveOn(el => { pick(el, '--accent', '#ff00aa'); slide(el, 'tc-card-radius', '12'); });
    setTheme('nice-dark');
    saveOn(el => pick(el, '--accent', '#00ffaa'));
    expect(saved().themes.nice).toEqual({ '--accent': '#ff00aa', '--card-radius': '12px' });
    expect(saved().themes['nice-dark']).toEqual({ '--accent': '#00ffaa' });
    setTheme('nice');
    expect(get('--accent')).toBe('#ff00aa');
    expect(get('--card-radius')).toBe('12px');
  });

  it('lets a twin have its own corner size', () => {
    saveOn(el => slide(el, 'tc-card-radius', '12'));
    setTheme('nice-dark');
    saveOn(el => slide(el, 'tc-card-radius', '4'));
    expect(get('--card-radius')).toBe('4px');
    setTheme('nice');
    expect(get('--card-radius')).toBe('12px');
  });

  it('does not lend them to a theme that is not its twin', () => {
    saveOn(el => { pickFont(el, 'Oswald, sans-serif'); slide(el, 'tc-card-radius', '12'); });
    setTheme('matrix');
    expect(get('--font-h')).toBe('');
    expect(get('--card-radius')).toBe('');
  });
});

describe('Theme Editor: a save from before only the changes were kept', () => {
  // All twelve colours as the colour fields showed them, and no theme.
  const legacy = (over) => localStorage.setItem(KEY(), JSON.stringify(over));

  it('drops the colours that are only the theme\'s own, flattened, and keeps the picked ones', () => {
    legacy({ '--bg': '#000800', '--surface': '#00ff41', '--border': '#00ff41', '--text-muted': '#00ff41', '--glow': '#000000', '--accent': '#ff00aa' });
    setTheme('matrix');
    expect(get('--surface')).toBe(MATRIX['--surface']);
    expect(get('--border')).toBe(MATRIX['--border']);
    expect(get('--text-muted')).toBe(MATRIX['--text-muted']);
    expect(get('--glow')).toBe('none');
    expect(get('--accent')).toBe('#ff00aa');
    expect(saved()).toEqual({ themes: { matrix: { '--bg': '#000800', '--accent': '#ff00aa' } } });
  });

  it('keeps a flat colour that is not the theme\'s own', () => {
    legacy({ '--surface': '#123456', '--glow': '#ff0000' });
    setTheme('matrix');
    expect(get('--surface')).toBe('#123456');
    expect(get('--glow')).toBe('#ff0000');
  });

  it('does not store the flattened colours again at the next Save', () => {
    legacy({ '--surface': '#00ff41', '--accent': '#00ff41' });
    setTheme('matrix');
    saveOn(el => pick(el, '--bg', '#101010'));
    expect(saved().themes.matrix).toEqual({ '--accent': '#00ff41', '--bg': '#101010' });
  });

  it('gives the same answer when asked twice at one start', () => {
    legacy({ '--surface': '#00ff41', '--accent': '#ff00aa' });
    setTheme('matrix');
    ThemeCreatorView.restoreSaved();
    expect(get('--surface')).toBe(MATRIX['--surface']);
    expect(get('--accent')).toBe('#ff00aa');
  });
});

describe('Theme Editor: storage is full', () => {
  it('still applies an old save when moving it cannot be written', () => {
    localStorage.setItem(KEY(), JSON.stringify({ '--accent': '#ff00aa', '--surface': '#00ff41', '--card-radius': '12px' }));
    const real = localStorage.setItem;
    localStorage.setItem = () => { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; };
    try {
      setTheme('matrix');
      // Asked again, as at a start: the save is still in its old form.
      ThemeCreatorView.restoreSaved();
    } finally { localStorage.setItem = real; }
    expect(get('--accent')).toBe('#ff00aa');
    expect(get('--card-radius')).toBe('12px');
    expect(get('--surface')).toBe(MATRIX['--surface']);
  });
});
