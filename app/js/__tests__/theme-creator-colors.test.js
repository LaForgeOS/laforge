/**
 * Theme Editor colours. A theme can set one of the edited tokens to
 * something that is not #rrggbb (NICE's border is "transparent"). The
 * colour field and the settings code both need six hex digits, so they get
 * the field's default, while the theme's own value is what a saved preset
 * keeps.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/font.js');
loadModule('views/theme-creator.js');

const root = document.documentElement;
afterEach(() => { ['--border', '--accent', '--bg'].forEach(k => root.style.removeProperty(k)); document.body.innerHTML = ''; });

function draw() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  ThemeCreatorView.render(el);
  return el;
}

describe('Theme Editor colour fields', () => {
  it('gives a colour field a hex value when the theme says "transparent"', () => {
    root.style.setProperty('--border', 'transparent');
    const el = draw();
    const color = el.querySelector('.tc-color[data-var="--border"]');
    expect(color.getAttribute('value')).toMatch(/^#[0-9a-f]{6}$/i);
    // The hex box does not claim a colour the theme does not have.
    const hex = el.querySelector('.tc-hex[data-var="--border"]');
    expect(hex.value).toBe('');
    expect(hex.placeholder).toBe('none');
  });

  it('writes a settings code that can be read back', () => {
    root.style.setProperty('--border', 'transparent');
    const el = draw();
    const code = el.querySelector('#tc-active-code').textContent;
    const payload = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
    expect(payload.split('|')[0]).toMatch(/^[0-9a-f]{72}$/i);
  });

  it('spells a short #rgb out and keeps a full hex as it is', () => {
    root.style.setProperty('--accent', '#0af');
    root.style.setProperty('--bg', '#123456');
    const el = draw();
    expect(el.querySelector('.tc-color[data-var="--accent"]').getAttribute('value')).toBe('#00aaff');
    expect(el.querySelector('.tc-hex[data-var="--bg"]').value).toBe('#123456');
  });
});

describe('Theme Editor settings restored at start', () => {
  it('applies theme variables and nothing else', () => {
    localStorage.setItem(Utils.KEYS.guiSettings, JSON.stringify({ '--accent': '#ff0000', display: 'none', visibility: 'hidden', '--bg': { not: 'text' }, '--border': 'x'.repeat(201) }));
    ThemeCreatorView.restoreSaved();
    expect(root.style.getPropertyValue('--accent')).toBe('#ff0000');
    expect(root.style.display).toBe('');
    expect(root.style.visibility).toBe('');
    expect(root.style.getPropertyValue('--bg')).toBe('');
    expect(root.style.getPropertyValue('--border')).toBe('');
    localStorage.removeItem(Utils.KEYS.guiSettings);
  });
});
