/**
 * CustomThemes with the app's own Theme and Font: the themes people make.
 * Ours stay as they are; a made one is a copy of La Forge with only what
 * was changed kept, and is worn, spoken for and forgotten like any other.
 */

import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
loadModule('lib/font.js');
loadModule('lib/theme-code.js');
loadModule('lib/custom-themes.js');
loadModule('lib/terminology.js');
loadModule('nice.js');

const root = document.documentElement;
const v = (k) => root.style.getPropertyValue(k);
const MINE = () => Utils.KEYS.myThemes;
const kept = () => JSON.parse(localStorage.getItem(MINE()) || '[]');
const harbor = (over = {}) => ({ id: 'my-harbor', name: 'Harbor', base: 'nice-dark', colors: { bg: '#0c1a1d', accent: '#f2a65a' }, fonts: {}, ...over });

const OURS = JSON.stringify(Theme.THEMES);
beforeEach(() => {
  ['myThemes', 'themeTrial', 'guiSettings', 'font'].forEach(k => localStorage.removeItem(Utils.KEYS[k]));
  root.removeAttribute('style');
  Theme.set('nice-dark');
});
afterEach(() => { document.querySelectorAll('.theme-keep').forEach(e => e.remove()); vi.useRealTimers(); });

describe('a theme someone made', () => {
  it('joins the list after ours, with no number, and changes none of ours', () => {
    expect(CustomThemes.save(harbor())).toBe('');
    expect(Theme.list()).toHaveLength(Theme.THEMES.length + 1);
    const t = Theme.getTheme('my-harbor');
    expect(t).toMatchObject({ custom: true, name: 'Harbor', desc: 'Made from La Forge dark.', look: 'nice-dark' });
    expect(t.no).toBeUndefined();
    expect(Theme.pairOf('my-harbor')).toBeNull();
    expect(JSON.stringify(Theme.THEMES)).toBe(OURS);
  });

  it('is worn over the styles of La Forge, and leaves nothing behind', () => {
    CustomThemes.save(harbor({ radius: 18 }));
    Theme.set('my-harbor');
    expect([Theme.current(), root.getAttribute('data-theme')]).toEqual(['my-harbor', 'nice-dark']);
    expect([v('--bg'), v('--app-surface'), v('--accent'), v('--radius')]).toEqual(['#0c1a1d', '#0c1a1d', '#f2a65a', '18px']);
    // What wasn't picked is La Forge's.
    expect(v('--text')).toBe('#fafafa');
    Theme.set('nice');
    expect(root.getAttribute('data-theme')).toBe('nice');
    expect([v('--app-surface'), v('--prose'), v('--nice-ring')]).toEqual(['', '', '']);
  });

  it('wears the light styles or the dark ones by its background', () => {
    expect(CustomThemes.build(harbor({ base: 'nice-dark', colors: { bg: '#f4efe6' } })).look).toBe('nice');
    expect(CustomThemes.build(harbor({ base: 'nice', colors: { bg: '#101418' } })).look).toBe('nice-dark');
    expect(CustomThemes.build(harbor({ base: 'nice', colors: {} })).look).toBe('nice');
  });

  it('colors the menu when it is picked, and gives it back', () => {
    CustomThemes.save(harbor({ colors: { menu: '#17302f' } }));
    Theme.set('my-harbor');
    expect([v('--menu-bg'), root.hasAttribute('data-menu')]).toEqual(['#17302f', true]);
    Theme.set('nice-dark');
    expect([v('--menu-bg'), root.hasAttribute('data-menu')]).toEqual(['', false]);
  });

  it('keeps its own fonts over the font for every theme, and gives that back after', () => {
    CustomThemes.save(harbor({ fonts: { h: "'Lora', serif" } }));
    Font.set("'Inter', sans-serif");
    Theme.set('my-harbor');
    expect([v('--font-h'), v('--font-b')]).toEqual(["'Lora', serif", "'Inter', sans-serif"]);
    Theme.set('nice');
    expect(v('--font-h')).toBe("'Inter', sans-serif");
    Font.set('auto');
    Theme.set('my-harbor');
    Theme.set('nice');
    expect(root.hasAttribute('data-font')).toBe(false);
  });

  it("can have another theme's reactor, and The Office's goes by the background", () => {
    expect(CustomThemes.build(harbor()).reactorFrom).toBe('');
    const t = CustomThemes.build(harbor({ reactor: 'lcars' }));
    expect(t.reactorFrom).toBe('lcars');
    expect(t.reactor.html()).toBe(Theme.getTheme('lcars').reactor.html());
    expect(CustomThemes.build(harbor({ reactor: 'office' })).reactorFrom).toBe('office-dark');
    expect(CustomThemes.build(harbor({ reactor: 'office', base: 'nice', colors: {} })).reactorFrom).toBe('office');
  });

  it('gives way to the theme it was made from when it is deleted while on', () => {
    CustomThemes.save(harbor());
    Theme.set('my-harbor');
    expect(CustomThemes.remove('my-harbor')).toBe(true);
    expect([Theme.current(), kept()]).toEqual(['nice-dark', []]);
  });

  it('is La Forge dark at the next start when it is no longer there', () => {
    localStorage.setItem(Utils.KEYS.theme, 'my-gone');
    Theme.init();
    expect(Theme.current()).toBe('nice-dark');
  });
});

describe('what may be in one', () => {
  it('lets through only colors, fonts, sizes and names from our lists', () => {
    const t = CustomThemes.clean({
      id: 'my-abc', name: '  A\nname ' + 'x'.repeat(60), base: 'nice', desc: 'ok', script: 'alert(1)',
      colors: { bg: 'url(https://evil.example/x)', text: '#ABC', accent: 'red', nope: '#ffffff' },
      fonts: { h: "'Lora', serif; background:url(x)", b: 'Lora, serif' },
      radius: 900, reactor: '<svg onload=x>', voice: '<b>', extra: { '--glow': 'url(//evil.example)', '--bg2': '#101010', '--evil': '#fff', '--accent2': 'var(--x)' },
    });
    expect(t).toEqual({ id: 'my-abc', name: ('A name ' + 'x'.repeat(60)).slice(0, 40), base: 'nice', desc: 'ok', colors: { text: '#aabbcc' }, fonts: { b: "'Lora', serif" }, radius: 24, extra: { '--bg2': '#101010' } });
  });

  it("has no font that draws something other than letters", () => {
    expect(CustomThemes.clean(harbor({ fonts: { h: "'Webdings', sans-serif", b: "'Libre Barcode 39 Text', serif" } })).fonts).toEqual({});
    expect(CustomThemes.clean(harbor({ fonts: { h: "'Flow Block', cursive", b: "'Georgia', serif" } })).fonts).toEqual({ b: "'Georgia', serif" });
  });

  it("keeps the old editor's colors only as far as they can be told to be readable", () => {
    const t = CustomThemes.clean(harbor({ colors: {}, extra: { '--bg': 'white', '--surface': 'hsl(0, 0%, 100%)', '--accent': 'rgba(255, 0, 170, 0.8)', '--btn-radius': '4px', '--glow': '0 0 4px white' } }));
    expect(t.extra).toEqual({ '--accent': 'rgba(255, 0, 170, 0.8)', '--btn-radius': '4px', '--glow': '0 0 4px white' });
    expect(CustomThemes.problem(harbor({ colors: {}, extra: { '--bg': '#ffffff' } }))).toBe('Text is hard to read on the background.');
    // The panels had two values of their own.
    expect(CustomThemes.unreadable(CustomThemes.clean(harbor({ colors: {}, extra: { '--panel-bg': '#ffffff' } })))).toBe(true);
  });

  it("takes a color that was picked over the old editor's, and no see-through page", () => {
    const kept = (more) => CustomThemes.clean(harbor({ colors: {}, ...more })).extra;
    expect(kept({ colors: { bg: '#0a0a0a', text: '#fafafa' }, extra: { '--bg': '#ffffff', '--text': '#ffffff', '--accent': '#ff00aa' } })).toEqual({ '--accent': '#ff00aa' });
    expect(kept({ extra: { '--bg': 'rgba(0, 0, 0, 0)', '--text': '#ffffff' } })).toEqual({ '--text': '#ffffff' });
  });

  it('turns down what is not a theme, and reads past it', () => {
    for (const bad of [null, 'x', [], {}, { id: 'nice', base: 'nice' }, { id: 'my-x"><b', base: 'nice' }, { id: 'my-abc', base: 'gone' }]) expect(CustomThemes.clean(bad)).toBeNull();
    localStorage.setItem(MINE(), JSON.stringify([null, { id: 'nice', base: 'nice' }, harbor(), harbor()]));
    expect(CustomThemes.list().map(t => t.id)).toEqual(['my-harbor']);
    localStorage.setItem(MINE(), '{not json');
    expect(CustomThemes.list()).toEqual([]);
  });

  it('says when there is no room for another', () => {
    localStorage.setItem(MINE(), JSON.stringify(Array.from({ length: 50 }, (_, i) => harbor({ id: 'my-n' + String(i).padStart(3, '0') }))));
    expect(CustomThemes.save(harbor())).toBe('many');
    expect(CustomThemes.save(harbor({ id: 'my-n007', name: 'Seven' }))).toBe('');
    localStorage.removeItem(MINE());
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    try { expect(CustomThemes.save(harbor())).toBe('full'); } finally { localStorage.setItem = real; }
  });

  it('numbers new ones apart by name', () => {
    CustomThemes.save({ ...CustomThemes.fresh('nice'), colors: {} });
    expect(CustomThemes.fresh('nice').name).toBe('My theme 2');
    expect(CustomThemes.fresh('matrix').base).toBe('nice-dark');
  });
});

describe("a card's design", () => {
  const PIC = 'data:image/jpeg;base64,/9j/4AAQ==';
  it('is kept with the theme, value by value', () => {
    CustomThemes.save(harbor({ card: { frame: '#ABC', inside: 'red', pattern: 'rays', foil: 'rainbow', picture: PIC, onload: 'x' } }));
    expect(Theme.getTheme('my-harbor').card).toEqual({ frame: '#aabbcc', pattern: 'rays', foil: 'rainbow', picture: PIC });
    expect(CustomThemes.clean(harbor({ card: { pattern: 'brushed', foil: 'color' } })).card).toBeUndefined();
  });

  it('has only what is on the lists, and one short line of words', () => {
    const card = (c) => CustomThemes.clean(harbor({ card: c })).card;
    Object.entries(CustomThemes.CARD).forEach(([k, list]) => {
      expect(new Set(list.map(([v]) => v)).size).toBe(list.length);
      expect(card({ [k]: list.at(-1)[0] })).toEqual({ [k]: list.at(-1)[0] });
      expect(card({ [k]: list[0][0] })).toBeUndefined();
      expect(card({ [k]: '"><img src=x>' })).toBeUndefined();
    });
    expect(card({ line: ' Fair\n winds ' + 'x'.repeat(60) }).line).toHaveLength(CustomThemes.LINE_MAX);
    expect(card({ bar: '#FFF', trim: 'url(//evil.example)' })).toEqual({ bar: '#ffffff' });
  });

  it('has a style for every pattern, foil and backdrop there is to pick', () => {
    const css = readFileSync('app/css/app.css', 'utf8');
    [['pattern', 'frame'], ['foil', 'foil'], ['scene', 'scene']].forEach(([k, attr]) => CustomThemes.CARD[k].slice(1).forEach(([v]) => expect(css, `${k} ${v}`).toContain(`.tcg[data-${attr}="${v}"]`)));
  });

  it('takes a picture only when it is in the theme itself, and small', () => {
    for (const picture of ['https://evil.example/x.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', PIC + '" onerror="x', 'data:image/png;base64,' + 'A'.repeat(130000)]) {
      expect(CustomThemes.clean(harbor({ card: { picture } })).card).toBeUndefined();
    }
  });
});

describe('a logo of its own', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';

  it('stands where the menu opens, and La Forge\'s is back with the next theme', () => {
    document.body.insertAdjacentHTML('beforeend', '<svg class="app-float-mark"><use href="#icon-laforge"/></svg><svg class="mobile-bar-nice-logo"><use href="#icon-laforge"/></svg>');
    const marks = [...document.querySelectorAll('.app-float-mark, .mobile-bar-nice-logo')];
    const t = harbor({ logo: PNG });
    CustomThemes.save(t);
    Theme.set(t.id);
    marks.forEach(m => expect(m.querySelector('image').getAttribute('href')).toBe(PNG));
    CustomThemes.save({ ...t, logo: 'star' });
    Theme.set(t.id);
    marks.forEach(m => expect(m.querySelector('path').getAttribute('d')).toBe(CustomThemes.MARKS.star));
    Theme.set('nice-dark');
    marks.forEach(m => { expect(m.querySelector('use').getAttribute('href')).toBe('#icon-laforge'); m.remove(); });
  });

  it('is one of ours or a small picture in the theme itself, and nothing else', () => {
    expect(CustomThemes.clean(harbor({ logo: PNG })).logo).toBe(PNG);
    for (const logo of ['https://evil.example/x.png', 'tone', 'constructor', 'data:image/svg+xml;base64,PHN2Zz4=', PNG + '" onload="x', 'data:image/png;base64,' + 'A'.repeat(CustomThemes.LOGO_MAX), 7]) {
      expect(CustomThemes.clean(harbor({ logo })).logo).toBeUndefined();
    }
  });
});

describe('a theme as a file', () => {
  it('comes back the same, as one more with a name of its own', () => {
    CustomThemes.save(harbor({ radius: 18, reactor: 'lcars', fonts: { h: "'Lora', serif" }, card: { pattern: 'dots' } }));
    const text = CustomThemes.toFile(CustomThemes.get('my-harbor'));
    expect(JSON.parse(text)).toMatchObject({ app: 'La Forge', type: 'theme', version: 1 });
    expect(text).not.toContain('my-harbor');
    const t = CustomThemes.fromFile(text);
    expect(t).toEqual({ ...CustomThemes.get('my-harbor'), id: t.id, name: 'Harbor 2' });
    expect(t.id).not.toBe('my-harbor');
    expect(kept()).toHaveLength(1);
  });

  it('is checked like any other, and anything else is no theme', () => {
    const t = CustomThemes.fromFile(JSON.stringify({ type: 'theme', theme: { name: 'X', base: 'nice', id: 'nice', colors: { bg: 'url(//evil.example)', text: '#112233' }, script: 'x' } }));
    expect(t).toEqual({ id: t.id, name: 'X', base: 'nice', colors: { text: '#112233' }, fonts: {} });
    expect(t.id).toMatch(/^my-/);
    for (const bad of ['', '{', '[]', 'null', '{"type":"theme"}', '{"type":"theme","theme":{"base":"gone"}}', '{"version":"1.0","localStorage":{}}']) expect(CustomThemes.fromFile(bad)).toBeNull();
  });
});

describe('a backup brought back (DataIO)', () => {
  // The question it asks, and the page as it is after the reload.
  async function imported(localStorageOf) {
    const { Confirm: was } = globalThis, reload = DataIO._reload;
    let asked = '', done = false;
    globalThis.Confirm = { ask: async (o) => { asked = o.message; return true; } };
    DataIO._reload = () => { done = true; };
    try {
      DataIO.importData(new File([JSON.stringify({ version: '1.0', exportDate: '2026-12-01T10:00:00Z', localStorage: localStorageOf })], 'x.json'));
      for (let i = 0; i < 100 && !done; i++) await new Promise(r => setTimeout(r, 5));
    } finally { globalThis.Confirm = was; DataIO._reload = reload; }
    expect(done).toBe(true);
    return asked;
  }
  const names = () => CustomThemes.list().map(t => t.name);
  const drafts = () => JSON.parse(localStorage.getItem(Utils.KEYS.themeDrafts) || '[]').map(t => t.name);

  it('adds its themes to the ones here: none made since is lost, and one changed since stays changed', async () => {
    const file = { [MINE()]: JSON.stringify([harbor(), harbor({ id: 'my-gone', name: 'Deleted since' })]), [Utils.KEYS.theme]: 'my-gone' };
    CustomThemes.save(harbor({ name: 'Harbor, changed since' }));
    CustomThemes.save(harbor({ id: 'my-new', name: 'Made since' }));
    const asked = await imported(file);
    expect(names()).toEqual(['Harbor, changed since', 'Made since', 'Deleted since']);
    // Not counted as a setting, and said for what it is.
    expect(asked).toBe(`From ${new Date('2026-12-01T10:00:00Z').toLocaleDateString()}: 1 setting will be restored. The file's themes are added to yours. The page reloads after.`);
    // Again: all of it is here now, so nothing is said to be added.
    expect(await imported(file)).not.toContain('themes');
    expect(names()).toHaveLength(3);
  });

  it('writes over nothing that is not saved yet, and brings no old copy of a theme kept here', async () => {
    CustomThemes.save(harbor());
    localStorage.setItem(Utils.KEYS.themeDrafts, JSON.stringify([harbor({ id: 'my-now', name: 'Half made now' })]));
    await imported({ [Utils.KEYS.theme]: 'nice', [Utils.KEYS.themeDrafts]: JSON.stringify([harbor({ name: 'Harbor, an old try' }), harbor({ id: 'my-then', name: 'Half made then' })]) });
    expect(drafts()).toEqual(['Half made then', 'Half made now']);
  });

  it('says how many there is no room for', async () => {
    localStorage.setItem(MINE(), JSON.stringify(Array.from({ length: 49 }, (_, i) => harbor({ id: 'my-here-' + i, name: 'Here ' + i }))));
    const asked = await imported({ [MINE()]: JSON.stringify([1, 2].map(i => harbor({ id: 'my-file-' + i, name: 'File ' + i }))) });
    expect(asked).toContain("the file's themes are added to yours. 1 is left out: there is room for 50.");
    expect(names()).toHaveLength(50);
    expect(names().at(-1)).toBe('File 1');
  });
});

describe('a theme that is hard to read', () => {
  const blind = () => harbor({ colors: { bg: '#0c1a1d', panel: '#0c1a1d', menu: '#0c1a1d', text: '#0f1d20' } });

  it('says what is hard to see', () => {
    expect(CustomThemes.problem(harbor())).toBe('');
    expect(CustomThemes.problem(blind())).toBe('Text is hard to read on the background, panels and menu.');
    expect(CustomThemes.problem(harbor({ colors: { accent: '#101010' } }))).toBe('The accent is hard to see on the background.');
  });

  it('asks whether to keep it, and goes back by itself', () => {
    vi.useFakeTimers();
    CustomThemes.save(blind());
    CustomThemes.use('my-harbor');
    expect(Theme.current()).toBe('my-harbor');
    expect(document.querySelector('.theme-keep')).toBeTruthy();
    vi.advanceTimersByTime(15000);
    expect(Theme.current()).toBe('nice-dark');
    expect([document.querySelector('.theme-keep'), localStorage.getItem(Utils.KEYS.themeTrial)]).toEqual([null, null]);
  });

  it('stays when kept, and goes back at the next start when closed before the answer', () => {
    CustomThemes.save(blind());
    CustomThemes.use('my-harbor');
    document.querySelector('[data-keep="yes"]').click();
    expect([Theme.current(), localStorage.getItem(Utils.KEYS.themeTrial)]).toEqual(['my-harbor', null]);
    Theme.set('nice-dark');
    CustomThemes.use('my-harbor');
    Theme.init();
    expect(Theme.current()).toBe('nice-dark');
  });

  it('gives the keyboard back when it is answered: to where it was, or to the page that opened since', () => {
    CustomThemes.save(blind());
    const from = document.body.appendChild(document.createElement('button'));
    const page = vi.spyOn(Router, 'focusPage').mockImplementation(() => {});
    const answer = (say, start = () => from.focus()) => {
      Theme.set('nice-dark');
      start();
      CustomThemes.use('my-harbor');
      expect(document.activeElement).toBe(document.querySelector('[data-keep="no"]'));
      say(document.querySelector('.theme-keep'));
      expect(document.querySelector('.theme-keep')).toBeNull();
    };
    try {
      answer((q) => q.querySelector('[data-keep="yes"]').click());
      expect(document.activeElement).toBe(from);
      answer((q) => q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      expect(document.activeElement).toBe(from);
      expect(page).not.toHaveBeenCalled();
      answer((q) => { from.remove(); q.querySelector('[data-keep="yes"]').click(); });
      expect(page).toHaveBeenCalledTimes(1);
      // The card it was picked on went when the page was drawn in the new theme.
      answer((q) => q.querySelector('[data-keep="yes"]').click(), () => document.activeElement.blur());
      expect(page).toHaveBeenCalledTimes(2);
      // Someone who went on typing elsewhere is left there.
      const box = document.body.appendChild(document.createElement('input'));
      document.body.appendChild(from);
      answer((q) => { box.focus(); q.querySelector('[data-keep="yes"]').click(); });
      expect(document.activeElement).toBe(box);
      box.remove();
    } finally { page.mockRestore(); from.remove(); }
  });

  // Toggle Theme, in search, comes to it like to any other.
  it('asks when it is the next theme', () => {
    CustomThemes.save(blind());
    Theme.set(Theme.THEMES.at(-1).id);
    NavCommands.COMMANDS.find(c => c.id === 'cycle-theme').run();
    expect(Theme.current()).toBe('my-harbor');
    expect(document.querySelector('.theme-keep')).toBeTruthy();
  });

  it('asks nothing of one that can be read', () => {
    CustomThemes.save(harbor());
    CustomThemes.use('my-harbor');
    expect(document.querySelector('.theme-keep')).toBeNull();
    expect(Theme.current()).toBe('my-harbor');
  });
});

describe('what the old Theme Editor saved', () => {
  const old = (value) => localStorage.setItem(Utils.KEYS.guiSettings, JSON.stringify(value));

  it('becomes themes of the user\'s own, the one in use stays on, and ours are ours again', () => {
    Theme.set('matrix');
    old({ themes: { matrix: { '--accent': '#ff00aa', '--card-radius': '12px' }, nice: { '--font-h': 'Oswald, sans-serif', '--radius': '6px' } } });
    CustomThemes.moveOldEdits();
    expect(localStorage.getItem(Utils.KEYS.guiSettings)).toBeNull();
    expect(kept().map(t => [t.id, t.name, t.base])).toEqual([['my-matrix', 'My Matrix', 'matrix'], ['my-nice', 'My La Forge', 'nice']]);
    expect(Theme.current()).toBe('my-matrix');
    expect(root.getAttribute('data-theme')).toBe('matrix');
    expect([v('--accent'), v('--card-radius'), v('--bg')]).toEqual(['#ff00aa', '12px', '#000800']);
    Theme.set('matrix');
    expect([v('--accent'), v('--card-radius')]).toEqual(['#00ff41', '']);
    Theme.set('my-nice');
    expect([v('--font-h'), v('--radius')]).toEqual(["'Oswald', sans-serif", '6px']);
  });

  it('leaves the theme in use alone when only another was changed', () => {
    old({ themes: { matrix: { '--accent': '#ff00aa' } } });
    CustomThemes.moveOldEdits();
    expect(Theme.current()).toBe('nice-dark');
    expect(kept()).toHaveLength(1);
  });

  it('keeps the fonts and corners the light half lent the dark one', () => {
    old({ themes: { nice: { '--accent': '#ff00aa', '--font-h': 'Oswald, sans-serif', '--card-radius': '12px' } } });
    CustomThemes.moveOldEdits();
    expect(Theme.current()).toBe('my-nice-dark');
    expect([v('--font-h'), v('--card-radius'), v('--accent')]).toEqual(["'Oswald', sans-serif", '12px', '#fafafa']);
  });

  it('reads the oldest saves, without the colors that are only the theme\'s own flattened', () => {
    Theme.set('matrix');
    old({ '--bg': '#000800', '--surface': '#00ff41', '--border': '#00ff41', '--glow': '#000000', '--accent': '#ff00aa' });
    CustomThemes.moveOldEdits();
    expect(kept()[0].extra).toMatchObject({ '--accent': '#ff00aa' });
    expect(kept()[0].extra).not.toHaveProperty('--surface');
    expect(kept()[0].extra).not.toHaveProperty('--border');
    old({ theme: 'office', '--accent': '#123456' });
    CustomThemes.moveOldEdits();
    expect(kept().map(t => t.base)).toEqual(['matrix', 'office']);
  });

  it('makes nothing of a save with nothing in it, and is done once', () => {
    old({ themes: { nice: { display: 'none', '--bg': 7 }, matrix: 'x' } });
    CustomThemes.moveOldEdits();
    CustomThemes.moveOldEdits();
    expect(kept()).toEqual([]);
    expect(root.style.display).toBe('');
  });

  it('loses nothing when there is no room to keep it', () => {
    Theme.set('matrix');
    old({ themes: { matrix: { '--accent': '#ff00aa' } } });
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    try { CustomThemes.moveOldEdits(); } finally { localStorage.setItem = real; }
    expect(v('--accent')).toBe('#ff00aa');
    expect(localStorage.getItem(Utils.KEYS.guiSettings)).toContain('#ff00aa');
    CustomThemes.moveOldEdits();
    expect(Theme.current()).toBe('my-matrix');
  });
});
