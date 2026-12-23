/**
 * The font picker (FontPicker), its list of Google Fonts (FontList), and
 * Font, which reads, fetches and puts on what is picked.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/font.js');
loadModule('lib/font-list.js');
loadModule('lib/font-picker.js');
const { pick, write } = createRequire(import.meta.url)('../../../scripts/font-list.js');

const root = document.documentElement;
const LORA = "'Lora', serif";
const sheets = () => [...document.head.querySelectorAll('link[rel="stylesheet"]')];
const rows = () => [...document.querySelectorAll('.font-row')];
const row = (name) => rows().find(r => r.textContent.trim() === name);
const settle = () => new Promise(r => setTimeout(r));

beforeEach(() => {
  globalThis.Theme = { current: () => 'nice', getTheme: () => ({ id: 'nice', data: { fonts: { '--font-h': "'Inter', sans-serif", '--font-b': "'Inter', sans-serif" } } }) };
});
afterEach(() => { FontPicker.close(); document.head.innerHTML = ''; root.removeAttribute('style'); root.removeAttribute('data-font'); });

describe('Font', () => {
  it('reads what was kept under the old names, and only a font', () => {
    localStorage.setItem(Utils.KEYS.font, 'serif');
    expect(Font.current()).toBe("'Playfair Display', serif");
    expect(Font.parse('Exo 2, sans-serif')).toBe("'Exo 2', sans-serif");
    expect(Font.name(LORA)).toBe('Lora');
    for (const bad of ['', 'auto', 'Lora', "'Lora', url(x)", "'Lo;ra', serif", "'Lora\", serif", 'constructor']) expect(Font.parse(bad), bad).toBe('');
    localStorage.setItem(Utils.KEYS.font, "x', serif; color:red");
    expect(Font.current()).toBe('auto');
  });

  it('puts a font on everywhere, and leaves the code font alone unless it is one', () => {
    Font.set(LORA);
    ['--font-h', '--font-b', '--font-d'].forEach(k => expect(root.style.getPropertyValue(k)).toBe(LORA));
    expect(root.style.getPropertyValue('--font-m')).toBe('');
    expect(localStorage.getItem(Utils.KEYS.font)).toBe(LORA);
    Font.set("'Fira Code', monospace");
    expect(root.style.getPropertyValue('--font-m')).toContain('Fira Code');
    Font.set('auto');
    expect(root.style.getPropertyValue('--font-m')).toBe('');
    expect(root.style.getPropertyValue('--font-b')).toContain('Inter');
    expect(root.hasAttribute('data-font')).toBe(false);
  });

  it('fetches a family once, not one the page has, and again after a failure', async () => {
    await Font.load("'Inter', sans-serif");
    expect(sheets()).toHaveLength(0);
    const first = Font.load("'Karla', sans-serif");
    expect(Font.load("'Karla', sans-serif")).toBe(first);
    expect(sheets().map(l => l.href)).toEqual([expect.stringContaining('family=Karla:400')]);
    sheets()[0].onerror();
    await expect(first).rejects.toThrow();
    await settle();
    expect(sheets()).toHaveLength(0);
    const again = Font.load("'Karla', sans-serif");
    sheets()[0].onload();
    await again;
  });

  it('says so when the picker itself cannot be loaded', async () => {
    const was = globalThis.FontPicker;
    delete globalThis.FontPicker;
    globalThis.LazyViews = { load: vi.fn(() => Promise.reject(new Error('offline'))) };
    Notify.toast = vi.fn();
    await Font.choose({});
    expect(LazyViews.load).toHaveBeenCalledWith('FontPicker');
    expect(Notify.toast).toHaveBeenCalled();
    globalThis.FontPicker = was;
  });
});

describe('the list', () => {
  it('has every font Font can read, none twice', () => {
    const all = FontList.all();
    expect(all.length).toBeGreaterThan(1000);
    expect(new Set(all.map(f => f.name)).size).toBe(all.length);
    expect(all.filter(f => !Font.parse(FontPicker.valueOf(f)))).toEqual([]);
    for (const name of ['Inter', 'Orbitron', 'Rajdhani', 'Fira Code', 'Playfair Display', 'Share Tech Mono', 'Press Start 2P']) expect(all.some(f => f.name === name), name).toBe(true);
  });

  it('is written from Google\'s own, less what can\'t set the app\'s words', () => {
    const f = (family, over = {}) => ({ family, category: 'Serif', subsets: ['latin'], classifications: [], fonts: { 400: {} }, popularity: 5, isNoto: false, ...over });
    const got = pick([f('Second', { popularity: 2 }), f('First', { popularity: 1, classifications: ['Monospace'] }), f('Barcode', { classifications: ['Symbols'] }),
      f('Thai Only', { subsets: ['thai'] }), f('Light Only', { fonts: { 300: {} } }), f('Noto Rare', { isNoto: true, popularity: 900 })]);
    expect(got).toEqual([{ name: 'First', kind: 'mono' }, { name: 'Second', kind: 'serif' }]);
    expect(new Function(write(got) + 'return FontList.all()')()).toEqual(got);
  });

  it('finds by name, whatever the spaces, with names that start so first', () => {
    expect(FontPicker.find('opensans')[0].name).toBe('Open Sans');
    const mono = FontPicker.find('mono');
    const starts = mono.map(f => f.name.toLowerCase().startsWith('mono'));
    expect(starts.indexOf(false)).toBeGreaterThan(0);
    expect(starts.lastIndexOf(true)).toBeLessThan(starts.indexOf(false));
    expect(FontPicker.find('', 'script').every(f => f.kind === 'script')).toBe(true);
    expect(FontPicker.find('zzzzzz')).toEqual([]);
  });

  it('asks for a sample of the letters in the names and no more', () => {
    const url = new URL(FontPicker.sampleUrl(['Open Sans', 'Lora']));
    expect(url.searchParams.get('family')).toBe('Open Sans|Lora');
    expect([...url.searchParams.get('text')].sort().join('')).toBe([...new Set('Open SansLora')].sort().join(''));
  });
});

describe('the picker', () => {
  const open = (over = {}) => {
    const onPick = vi.fn();
    FontPicker.open({ title: 'Font', value: 'auto', own: { value: 'auto', label: "Theme's own" }, onPick, ...over });
    return onPick;
  };

  it('opens on the theme\'s own, with the most used after it', () => {
    open();
    expect(rows()[0].textContent.trim()).toBe("Theme's own");
    expect(rows()[0].getAttribute('aria-pressed')).toBe('true');
    expect(rows()[1].textContent.trim()).toBe(FontList.all()[0].name);
    expect(rows().length).toBeLessThan(100);
  });

  it('keeps the font in use at the top', () => {
    open({ value: LORA });
    expect(rows()[1].textContent.trim()).toBe('Lora');
    expect(rows()[1].getAttribute('aria-pressed')).toBe('true');
    expect(rows().filter(r => r.textContent.trim() === 'Lora')).toHaveLength(1);
  });

  it('puts a font on once it has come, and stays open', async () => {
    const load = vi.spyOn(Font, 'load').mockResolvedValue();
    const onPick = open();
    row('Roboto').click();
    expect(onPick).not.toHaveBeenCalled();
    await settle();
    expect(onPick).toHaveBeenCalledWith("'Roboto', sans-serif");
    expect(row('Roboto').getAttribute('aria-pressed')).toBe('true');
    expect(rows()[0].getAttribute('aria-pressed')).toBe('false');
    rows()[0].click();
    await settle();
    expect(onPick).toHaveBeenLastCalledWith('auto');
    expect(load).toHaveBeenCalledTimes(1);
    load.mockRestore();
  });

  it('puts on the last of two picked, whichever comes first', async () => {
    const come = {};
    const load = vi.spyOn(Font, 'load').mockImplementation(v => new Promise(r => { come[Font.name(v)] = r; }));
    const onPick = open();
    row('Roboto').click();
    row('Poppins').click();
    come.Poppins();
    await settle();
    come.Roboto();
    await settle();
    expect(onPick.mock.calls).toEqual([["'Poppins', sans-serif"]]);
    load.mockRestore();
  });

  it('changes nothing and says why when a font can\'t be fetched', async () => {
    const load = vi.spyOn(Font, 'load').mockRejectedValue(new Error('offline'));
    const onPick = open();
    row('Roboto').click();
    await settle();
    expect(onPick).not.toHaveBeenCalled();
    expect(document.querySelector('.font-said').textContent).toContain('Roboto could not be loaded');
    load.mockRestore();
  });

  it('searches, filters, and says when nothing matches, as text', () => {
    open();
    const input = document.querySelector('.font-search input');
    const type = (v) => { input.value = v; input.dispatchEvent(new window.Event('input', { bubbles: true })); };
    type('lora');
    expect(rows()[0].textContent.trim()).toBe('Lora');
    type('<b>zz</b>');
    expect(rows()).toHaveLength(0);
    expect(document.querySelector('.font-none').textContent).toContain('<b>zz</b>');
    type('');
    document.querySelector('[data-kind="mono"]').click();
    expect(rows().every(r => /monospace$/.test(r.dataset.value))).toBe(true);
  });

  it('gives the focus back when it closes', () => {
    document.body.innerHTML = '<button id="from">Font</button>';
    document.getElementById('from').focus();
    open();
    document.querySelector('.font-close').click();
    expect(document.querySelector('.font-picker')).toBeNull();
    expect(document.activeElement.id).toBe('from');
  });
});
