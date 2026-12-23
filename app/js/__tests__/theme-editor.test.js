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
loadModule('lib/custom-themes.js');
loadModule('nice.js');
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
  globalThis.Notify = { toast: vi.fn(), send: vi.fn() };
  globalThis.Confirm = { ask: vi.fn(async () => true) };
  Theme.set('nice-dark');
});
afterEach(() => { ThemeEditorView.destroy(); delete Router.headActions; location.hash = ''; });

describe('Theme Editor', () => {
  it('starts from La Forge, light or dark, and from nothing else', () => {
    open();
    expect($('#app-page-head-title').textContent).toBe('New theme');
    expect([...el.querySelectorAll('.te-start')].map(a => a.getAttribute('href'))).toEqual(['#/theme-editor/nice', '#/theme-editor/nice-dark']);
    expect(el.querySelector('.te-start :is(button, a)')).toBeNull();
    open('matrix');
    expect(location.hash).toBe('#/theme-editor');
  });

  it('shows each change in the preview and leaves the app as it is', async () => {
    begin();
    const before = root.getAttribute('style');
    type('[data-hex="bg"]', '#0c1a1d');
    type('[data-color="accent"]', '#f2a65a');
    type('#te-radius', '18');
    await nextFrame();
    const app = $('.te-app').style;
    expect([app.getPropertyValue('--bg'), app.getPropertyValue('--accent'), app.getPropertyValue('--radius')]).toEqual(['#0c1a1d', '#f2a65a', '18px']);
    expect([$('[data-color="bg"]').value, $('[data-hex="accent"]').value]).toEqual(['#0c1a1d', '#f2a65a']);
    expect(root.getAttribute('style')).toBe(before);
    expect(mine()).toEqual([]);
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
    $('#te-save').click();
    expect(mine()).toEqual([{ id, name: 'Harbor', base: 'nice', colors: { accent: '#aa3300' }, fonts: {}, reactor: 'lcars' }]);
    expect(Theme.current()).toBe('nice-dark');
    expect($('#te-save').disabled).toBe(true);
    expect(localStorage.getItem(Utils.KEYS.themeDrafts)).toBeNull();
  });

  it('puts it on with Use, and a change to the one in use with Save', async () => {
    const id = begin();
    type('[data-hex="accent"]', '#f2a65a');
    $('#te-use').click();
    expect(Theme.current()).toBe(id);
    open(id);
    expect($('#te-use').disabled).toBe(true);
    type('[data-hex="accent"]', '#55ccff');
    await nextFrame();
    expect(root.style.getPropertyValue('--accent')).toBe('#f2a65a');
    $('#te-save').click();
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
    expect(el.querySelector('.te-new > .te-pill').textContent).toBe('Continue Harbor');
    // One begun and never touched is not offered.
    localStorage.removeItem(Utils.KEYS.themeDrafts);
    begin();
    open();
    expect(el.querySelector('.te-new > .te-pill')).toBeNull();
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
