/**
 * ThemeEditorView (#/theme-editor): start from La Forge, light or dark,
 * change it beside a preview, and keep it. The app stays as it is until
 * Use, and what isn't saved is still there after a reload.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
loadModule('lib/font.js');
loadModule('lib/theme-code.js');
loadModule('lib/custom-themes.js');
loadModule('nice.js');
loadModule('lib/theme-library.js');
loadModule('lib/token-config.js');
loadModule('lib/model-catalog.js');
loadModule('lib/llm-config.js');
loadModule('lib/mode-menu.js');
loadModule('lib/core-reactor.js');
loadModule('lib/reactor-maker.js');
loadModule('views/themes.js');
loadModule('views/theme-editor.js');

const root = document.documentElement;
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r)));
let head, el;

// The router, as far as this page goes: an address draws the page again.
function open(id) {
  ThemeEditorView.destroy();
  document.getElementById('app-page-head-title').textContent = 'Theme Editor';
  head.replaceChildren();
  el.innerHTML = '';
  ThemeEditorView.render(el, id ? { id } : {});
}
function begin(base = 'nice-dark') {
  open(base);
  const id = JSON.parse(localStorage.getItem(Utils.KEYS.themeDrafts)).at(-1).id;
  open(id);
  return id;
}
const $ = (sel) => document.querySelector(sel);
const type = (sel, value) => { const i = $(sel); i.value = value; i.dispatchEvent(new Event('input', { bubbles: true })); };
const mine = () => JSON.parse(localStorage.getItem(Utils.KEYS.myThemes) || '[]');

beforeEach(() => {
  ['myThemes', 'themeDrafts', 'themeTrial', 'font'].forEach(k => localStorage.removeItem(Utils.KEYS[k]));
  document.body.innerHTML = '<h1 id="app-page-head-title"></h1><div id="acts"></div><div id="view"></div>';
  head = $('#acts'); el = $('#view');
  Router.headActions = () => head;
  Router.focusPage = vi.fn();
  globalThis.Notify = { toast: vi.fn(), send: vi.fn() };
  globalThis.Confirm = { ask: vi.fn(async () => true) };
  Theme.set('nice-dark');
});
afterEach(() => { ThemeEditorView.destroy(); delete Router.headActions; Router.focusPage = () => {}; location.hash = ''; });

describe('Theme Editor', () => {
  it('starts from La Forge, light or dark, and from nothing else', () => {
    open();
    expect($('#app-page-head-title').textContent).toBe('New theme');
    expect([...el.querySelectorAll('.te-start')].map(a => a.getAttribute('href'))).toEqual(['#/theme-editor/nice', '#/theme-editor/nice-dark']);
    expect(el.querySelector('.te-start :is(button, a)')).toBeNull();
    open('matrix');
    expect(location.hash).toBe('#/theme-editor');
  });

  it('says so when the device has no room to start one', () => {
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    try { open('nice-dark'); } finally { localStorage.setItem = real; }
    expect(location.hash).toBe('#/theme-editor');
    expect(Notify.toast).toHaveBeenCalledWith('Not saved', expect.stringContaining('no room left'));
  });

  it('shows each change in the preview and on the page round it, and leaves the theme that is on', async () => {
    const before = root.getAttribute('style'), on = Theme.current();
    begin();
    type('[data-hex="bg"]', '#0c1a1d');
    type('[data-color="accent"]', '#f2a65a');
    type('#te-radius', '18');
    await new Promise(r => requestAnimationFrame(() => r()));
    expect([$('.te-corners output').textContent, $('.te-corners i').style.borderTopLeftRadius, $('#te-radius').getAttribute('aria-valuetext')]).toEqual(['18 px', '18px', '18 pixels']);
    await nextFrame();
    const app = $('.te-app').style;
    expect([app.getPropertyValue('--bg'), app.getPropertyValue('--accent'), app.getPropertyValue('--radius')]).toEqual(['#0c1a1d', '#f2a65a', '18px']);
    expect([$('[data-color="bg"]').value, $('[data-hex="accent"]').value]).toEqual(['#0c1a1d', '#f2a65a']);
    expect([root.style.getPropertyValue('--bg'), root.style.getPropertyValue('--accent'), root.style.getPropertyValue('--radius')]).toEqual(['#0c1a1d', '#f2a65a', '18px']);
    expect([Theme.current(), mine()]).toEqual([on, []]);
    ThemeEditorView.destroy();
    expect(root.getAttribute('style')).toBe(before);
  });

  it('looks like the theme picked, whichever is on, until it is left', () => {
    Theme.set('cyberpunk');
    const worn = () => [root.dataset.theme, root.style.getPropertyValue('--bg'), root.style.getPropertyValue('--font-h')];
    const before = worn();
    begin('nice');
    expect(worn()).toEqual(['nice', CustomThemes.build({ id: 'my-x', base: 'nice', name: 'x', colors: {}, fonts: {} }).data.colors['--bg'], "'Inter', sans-serif"]);
    expect([Theme.current(), Theme.shown().custom]).toEqual(['cyberpunk', true]);
    ThemeEditorView.destroy();
    expect([worn(), Theme.shown().id]).toEqual([before, 'cyberpunk']);
    Theme.set('nice-dark');
  });

  it('keeps the page readable while the theme is not', async () => {
    begin();
    type('[data-hex="bg"]', '#fafafa');
    await nextFrame();
    expect($('.te-app').style.getPropertyValue('--bg')).toBe('#fafafa');
    expect(root.style.getPropertyValue('--bg')).toBe('#0a0a0a');
  });

  it('takes a color only when it is one, and puts back what was there', async () => {
    begin();
    type('[data-hex="bg"]', '#12');
    $('[data-hex="bg"]').dispatchEvent(new Event('focusout', { bubbles: true }));
    expect($('[data-hex="bg"]').value).toBe('#0a0a0a');
    type('[data-hex="bg"]', 'ABC');
    $('[data-hex="bg"]').dispatchEvent(new Event('focusout', { bubbles: true }));
    expect($('[data-hex="bg"]').value).toBe('#aabbcc');
  });

  it('saves it under its name, among the themes, and does not put it on', async () => {
    const id = begin('nice');
    type('.te-name', 'Harbor');
    type('[data-hex="accent"]', '#aa3300');
    $('[data-reactor="lcars"]').click();
    await nextFrame();
    $('#te-save').focus();
    $('#te-save').click();
    // Saved, it can't be pressed again: the keyboard goes to the page.
    expect(Router.focusPage).toHaveBeenCalledTimes(1);
    expect(mine()).toEqual([{ id, name: 'Harbor', base: 'nice', colors: { accent: '#aa3300' }, fonts: {}, reactor: 'lcars' }]);
    expect(Theme.current()).toBe('nice-dark');
    expect($('#te-save').disabled).toBe(true);
    expect(localStorage.getItem(Utils.KEYS.themeDrafts)).toBeNull();
  });

  it('asks before it writes over what another window saved', async () => {
    const kept = (colors) => CustomThemes.save({ id: 'my-sea', name: 'Sea', base: 'nice-dark', colors, fonts: {} });
    const accent = async (v) => { type('[data-hex="accent"]', v); await nextFrame(); };
    kept({ accent: '#55ccff' });
    open('my-sea');
    kept({ accent: '#55ccff', bg: '#111111' }); // in another window
    await accent('#22ff22');
    Confirm.ask.mockResolvedValue(false);
    for (const b of ['#te-save', '#te-use']) { $(b).click(); await nextFrame(); }
    expect(Confirm.ask.mock.calls.map(c => c[0].title)).toEqual(['Replace Sea?', 'Replace Sea?']);
    expect([mine()[0].colors, Theme.current()]).toEqual([{ accent: '#55ccff', bg: '#111111' }, 'nice-dark']);
    // Undone here, it is as it was saved there, and nothing is in the way.
    $('#te-undo').click();
    await nextFrame();
    expect($('[data-hex="bg"]').value).toBe('#111111');
    await accent('#22ff22');
    $('#te-save').click();
    expect([mine()[0].colors, Confirm.ask.mock.calls.length]).toEqual([{ accent: '#22ff22', bg: '#111111' }, 2]);
    // Or this one takes its place.
    kept({ bg: '#222222' });
    await accent('#ff2222');
    Confirm.ask.mockResolvedValue(true);
    $('#te-use').click();
    await nextFrame();
    expect([mine()[0].colors, Theme.current()]).toEqual([{ accent: '#ff2222', bg: '#111111' }, 'my-sea']);
    expect(Confirm.ask).toHaveBeenCalledTimes(3);
  });

  it('takes a double press on Undo changes as one, though Delete theme moves into its place', async () => {
    CustomThemes.save({ id: 'my-sea', name: 'Sea', base: 'nice-dark', colors: { accent: '#55ccff' }, fonts: {} });
    open('my-sea');
    type('[data-hex="accent"]', '#22ff22');
    await nextFrame();
    const press = (sel, detail) => $(sel).dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    press('#te-undo', 1); press('#te-delete', 2);
    await new Promise(r => setTimeout(r, 20));
    expect([Confirm.ask.mock.calls.length, $('[data-hex="accent"]').value]).toEqual([0, '#55ccff']);
    press('#te-delete', 0);
    await vi.waitFor(() => expect(Confirm.ask).toHaveBeenCalledTimes(1));
  });

  it('puts it on with Use, and a change to the one in use with Save', async () => {
    const id = begin();
    type('[data-hex="accent"]', '#f2a65a');
    $('#te-use').focus();
    $('#te-use').click();
    expect(Theme.current()).toBe(id);
    open(id);
    expect($('#te-use').disabled).toBe(true);
    expect(Router.focusPage).toHaveBeenCalledTimes(1);
    type('[data-hex="accent"]', '#55ccff');
    await nextFrame();
    expect(Theme.getTheme(id).accent).toBe('#f2a65a');
    $('#te-save').click();
    ThemeEditorView.destroy();
    expect(root.style.getPropertyValue('--accent')).toBe('#55ccff');
  });

  it('still has what was not saved after a reload, and offers it on the start page', async () => {
    const id = begin();
    type('.te-name', 'Harbor');
    type('[data-hex="bg"]', '#0c1a1d');
    ThemeEditorView.destroy(); // before the frame that would have kept it
    open(id);
    expect([$('.te-name').value, $('[data-hex="bg"]').value]).toEqual(['Harbor', '#0c1a1d']);
    open();
    expect(el.querySelector('.te-new a.te-pill').textContent).toBe('Continue Harbor');
    // One begun and never touched is not offered.
    localStorage.removeItem(Utils.KEYS.themeDrafts);
    begin();
    open();
    expect(el.querySelector('.te-new a.te-pill')).toBeNull();
  });

  it('offers every theme begun and not saved, the newest first, each under a name of its own', () => {
    begin();
    type('[data-hex="bg"]', '#0c1a1d');
    begin('nice');
    expect($('.te-name').value).toBe('My theme 2');
    type('[data-hex="bg"]', '#f4efe6');
    open();
    expect([...el.querySelectorAll('.te-new a.te-pill')].map(a => a.textContent)).toEqual(['Continue My theme 2', 'Continue My theme']);
  });

  it('undoes what was not saved', async () => {
    const id = begin();
    type('[data-hex="bg"]', '#0c1a1d');
    $('#te-save').click();
    type('[data-hex="bg"]', '#330000');
    await nextFrame();
    $('#te-undo').click();
    await nextFrame();
    expect($('[data-hex="bg"]').value).toBe('#0c1a1d');
    expect(mine()[0].id).toBe(id);
    expect($('#te-undo').hidden).toBe(true);
  });

  it('gives the keyboard to Save when one not saved yet starts over', async () => {
    begin();
    type('[data-hex="bg"]', '#330000');
    await nextFrame();
    $('#te-undo').focus();
    $('#te-undo').click();
    await vi.waitFor(() => expect($('[data-hex="bg"]').value).not.toBe('#330000'));
    expect(document.activeElement.id).toBe('te-save');
  });

  it('deletes only after asking', async () => {
    const go = vi.spyOn(Router, 'navigate').mockImplementation(() => {});
    begin();
    $('#te-save').click();
    Confirm.ask.mockResolvedValueOnce(false);
    $('#te-delete').click();
    await nextFrame();
    expect(mine()).toHaveLength(1);
    $('#te-delete').click();
    await nextFrame();
    expect(mine()).toEqual([]);
    expect(go).toHaveBeenCalledWith('#/themes');
    go.mockRestore();
  });

  it('says so when it could not be kept, and loses nothing', async () => {
    begin();
    type('[data-hex="bg"]', '#0c1a1d');
    localStorage.setItem(Utils.KEYS.myThemes, JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ id: 'my-n' + String(i).padStart(3, '0'), base: 'nice', colors: {}, fonts: {} }))));
    $('#te-save').click();
    expect(Notify.toast.mock.calls[0][0]).toBe('Not saved');
    expect($('[data-hex="bg"]').value).toBe('#0c1a1d');
    expect($('#te-save').disabled).toBe(false);
  });

  it('picks a font for headings and for text apart, and warns of text that is hard to read', async () => {
    begin();
    const real = Font.choose;
    Font.choose = ({ onPick }) => onPick("'Lora', serif");
    $('.te-pick[data-font="h"]').click();
    Font.choose = real;
    type('[data-hex="text"]', '#101010');
    await nextFrame();
    expect([...document.querySelectorAll('.te-pick[data-font] span')].map(s => s.textContent)).toEqual(['Lora', 'Inter']);
    expect($('.te-warn').textContent).toMatch(/^Text is hard to read/);
  });

  const pick = (key, is) => $(`[data-pick="${key}"][data-is="${is}"]`).click();
  it('has a part of the card for every pick, and a line for words of one\'s own', async () => {
    begin();
    $('[data-tab="card"]').click();
    type('#te-line', '  Fair  winds ');
    $('[data-finish="0"]').click();
    type('[data-hex="box"]', '#ffffff');
    pick('foil', 'gold');
    pick('foilOn', 'picture');
    pick('scene', 'stars');
    pick('emblem', 'none');
    pick('stones', 'round');
    await nextFrame();
    let c = $('#te-stage .tcg');
    expect(c.querySelector('.tcg-line').textContent).toBe('Fair winds');
    expect([c.dataset.two, c.dataset.scene, c.dataset.stones]).toEqual(['yes', 'stars', 'round']);
    expect([!!c.querySelector('.tcg-art .tcg-foil'), c.querySelectorAll('.tcg-foil').length, c.querySelector('.tcg-gem')]).toEqual([true, 1, null]);
    // The theme's white words turn black on a white box, and only there.
    expect([c.style.getPropertyValue('--c-box-text'), c.style.getPropertyValue('--c-text')]).toEqual(['#000000', '#fafafa']);
    expect($('[data-finish="0"]').getAttribute('aria-pressed')).toBe('true');
    // Writing picked by hand stays as picked, with a word where it can't be read.
    type('[data-hex="ink"]', '#ffffff');
    await nextFrame();
    expect($('#te-card-warn').textContent).toBe('The writing is hard to read on the words box.');
    $('#te-card-colors').click();
    type('#te-line', '');
    pick('foil', 'none');
    await nextFrame();
    c = $('#te-stage .tcg');
    expect([c.dataset.two, c.querySelector('.tcg-line'), $('#te-card-warn').textContent, $('#te-foil-how').hidden]).toEqual([undefined, null, '', true]);
    $('[data-tab="chat"]').click();
  });

  it("shows the card's controls with the card, and keeps what is picked", async () => {
    const id = begin();
    const set = (k) => $(`.te-set[data-for="${k}"]`).hidden;
    expect([set('theme'), set('card')]).toEqual([false, true]);
    $('[data-tab="card"]').click();
    expect([set('theme'), set('card')]).toEqual([true, false]);
    type('#te-about', '  Salt air and\nlamplight. ');
    type('[data-hex="frame"]', '#33aaff');
    type('[data-color="inside"]', '#ffffff');
    pick('pattern', 'rays');
    pick('foil', 'rainbow');
    await nextFrame();
    const c = $('#te-stage .tcg');
    expect([c.dataset.frame, c.dataset.foil, c.querySelector('.tcg-desc').textContent]).toEqual(['rays', 'rainbow', 'Salt air and lamplight.']);
    expect([...document.querySelectorAll('[data-pick="pattern"][aria-pressed="true"]')].map(b => b.dataset.is)).toEqual(['rays']);
    // White inside, so the theme's white words turn black on it.
    expect([c.style.getPropertyValue('--c-frame'), c.style.getPropertyValue('--c-bg'), c.style.getPropertyValue('--c-text')]).toEqual(['#33aaff', '#ffffff', '#000000']);
    $('#te-save').click();
    expect(mine()[0]).toMatchObject({ id, desc: 'Salt air and lamplight.', card: { frame: '#33aaff', inside: '#ffffff', pattern: 'rays', foil: 'rainbow' } });
    $('#te-card-colors').click();
    pick('pattern', 'brushed');
    pick('foil', 'color');
    await nextFrame();
    $('#te-save').click();
    expect(mine()[0].card).toBeUndefined();
  });

  it('puts a picture in place of the reactor, and gives it back', async () => {
    const id = begin();
    $('#te-save').click();
    const picture = 'data:image/jpeg;base64,/9j/4AAQ==';
    CustomThemes.save({ ...CustomThemes.get(id), card: { picture } });
    open(id);
    $('[data-tab="card"]').click();
    expect($('#te-stage .tcg-pic').getAttribute('src')).toBe(picture);
    $('[data-art="reactor"]').click();
    await nextFrame();
    expect($('#te-stage .tcg-pic')).toBeNull();
    expect($('#te-stage .tcg-core')).toBeTruthy();
    $('[data-art="picture"]').click();
    await nextFrame();
    expect($('#te-stage .tcg-pic')).toBeTruthy();
  });

  it('has a logo to pick, which shows in the preview and on the card', async () => {
    const id = begin();
    $('[data-tab="chat"]').click();
    expect($('[data-logo=""]').getAttribute('aria-pressed')).toBe('true');
    $('[data-logo="heart"]').click();
    await nextFrame();
    expect($('.te-app-logo path').getAttribute('d')).toBe(CustomThemes.MARKS.heart);
    $('#te-save').click();
    expect(mine()[0].logo).toBe('heart');
    expect(ThemesView.card(Theme.getTheme(id))).toContain(CustomThemes.MARKS.heart);

    const own = 'data:image/png;base64,iVBORw0KGgo=';
    CustomThemes.save({ ...CustomThemes.get(id), logo: own });
    open(id);
    expect($('#te-logo').hidden).toBe(false);
    $('[data-logo=""]').click();
    await nextFrame();
    expect($('.te-app-logo use').getAttribute('href')).toBe('#icon-laforge');
    expect($('#te-logo').hidden).toBe(true);
    // The picture is still there to go back to.
    $('[data-logo="own"]').click();
    await nextFrame();
    expect($('.te-app-logo image').getAttribute('href')).toBe(own);
  });

  it('saves to a file and adds the theme again from it', async () => {
    let saved = null;
    const [make, drop, click] = [URL.createObjectURL, URL.revokeObjectURL, HTMLElement.prototype.click];
    URL.createObjectURL = (f) => { saved = f; return 'blob:x'; };
    URL.revokeObjectURL = () => {};
    const names = [];
    let chosen = null;
    HTMLElement.prototype.click = function () {
      if (this.download) { names.push(this.download); return; }
      if (this.type === 'file') { Object.defineProperty(this, 'files', { value: [chosen] }); this.dispatchEvent(new Event('change')); return; }
      click.call(this);
    };
    const go = vi.spyOn(Router, 'navigate').mockImplementation(() => {});
    try {
      begin();
      type('.te-name', 'Harbor: night/1');
      type('[data-hex="bg"]', '#0c1a1d');
      $('#te-file').click();
      expect(names).toEqual(['Harbor night1 theme.json']);
      const text = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsText(saved); });
      open();
      chosen = { size: 9, text: async () => 'not a theme' };
      $('#te-open').click();
      await nextFrame();
      expect(Notify.toast.mock.lastCall[0]).toBe('No theme in that file');
      expect(mine()).toEqual([]);
      chosen = { size: text.length, text: async () => text };
      $('#te-open').click();
      await nextFrame();
      expect(mine()).toMatchObject([{ name: 'Harbor: night/1', colors: { bg: '#0c1a1d' } }]);
      expect(go).toHaveBeenCalledWith('#/theme-editor/' + mine()[0].id);
      expect(Theme.current()).toBe('nice-dark');
      // From an open theme too, whose changes are kept.
      const id = begin();
      type('.te-name', 'Dune');
      $('#te-open').click();
      await nextFrame();
      expect(mine()).toHaveLength(2);
      const added = mine().find(t => go.mock.lastCall[0].endsWith(t.id));
      expect(added.name).toBe('Harbor: night/1 2');
      open(added.id);
      expect($('.te-name').value).toBe('Harbor: night/1 2');
      open(id);
      expect($('.te-name').value).toBe('Dune');
    } finally { URL.createObjectURL = make; URL.revokeObjectURL = drop; HTMLElement.prototype.click = click; go.mockRestore(); }
  });

  it('is the same theme on the Code side, and each side follows the other', async () => {
    const id = begin();
    $('[data-tab="chat"]').click();
    type('[data-hex="bg"]', '#0c1a1d');
    $('[data-side="code"]').click();
    expect($('[data-for="theme"]').hidden).toBe(true);
    // The two buttons say which is on; the page around them is no button.
    expect([$('.te-wrap').getAttribute('aria-pressed'), ...[...el.querySelectorAll('.te-sides button')].map(b => b.getAttribute('aria-pressed'))]).toEqual([null, 'false', 'true']);
    expect($('#te-src').value).toContain('--bg: #0c1a1d;');
    type('#te-src', $('#te-src').value.replace(/--accent: #\w+/, '--accent: #f2a65a') + '\n.theme .prompt { border-radius: 9px; }\n');
    await nextFrame();
    expect($('.te-app').getAttribute('style')).toContain('--accent:#f2a65a');
    expect($('#te-own-css').textContent).toContain('.te-app-prompt{border-radius:9px!important}');
    $('[data-side="design"]').click();
    expect($('[data-hex="accent"]').value).toBe('#f2a65a');
    type('[data-hex="accent"]', '#ff7755');
    $('[data-side="code"]').click();
    expect($('#te-src').value).toContain('--accent: #ff7755;');
    expect($('#te-src').value).toContain('.theme .prompt { border-radius: 9px; }');
    $('#te-save').click();
    expect(mine()[0]).toMatchObject({ id, colors: { bg: '#0c1a1d', accent: '#ff7755' } });
    // Only what was changed is kept: the rest still follows La Forge.
    expect(Object.keys(mine()[0].colors)).toHaveLength(2);
    $('[data-side="design"]').click();
  });

  it('says which line it does not know, and keeps what was typed', async () => {
    begin();
    $('[data-side="code"]').click();
    type('#te-src', '.theme {\n  --bg: #0c1a1d;\n}\n.prompt {\n  position: fixed;\n}');
    await nextFrame();
    expect($('#te-says').textContent).toBe("Line 5: position can't be used. The guide lists what can.");
    expect($('.te-ink .is-bad').textContent).toContain('position');
    expect($('#te-src').value).toContain('position: fixed');
    $('#te-guide').click();
    expect($('.te-guide').textContent).toContain('.menu-item');
    $('.te-guide .font-close').click();
    expect($('.te-guide')).toBeNull();
    $('[data-side="design"]').click();
  });

  it('draws a reactor of its own, which stays when another is picked', async () => {
    begin();
    $('[data-side="code"]').click();
    $('[data-file="drawing"]').click();
    expect($('#te-src')).toBeNull();
    expect($('[data-tab="voice"]').getAttribute('aria-pressed')).toBe('true');
    $('#te-draw').click();
    expect($('#te-stage .tc-own .own-voice circle')).not.toBeNull();
    type('#te-src', '<svg viewBox="0 0 100 100"><rect class="turn" x="1" y="1" width="9" height="9" fill="#ff7755"/></svg>');
    await nextFrame();
    expect($('#te-stage .own-turn rect').getAttribute('fill')).toBe('#ff7755');
    $('[data-side="design"]').click();
    expect($('[data-reactor="own"]').getAttribute('aria-pressed')).toBe('true');
    $('[data-reactor="matrix"]').click();
    await nextFrame();
    $('#te-save').click();
    expect(mine()[0]).toMatchObject({ reactor: 'matrix' });
    expect(mine()[0].drawing).toContain('<rect');
    $('[data-tab="chat"]').click();
  });

  it('has words of its own', async () => {
    begin();
    $('[data-side="code"]').click();
    $('[data-file="words"]').click();
    expect($('#te-src').value).toContain('assistant: NICE');
    type('#te-src', 'assistant: Skipper\ngreeting: Welcome aboard\nproject: Voyage, Voyages');
    await nextFrame();
    expect($('.te-app-nice').textContent).toBe('Skipper');
    expect($('.te-app-hello').textContent).toBe('Welcome aboard');
    expect($('.te-app-side p').textContent).toBe('Voyages');
    $('[data-file="css"]').click();
    $('[data-side="design"]').click();
  });

  it('previews the voice screen with the reactor picked, and the card', async () => {
    begin();
    $('[data-tab="voice"]').click();
    $('[data-reactor="jarvis"]').click();
    expect($('.te-app-voice .te-art').dataset.theme).toBe('jarvis');
    $('[data-tab="card"]').click();
    expect($('#te-stage .tcg-no').textContent.trim()).toBe('Custom');
    $('[data-tab="chat"]').click();
    // No two drawings on the page share an id.
    const ids = [...document.querySelectorAll('[id]')].map(e => e.id);
    expect(ids.filter((x, i) => ids.indexOf(x) !== i)).toEqual([]);
  });
});

describe('the voice list', () => {
  let job;
  const end = (why) => { const was = job; job = null; if (was) { if (why) was.opts.onError(why); was.opts.onEnd(); } };
  beforeEach(() => {
    job = null;
    globalThis.LocalVoice = {
      supported: () => true, loaded: () => true, unlock: vi.fn(),
      voices: () => [{ name: 'Delia', gender: 'female', locale: 'en-us' }, { name: 'Spencer', gender: 'male', locale: 'en-gb' }],
      speak: vi.fn((text, cfg, opts) => { end(); job = { text, cfg, opts }; }), stop: vi.fn(() => end()),
    };
  });
  afterEach(() => { ThemeEditorView.destroy(); delete globalThis.LocalVoice; });
  const hear = (name) => $(`.te-hear[data-hear="${name}"]`);
  const playing = () => [...document.querySelectorAll('.te-hear[aria-pressed="true"]')].map(b => b.dataset.hear);

  it('plays each voice from its own button, without picking it', () => {
    begin();
    $('#te-voice').click();
    expect([...document.querySelectorAll('.te-hear')].map(b => b.getAttribute('aria-label'))).toEqual(['Play NICE', 'Play Delia', 'Play Spencer']);
    hear('Spencer').click();
    expect(LocalVoice.unlock).toHaveBeenCalled();
    expect([job.text, job.cfg]).toEqual(["Hi, I'm Spencer. This is how I sound.", { voice: 'Spencer', speed: 1 }]);
    expect($('.font-row[aria-pressed="true"]').dataset.value).toBe('');
    expect(hear('Spencer').classList.contains('is-waiting')).toBe(true);
    job.opts.onStart();
    expect(hear('Spencer').classList.contains('is-waiting')).toBe(false);
    // Another takes over; pressed again, it stops; and at its end it is ready again.
    hear('').click();
    expect([playing(), job.cfg.voice]).toEqual([[''], 'Delia']);
    hear('').click();
    expect([playing(), job]).toEqual([[], null]);
    hear('Delia').click();
    end('unavailable');
    expect([playing(), $('.te-voices .font-said').textContent]).toEqual([[], 'That voice could not be played. Try again.']);
  });

  it('picks a voice from its row, and goes quiet when it closes', () => {
    begin();
    $('#te-voice').click();
    $('.font-row[data-value="Spencer"]').click();
    expect(LocalVoice.speak).not.toHaveBeenCalled();
    expect($('.font-row[aria-pressed="true"]').dataset.value).toBe('Spencer');
    hear('Delia').click();
    $('.te-voices .font-close').click();
    expect(job).toBeNull();
  });
});

describe('a reactor from a description', () => {
  const SEA = '<svg viewBox="0 0 400 400"><circle class="voice" r="50" fill="#3377ff"/></svg>\n', GOLD = SEA.replace('#3377ff', '#ffcc00');
  let real, got;
  const draft = () => JSON.parse(localStorage.getItem(Utils.KEYS.themeDrafts)).at(-1);
  const settle = async () => { await new Promise(r => setTimeout(r)); await nextFrame(); };
  beforeEach(() => {
    real = ReactorMaker.make;
    ReactorMaker.make = vi.fn(async (o) => { got = o; return { drawing: SEA, micros: 8100 }; });
    localStorage.removeItem(Utils.KEYS.reactorModel);
    State.set('user', { id: 'u1' });
    globalThis.AuthModal = { open: vi.fn() };
  });
  afterEach(() => { ReactorMaker.make = real; State.set('user', null); });

  it('is drawn, shown on the voice screen and kept as the theme\'s own', async () => {
    begin();
    expect($('.te-made').textContent).toMatch(/^Uses about \$0\.\d+ of your credit$/);
    type('#te-describe', 'a blue jellyfish');
    $('#te-describe').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }));   // Safari, taking a word
    expect($('#te-make').hidden).toBe(false);
    $('#te-make').click();
    expect([$('.te-made').textContent, $('#te-make').hidden, $('#te-stop').hidden]).toEqual(['Drawing…', true, false]);
    await settle();
    expect(got).toMatchObject({ words: 'a blue jellyfish', from: '' });
    expect($('#te-stage .own-voice')).not.toBeNull();
    expect([$('[data-reactor="own"]').getAttribute('aria-pressed'), $('.te-made').textContent, $('#te-make').textContent]).toEqual(['true', 'Used $0.0081 of your credit', 'Change it']);
    ThemeEditorView.destroy();
    expect(draft()).toMatchObject({ drawing: SEA, reactor: 'own' });
  });

  it('shows the price once someone signs in on the page', () => {
    State.set('user', null);
    begin();
    expect($('.te-made').textContent).toBe('');
    State.set('user', { id: 'u1' });
    expect($('.te-made').textContent).toMatch(/^Uses about/);
  });

  it('is changed, and goes back to the one before and the reactor before that', async () => {
    begin();
    $('[data-reactor="lcars"]').click();
    type('#te-describe', 'a jellyfish'); $('#te-make').click(); await settle();
    ReactorMaker.make = vi.fn(async (o) => { got = o; return { drawing: GOLD, micros: 0 }; });
    type('#te-describe', 'more gold'); $('#te-make').click(); await settle();
    expect(got.from).toBe(SEA);
    expect($('#te-stage circle').getAttribute('fill')).toBe('#ffcc00');
    $('#te-before').click();
    expect($('#te-stage circle').getAttribute('fill')).toBe('#3377ff');
    $('#te-before').click();
    await nextFrame();
    expect([$('#te-before').hidden, $('[data-reactor="lcars"]').getAttribute('aria-pressed'), $('[data-reactor="own"]')]).toEqual([true, 'true', null]);
  });

  it('starts anew when a new one is asked for', async () => {
    begin();
    type('#te-describe', 'a jellyfish'); $('#te-make').click(); await settle();
    type('#te-describe', 'a sun'); $('#te-new-one').click(); await settle();
    expect(got).toMatchObject({ words: 'a sun', from: '' });
  });

  it('keeps nothing that failed or was stopped, and says what it used', async () => {
    begin();
    ReactorMaker.make = vi.fn(async () => ({ failed: 'x', error: '', micros: 20000 }));
    type('#te-describe', 'a jellyfish'); $('#te-make').click(); await settle();
    expect($('.te-made').textContent).toBe('That drawing did not work out. Try other words or another model. It used $0.02 of your credit.');
    let done;
    ReactorMaker.make = vi.fn((o) => { got = o; return new Promise(r => { done = r; }); });
    $('#te-make').click();
    $('#te-stop').click();
    expect([$('.te-made').textContent, got.shouldStop()]).toEqual(['Stopped.', true]);
    done({ drawing: SEA, micros: 500 });
    await settle();
    expect($('.te-made').textContent).toBe('Stopped. It used $0.0005 of your credit.');
    expect([$('[data-reactor="own"]'), $('#te-describe').value]).toEqual([null, 'a jellyfish']);
  });

  it('takes a double click on Draw it as one, though Stop is there for the second', () => {
    begin();
    ReactorMaker.make = vi.fn((o) => { got = o; return new Promise(() => {}); });
    const press = (sel, detail, timeStamp) => $(sel).dispatchEvent(Object.defineProperty(new MouseEvent('click', { bubbles: true, detail }), 'timeStamp', { value: timeStamp }));
    type('#te-describe', 'a jellyfish');
    // An iPhone counts every press as the first.
    press('#te-make', 1, 1000); press('#te-stop', 2, 1120); press('#te-stop', 1, 1240);
    expect([$('.te-made').textContent, got.shouldStop()]).toEqual(['Drawing…', false]);
    press('#te-stop', 1, 3000);
    expect([$('.te-made').textContent, got.shouldStop()]).toEqual(['Stopped.', true]);
  });

  it('asks for a sign-in, and says so when offline or out of credit', async () => {
    begin();
    type('#te-describe', 'a jellyfish');
    State.set('user', null);
    $('#te-make').click();
    expect(AuthModal.open).toHaveBeenCalledWith('Sign in to draw a reactor');
    State.set('user', { id: 'u1' });
    const line = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    $('#te-make').click();
    line.mockRestore();
    expect($('.te-made').textContent).toContain("You're offline");
    expect(ReactorMaker.make).not.toHaveBeenCalled();
    ReactorMaker.make = vi.fn(async () => ({ error: "You've used your free messages for today.", micros: 0 }));
    $('#te-make').click(); await settle();
    expect($('.te-made').textContent).toBe("You've used your free messages for today.");
    ReactorMaker.make = vi.fn(async () => ({ drawing: SEA, downgraded: true, micros: 0 }));
    $('#te-make').click(); await settle();
    expect($('.te-made').textContent).toBe('Not enough credit, so a free model drew it.');
  });

  it('is off when the page is left', async () => {
    begin();
    let done;
    ReactorMaker.make = vi.fn((o) => { got = o; return new Promise(r => { done = r; }); });
    type('#te-describe', 'a jellyfish'); $('#te-make').click();
    ThemeEditorView.destroy();
    expect(got.shouldStop()).toBe(true);
    done({ stopped: true, micros: 0 });
    await settle();
  });

  it('shows each state with a pretend voice', async () => {
    begin();
    $('[data-tab="chat"]').click();
    expect($('.te-states').hidden).toBe(true);
    $('[data-tab="voice"]').click();
    expect($('.te-states').hidden).toBe(false);
    $('[data-state="speaking"]').click();
    await nextFrame(); await nextFrame();
    const art = $('#te-stage .te-art');
    expect(art.dataset.jvState).toBe('speaking');
    expect(Number(art.style.getPropertyValue('--jv-vol'))).toBeGreaterThan(0);
    $('[data-state="thinking"]').click();
    expect([art.dataset.jvState, art.style.getPropertyValue('--jv-vol')]).toEqual(['streaming', '']);
    $('[data-state="idle"]').click();
  });
});
