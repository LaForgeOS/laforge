/**
 * ThemesView (#/themes) — every theme as a card, with Use, a search,
 * three views and the way to the Theme Editor. Theme is stubbed with a small list
 * shaped like Theme.THEMES.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/theme-code.js');
loadModule('lib/custom-themes.js');
loadModule('lib/theme-library.js');
loadModule('views/themes.js');

const THEMES = [
  { id: 'nice', no: 1, name: 'La Forge', desc: 'Black on white.', builtin: true, preview: ['#ffffff', '#0a0a0a'],
    data: { colors: { '--bg': '#ffffff', '--text': '#0a0a0a', '--accent': '#0a0a0a' }, fonts: { '--font-h': "'Inter', sans-serif", '--font-b': "'Inter', sans-serif" } },
    voice: { label: 'NICE' } },
  { id: 'nice-dark', no: 2, name: 'La Forge', desc: 'White on black.', builtin: false, preview: ['#0a0a0a', '#fafafa'],
    data: { colors: { '--bg': '#0a0a0a', '--text': '#fafafa', '--accent': '#fafafa' } } },
  { id: 'office', no: 3, name: 'The Office', desc: 'Plain business.', builtin: true, preview: ['#f0f0f2', '#0F52BA'],
    data: { colors: { '--bg': '#f0f0f2', '--accent': '#0F52BA' } } },
  { id: 'matrix', no: 7, name: 'The Matrix', desc: 'Green rain.', builtin: true, preview: ['#000800', '#00ff41'],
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

  it("shows a theme's own number, whatever its place or how many there are", async () => {
    const { el } = await mountView(ThemesView);
    expect([...el.querySelectorAll('.tcg-no')].map(n => n.textContent)).toEqual(['#001', '#002', '#003', '#007']);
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

  it('marks a theme the user made Custom, and gives only that one Edit', async () => {
    const harbor = { id: 'my-harbor', custom: true, base: 'nice-dark', look: 'nice-dark', reactorFrom: 'matrix', name: 'Harbor', desc: 'Mine.', preview: [], data: { colors: { '--bg': '#0c1a1d', '--text': '#eaf3ef', '--accent': '#f2a65a' } } };
    THEMES.push(harbor);
    const use = vi.spyOn(CustomThemes, 'use').mockImplementation(() => {});
    try {
      const { el } = await mountView(ThemesView);
      const c = card(el, 'my-harbor');
      expect(c.querySelector('.tcg-no').textContent).toBe('Custom');
      expect([...el.querySelectorAll('.themes-change')].map(a => a.getAttribute('href'))).toEqual(['#/theme-editor/my-harbor']);
      // Its art is drawn in the styles and colors of the theme its reactor is from.
      expect(c.querySelector('.tcg-art').dataset.theme).toBe('matrix');
      expect(c.querySelector('.tcg-art').getAttribute('style')).toContain('--bg:#000800');
      const go = vi.spyOn(Router, 'navigate').mockImplementation(() => {});
      c.querySelector('.themes-change').click();
      expect(go).not.toHaveBeenCalled();
      c.querySelector('.themes-use').click();
      expect(CustomThemes.use).toHaveBeenCalledWith('my-harbor');
      expect(Theme.set).not.toHaveBeenCalled();
      go.mockRestore();
    } finally { THEMES.pop(); use.mockRestore(); }
  });

  describe('with the page header', () => {
    let head;
    beforeEach(() => {
      head = document.createElement('div');
      document.body.append(head);
      Router.headActions = () => head;
      Element.prototype.scrollTo = vi.fn();
    });
    afterEach(() => { delete Router.headActions; head.remove(); });
    const view = (v) => head.querySelector(`[data-view="${v}"]`);
    const type = (text) => { const box = head.querySelector('#themes-search'); box.value = text; box.dispatchEvent(new Event('input', { bubbles: true })); };
    const shown = (el) => [...el.querySelectorAll('.theme-card:not([hidden])')].map(c => c.dataset.themeCard);

    it('switches between card, grid and list without stacking listeners', async () => {
      const { el } = await mountView(ThemesView);
      view('list').click();
      expect(card(el, 'nice').classList.contains('intg-list-row')).toBe(true);
      view('card').click();
      expect(el.querySelectorAll('.tcg-deck > .tcg')).toHaveLength(THEMES.length);
      expect(el.querySelectorAll('.tcg-turn')).toHaveLength(2);
      expect(view('card').getAttribute('aria-pressed')).toBe('true');
      expect(document.activeElement).toBe(view('card'));
      view('grid').click();
      expect(el.querySelector('.tcg-deck, .tcg-turn')).toBeNull();
      expect(card(el, 'nice').classList.contains('tcg')).toBe(true);
      card(el, 'matrix').querySelector('.themes-use').click();
      expect(Theme.set).toHaveBeenCalledTimes(1);
    });

    it('finds a theme by its name, number, words, voice and tone, in every view', async () => {
      const { el } = await mountView(ThemesView);
      for (const v of ['card', 'list', 'grid']) {
        view(v).click();
        type('mat'); expect(shown(el), v).toEqual(['matrix']);
        type('#007'); expect(shown(el), v).toEqual(['matrix']);
        type('morpheus'); expect(shown(el), v).toEqual(['matrix']);
        type('La Forge dark'); expect(shown(el), v).toEqual(['nice-dark']);
        type('light'); expect(shown(el), v).toEqual(['nice', 'office']);
        type(' '); expect(shown(el), v).toHaveLength(THEMES.length);
      }
    });

    it('ends with the Theme Editor', async () => {
      const { el } = await mountView(ThemesView);
      expect(head.lastElementChild.textContent).toBe('Theme Editor');
      expect(head.lastElementChild.getAttribute('href')).toBe('#/theme-editor');
      expect(el.querySelector('[href="#/theme-editor"]')).toBeNull();
      for (const page of [el, head]) expect(page.textContent).not.toMatch(/Theme's own/);
    });

    it('says so when nothing matches, and keeps the search across views', async () => {
      const { el } = await mountView(ThemesView);
      expect(el.querySelector('.themes-none').hidden).toBe(true);
      type('zzz');
      expect(shown(el)).toEqual([]);
      expect(el.querySelector('.themes-none').textContent).toBe('No theme matches \u201czzz\u201d.');
      type('office');
      view('list').click();
      expect(head.querySelector('#themes-search').value).toBe('office');
      expect(shown(el)).toEqual(['office']);
      view('grid').click();
      // A new visit starts with every theme.
      ThemesView.render(el);
      expect(shown(el)).toHaveLength(THEMES.length);
    });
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
});
