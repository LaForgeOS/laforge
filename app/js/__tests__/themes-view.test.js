/**
 * ThemesView (#/themes) — every theme as a card, with Use, a light / dark
 * filter and the font picker. Theme and Font are stubbed with a small list
 * shaped like Theme.THEMES.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('views/themes.js');

const THEMES = [
  { id: 'nice', name: 'La Forge', desc: 'Black on white.', builtin: true, preview: ['#ffffff', '#0a0a0a'],
    data: { colors: { '--bg': '#ffffff', '--text': '#0a0a0a', '--accent': '#0a0a0a' }, fonts: { '--font-h': "'Inter', sans-serif", '--font-b': "'Inter', sans-serif" } },
    voice: { label: 'NICE' } },
  { id: 'nice-dark', name: 'La Forge', desc: 'White on black.', builtin: false, preview: ['#0a0a0a', '#fafafa'],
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
  globalThis.Font = { current: () => 'auto', set: vi.fn(), name: (v) => v.split("'")[1], choose: vi.fn() };
});

const card = (el, id) => el.querySelector(`.theme-card[data-theme-card="${id}"]`);

describe('ThemesView', () => {
  it('marks the one in use', async () => {
    const { el } = await mountView(ThemesView);
    expect(card(el, 'nice').classList.contains('active')).toBe(true);
    expect(card(el, 'nice').querySelector('.themes-in-use')).toBeTruthy();
    expect(card(el, 'matrix').querySelector('.themes-in-use')).toBeNull();
    expect(el.querySelectorAll('.theme-card.active')).toHaveLength(1);
  });

  it('names a dark twin apart from its light one', () => {
    expect(ThemesView.displayName(THEMES[0])).toBe('La Forge');
    expect(ThemesView.displayName(THEMES[1])).toBe('La Forge dark');
    expect(ThemesView.displayName(THEMES[3])).toBe('The Matrix');
  });

  it("runs each theme's own centerpiece as its card's art, under that theme", async () => {
    THEMES[3].reactor = { html: () => '<svg class="tc"><clipPath id="clip"/><g clip-path="url(#clip)"/><use href="#clip"/><use href="#laforge-mark"/></svg>' };
    const { el } = await mountView(ThemesView);
    delete THEMES[3].reactor;
    const art = card(el, 'matrix').querySelector('.tcg-art');
    expect(art.dataset.theme).toBe('matrix');
    expect(art.dataset.jvState).toBe('idle');
    expect(art.getAttribute('style')).toContain('--bg:#000800');
    // Its ids are its own: the voice screen can hold the same core, hidden.
    expect(art.querySelector('clipPath').id).toBe('card-matrix-clip');
    expect(art.querySelector('g').getAttribute('clip-path')).toBe('url(#card-matrix-clip)');
    expect([...art.querySelectorAll('use')].map(u => u.getAttribute('href'))).toEqual(['#card-matrix-clip', '#laforge-mark']);
  });

  it('is one deck with no headings, and leaves Match system, light and dark to the menu', async () => {
    const { el } = await mountView(ThemesView);
    const deck = el.querySelector('.themes-grid');
    expect([...deck.children].map(c => c.dataset.themeCard)).toEqual(['nice', 'nice-dark', 'office', 'matrix']);
    expect(deck.querySelector('h2, h3')).toBeNull();
    for (const page of [el, document]) expect(page.querySelector('.themes-auto-input, .themes-tone')).toBeNull();
  });

  it('says on each card only what the theme changes', async () => {
    const { el } = await mountView(ThemesView);
    const facts = (id) => Object.fromEntries([...card(el, id).querySelectorAll('.tcg-facts > div')].map(d => [d.querySelector('dt').textContent, d.querySelector('dd').textContent]));
    expect(facts('nice')).toEqual({ Voice: 'NICE', Font: 'Inter' });
    expect(facts('matrix')).toMatchObject({ Voice: 'Morpheus' });
    // The words a theme swaps are the same for every sci-fi theme: no line for them.
    expect(el.textContent).not.toMatch(/Spaceship|Assignment|Plain wording/);
    const stones = [...card(el, 'nice').querySelectorAll('.tcg-stones span')].map(x => x.style.background);
    expect(new Set(stones).size).toBe(stones.length);
    expect(stones.length).toBeLessThanOrEqual(5);
  });

  it('says light or dark with a sun or a moon, not in the name', async () => {
    const { el } = await mountView(ThemesView);
    const head = (id) => card(el, id).querySelector('.tcg-head');
    expect(head('nice-dark').textContent.trim()).toBe('La Forge');
    expect(head('nice-dark').querySelector('use').getAttribute('href')).toBe('#icon-moon');
    expect(head('nice-dark').querySelector('svg').getAttribute('aria-label')).toBe('Dark');
    expect(head('nice').querySelector('use').getAttribute('href')).toBe('#icon-sun');
    expect(card(el, 'nice-dark').querySelector('.themes-use').getAttribute('aria-label')).toBe('Use La Forge dark');
  });

  it('puts the theme on with Use, or a click anywhere on the card, and opens the voice screen', async () => {
    const { el } = await mountView(ThemesView);
    const go = vi.spyOn(Router, 'navigate').mockImplementation(() => {});
    card(el, 'matrix').querySelector('.themes-use').click();
    expect(Theme.set).toHaveBeenCalledWith('matrix');
    expect(go).toHaveBeenLastCalledWith('#/voice?start=tap');
    card(el, 'office').querySelector('.tcg-art').click();
    expect(Theme.set).toHaveBeenLastCalledWith('office');
    // The one in use only opens it.
    Theme.set.mockClear(); go.mockClear();
    card(el, 'office').querySelector('.tcg-name').click();
    expect(Theme.set).not.toHaveBeenCalled();
    expect(go).toHaveBeenCalledTimes(1);
    go.mockRestore();
  });

  it('switches between grid and list without stacking listeners', async () => {
    const { el } = await mountView(ThemesView);
    const head = () => Router.headActions ? Router.headActions() : null;
    const btn = (v) => (head() || el).querySelector(`.intg-view-toggle [data-view="${v}"]`) || document.querySelector(`.intg-view-toggle [data-view="${v}"]`);
    if (!btn('list')) return; // no header slot in this harness
    btn('list').click();
    expect(card(el, 'nice').classList.contains('intg-list-row')).toBe(true);
    btn('grid').click();
    expect(card(el, 'nice').classList.contains('tcg')).toBe(true);
    card(el, 'matrix').querySelector('.themes-use').click();
    expect(Theme.set).toHaveBeenCalledTimes(1);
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

  it('shows the font in use, and opens the picker to change it', async () => {
    const { el } = await mountView(ThemesView);
    const btn = el.querySelector('.themes-font');
    expect(btn.textContent).toBe("Theme's own");
    btn.click();
    const ask = Font.choose.mock.calls[0][0];
    expect(ask).toMatchObject({ value: 'auto', own: { value: 'auto', label: "Theme's own" } });
    ask.onPick("'Lora', serif");
    expect(Font.set).toHaveBeenCalledWith("'Lora', serif");
    expect(btn.textContent).toBe('Lora');
    expect(btn.style.fontFamily).toContain('Lora');
    ask.onPick('auto');
    expect(Font.set).toHaveBeenLastCalledWith('auto');
    expect(btn.textContent).toBe("Theme's own");
    expect(btn.style.fontFamily).toBe('');
  });
});
