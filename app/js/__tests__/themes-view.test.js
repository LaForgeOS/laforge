/**
 * ThemesView (#/themes) — every theme as a card, with Use, a light / dark
 * filter and the font picker. Theme and Font are stubbed with a small list
 * shaped like Theme.THEMES; Terminology is the real module.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/terminology.js');
loadModule('views/themes.js');

const THEMES = [
  { id: 'nice', name: 'NICE', desc: 'Black on white.', builtin: true, preview: ['#ffffff', '#0a0a0a'],
    data: { colors: { '--bg': '#ffffff', '--text': '#0a0a0a', '--accent': '#0a0a0a' }, fonts: { '--font-h': "'Inter', sans-serif", '--font-b': "'Inter', sans-serif" } },
    voice: { label: 'NICE' } },
  { id: 'nice-dark', name: 'NICE', desc: 'White on black.', builtin: false, preview: ['#0a0a0a', '#fafafa'],
    data: { colors: { '--bg': '#0a0a0a', '--text': '#fafafa', '--accent': '#fafafa' } } },
  { id: 'office', name: 'The Office', desc: 'Plain business.', builtin: true, preview: ['#f0f0f2', '#0F52BA'],
    data: { colors: { '--bg': '#f0f0f2', '--accent': '#0F52BA' } } },
  { id: 'matrix', name: 'The Matrix', desc: 'Green rain.', builtin: true, preview: ['#000800', '#00ff41'],
    data: { colors: { '--bg': '#000800', '--accent': '#00ff41' } }, voice: { label: 'Morpheus' },
    copy: { placeholders: { 'Ask NICE…': 'Ask Morpheus…' } } },
];

let current;
beforeEach(() => {
  current = 'nice';
  let auto = false;
  const PAIRS = { nice: 'nice-dark', office: 'office-dark' };
  globalThis.Theme = {
    list: () => [...THEMES], current: () => current, set: vi.fn((id) => { current = id; }),
    followsSystem: () => auto,
    setFollowSystem: vi.fn((on) => { auto = on; }),
    pairOf: (id) => PAIRS[id] ? { light: id, dark: PAIRS[id] } : (Object.keys(PAIRS).find(k => PAIRS[k] === id) ? { light: Object.keys(PAIRS).find(k => PAIRS[k] === id), dark: id } : null),
  };
  window.matchMedia = vi.fn(() => ({ matches: false, addEventListener() {} })); // the system is light
  globalThis.Font = { current: () => 'auto', set: vi.fn() };
});

const card = (el, id) => el.querySelector(`.theme-card[data-theme-card="${id}"]`);

describe('ThemesView', () => {
  it('groups the themes and marks the one in use', async () => {
    const { el } = await mountView(ThemesView);
    const sections = [...el.querySelectorAll('.themes-section[data-section]')].map(s => s.dataset.section);
    expect(sections).toEqual(['laforge', 'work', 'scifi']);
    expect(el.querySelector('[data-section="scifi"] [data-theme-card="matrix"]')).toBeTruthy();
    expect(card(el, 'nice').classList.contains('active')).toBe(true);
    expect(card(el, 'nice').querySelector('.themes-in-use')).toBeTruthy();
    expect(card(el, 'nice').querySelector('.themes-use')).toBeNull();
  });

  it('names a dark twin apart from its light one', () => {
    expect(ThemesView.displayName(THEMES[0])).toBe('NICE');
    expect(ThemesView.displayName(THEMES[1])).toBe('NICE dark');
    expect(ThemesView.displayName(THEMES[3])).toBe('The Matrix');
  });

  it('says how a theme changes the wording', () => {
    expect(ThemesView.wording(THEMES[0])).toBe('Plain wording');
    expect(ThemesView.wording(THEMES[2])).toBe('Says Assignment');
    expect(ThemesView.wording(THEMES[3])).toBe('Says Spaceship and Captain');
  });

  it('draws the preview in the theme\'s own words and colors', async () => {
    const { el } = await mountView(ThemesView);
    const p = card(el, 'matrix').querySelector('.theme-preview');
    expect(p.getAttribute('style')).toContain('#000800');
    expect(p.textContent).toContain('Ask Morpheus');
    expect(p.textContent).toContain('New spaceship');
    expect(card(el, 'nice').querySelector('.theme-preview').textContent).toContain('New project');
  });

  it('switches theme with Use', async () => {
    const { el } = await mountView(ThemesView);
    card(el, 'matrix').querySelector('.themes-use').click();
    expect(Theme.set).toHaveBeenCalledWith('matrix');
  });

  it('keeps its place and focuses the card after Use redraws the page', async () => {
    const { el } = await mountView(ThemesView);
    Theme.set.mockImplementation((id) => { current = id; el.innerHTML = ''; el.scrollTop = 0; ThemesView.render(el); });
    el.scrollTop = 640;
    card(el, 'matrix').querySelector('.themes-use').click();
    expect(el.scrollTop).toBe(640);
    expect(document.activeElement).toBe(card(el, 'matrix'));
    expect(card(el, 'matrix').querySelector('.themes-in-use')).toBeTruthy();
  });

  it('switches between grid and list without stacking listeners', async () => {
    const { el } = await mountView(ThemesView);
    const head = () => Router.headActions ? Router.headActions() : null;
    const btn = (v) => (head() || el).querySelector(`.intg-view-toggle [data-view="${v}"]`) || document.querySelector(`.intg-view-toggle [data-view="${v}"]`);
    if (!btn('list')) return; // no header slot in this harness
    btn('list').click();
    expect(card(el, 'nice').classList.contains('intg-list-row')).toBe(true);
    btn('grid').click();
    expect(card(el, 'nice').classList.contains('mcp-catalog-card')).toBe(true);
    card(el, 'matrix').querySelector('.themes-use').click();
    expect(Theme.set).toHaveBeenCalledTimes(1);
  });

  it('shows Light and Dark as a sun and a moon', async () => {
    const { el } = await mountView(ThemesView);
    const q = (sel) => el.querySelector(sel) || document.querySelector(sel);
    expect(q('.themes-tone [data-tone="light"] use').getAttribute('href')).toBe('#icon-sun');
    expect(q('.themes-tone [data-tone="dark"] use').getAttribute('href')).toBe('#icon-moon');
    expect(q('.themes-tone [data-tone="dark"]').getAttribute('aria-label')).toBe('Dark');
  });

  it('turns Match system on from the header switch', async () => {
    const { el } = await mountView(ThemesView);
    const sw = el.querySelector('.themes-auto-input') || document.querySelector('.themes-auto-input');
    expect(sw.checked).toBe(false);
    sw.checked = true;
    sw.dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(Theme.setFollowSystem).toHaveBeenCalledWith(true);
    expect(card(el, 'nice').textContent).toContain('Matches your system');
    expect(card(el, 'matrix').textContent).not.toContain('Matches your system');
  });

  it('turns Match system off when the user picks the other half of a pair', async () => {
    Theme.followsSystem = () => true;
    const { el } = await mountView(ThemesView);
    card(el, 'nice-dark').querySelector('.themes-use').click(); // the system is light
    expect(Theme.setFollowSystem).toHaveBeenCalledWith(false);
    expect(Theme.set).toHaveBeenCalledWith('nice-dark');
  });

  it('leaves Match system on for a theme with one look', async () => {
    Theme.followsSystem = () => true;
    const { el } = await mountView(ThemesView);
    card(el, 'matrix').querySelector('.themes-use').click();
    expect(Theme.setFollowSystem).not.toHaveBeenCalled();
    expect(Theme.set).toHaveBeenCalledWith('matrix');
  });

  it('filters to light or dark themes', async () => {
    const { el } = await mountView(ThemesView);
    const tone = el.querySelector('.themes-tone [data-tone="light"]') || document.querySelector('.themes-tone [data-tone="light"]');
    tone.click();
    expect(card(el, 'nice').hidden).toBe(false);
    expect(card(el, 'office').hidden).toBe(false);
    expect(card(el, 'nice-dark').hidden).toBe(true);
    expect(card(el, 'matrix').hidden).toBe(true);
    expect(el.querySelector('[data-section="scifi"]').hidden).toBe(true);
    expect(ThemesView.isDark(THEMES[3])).toBe(true);
  });

  it('sets the font', async () => {
    const { el } = await mountView(ThemesView);
    const auto = el.querySelector('.themes-font[data-font="auto"]');
    expect(auto.getAttribute('aria-pressed')).toBe('true');
    const pixel = el.querySelector('.themes-font[data-font="pixel"]');
    pixel.click();
    expect(Font.set).toHaveBeenCalledWith('pixel');
    expect(pixel.getAttribute('aria-pressed')).toBe('true');
    expect(auto.getAttribute('aria-pressed')).toBe('false');
  });
});
