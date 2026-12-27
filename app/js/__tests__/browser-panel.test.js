/**
 * BrowserPanel (lib/browser-panel.js): the address bar and viewport the
 * desktop app draws its web page over. Pinned here:
 *   - an error is said in the panel also while a page is open (the page is
 *     drawn over the viewport, so it has a line of its own above it),
 *   - what the user typed stays in the address bar when it did not open,
 *     and the reason stays with it until they change it,
 *   - the address bar shows the address being opened while its page is on
 *     the way, not the page before it,
 *   - the address bar does not take the keyboard from a field the user is
 *     writing in when the panel comes up by itself.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/browser-panel.js');

/* A fake window.NiceDesktop.browser shaped like desktop/preload.js. */
function fakeBrowser() {
  let st = null;
  const listeners = new Set();
  const b = {
    state: vi.fn(async () => st),
    place: vi.fn(async () => true),
    open: vi.fn(async (u) => { b.emit({ url: 'http://' + u + '/', title: 'Page', error: null }); return st; }),
    back: vi.fn(async () => st), forward: vi.fn(async () => st), reload: vi.fn(async () => st), stop: vi.fn(async () => st),
    onState: vi.fn((fn) => { listeners.add(fn); return () => listeners.delete(fn); }),
    emit: (s) => { st = s; listeners.forEach(fn => fn(s)); },
  };
  return b;
}
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

describe('BrowserPanel', () => {
  let br, body, raf;
  const mount = (opts) => BrowserPanel.mount(body, { prefix: 'bp', emptyText: 'Nothing is open.', isShown: () => true, ...opts });
  const note = () => body.querySelector('#bp-note');
  const empty = () => body.querySelector('#bp-empty');
  const input = () => body.querySelector('#bp-url');
  const submit = (text) => {
    input().value = text;
    input().dispatchEvent(new Event('input'));
    body.querySelector('#bp-form').dispatchEvent(new Event('submit', { cancelable: true }));
  };
  beforeEach(() => {
    raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 0;
    BrowserPanel._reset();
    br = fakeBrowser();
    window.NiceDesktop = { browser: br };
    document.body.innerHTML = '<textarea id="prompt"></textarea><button id="tab">Browser</button><div id="panel"></div>';
    body = document.getElementById('panel');
  });
  afterEach(() => {
    BrowserPanel._reset();
    delete window.NiceDesktop;
    globalThis.requestAnimationFrame = raf;
  });

  it('restores the visible page after an approval and refuses a covered, edited or replaced panel', async () => {
    const panel = mount();
    await flush();
    br.emit({ url: 'https://example.test/' });
    body.querySelector('.web-pane-view').getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 });
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    document.body.appendChild(overlay);
    expect(panel.isVisible()).toBe(false);
    overlay.remove();
    expect(panel.isVisible()).toBe(true);
    expect(br.place).toHaveBeenCalledWith({ x: 0, y: 0, width: 200, height: 100 });
    input().dispatchEvent(new Event('input'));
    expect(panel.isVisible()).toBe(false);
    mount();
    expect(panel.isVisible()).toBe(false);
  });

  it('says why a page did not load above the page, which would cover it in the viewport', async () => {
    mount();
    await flush();
    expect(note().hidden).toBe(true);
    br.emit({ url: 'http://localhost:3000/', title: '', error: 'ERR_CONNECTION_REFUSED (-102) loading \'http://localhost:3000/\'' });
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe('That page did not open: ERR_CONNECTION_REFUSED (-102) loading \'http://localhost:3000/\'');
    expect(note().getAttribute('role')).toBe('status');
    // Outside the viewport the page is drawn over, and before it.
    const view = body.querySelector('.web-pane-view');
    expect(view.contains(note())).toBe(false);
    expect(note().compareDocumentPosition(view) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(empty().textContent).toBe('');
    // The page loads after all: the line goes.
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: null });
    expect(note().hidden).toBe(true);
    expect(note().textContent).toBe('');
  });

  it('says what the desktop app says of a page in its own words: a crash, a refused download', async () => {
    mount();
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: 'The page crashed.' });
    expect(note().textContent).toBe('The page crashed.');
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: 'This browser does not download files. Open the link in your own browser to save it.' });
    expect(note().textContent).toBe('This browser does not download files. Open the link in your own browser to save it.');
    expect(note().hidden).toBe(false);
  });

  it('says it in the viewport while no page is open, where nothing covers it', async () => {
    mount();
    expect(empty().textContent).toBe('Nothing is open.');
    br.emit({ url: '', title: '', error: 'The page closed itself.' });
    expect(empty().textContent).toBe('The page closed itself.');
    expect(note().hidden).toBe(true);
    br.emit({ url: '', title: '', error: 'ERR_NAME_NOT_RESOLVED' });
    expect(empty().textContent).toBe('That page did not open: ERR_NAME_NOT_RESOLVED');
  });

  it('keeps what the user typed, and says why, when it is not an address and a page is open', async () => {
    mount();
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: null });
    br.open.mockRejectedValueOnce({ code: 'EINVAL', message: 'Code\'s browser opens http and https addresses only.' });
    submit('electron docs');
    await flush();
    expect(input().value).toBe('electron docs');
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe('Code\'s browser opens http and https addresses only.');
    // The page saying something new does not take it away either.
    br.emit({ url: 'http://localhost:3000/', title: 'App 2', error: null });
    expect(input().value).toBe('electron docs');
    // An address that opens is followed again.
    submit('localhost:4000');
    await flush();
    expect(input().value).toBe('http://localhost:4000/');
  });

  it('keeps the reason on screen while the page goes on saying things, until the user changes the address', async () => {
    mount();
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: null });
    br.open.mockRejectedValueOnce({ code: 'EINVAL', message: 'Code\'s browser opens http and https addresses only.' });
    submit('electron docs');
    await flush();
    // A new title, the end of a load: the page's state says nothing of it.
    br.emit({ url: 'http://localhost:3000/', title: 'App (1)', error: null });
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe('Code\'s browser opens http and https addresses only.');
    // Something the page itself has to say comes first.
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: 'The page crashed.' });
    expect(note().textContent).toBe('The page crashed.');
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: null });
    expect(note().textContent).toBe('Code\'s browser opens http and https addresses only.');
    // Typing in the address bar again takes it away.
    input().value = 'electron docs.';
    input().dispatchEvent(new Event('input'));
    expect(note().hidden).toBe(true);
    expect(note().textContent).toBe('');
  });

  it('drops the reason when Escape puts the page\'s address back, and with no page open says it in the viewport', async () => {
    mount();
    br.open.mockRejectedValueOnce({ code: 'EINVAL', message: 'Code\'s browser opens http and https addresses only.' });
    submit('electron docs');
    await flush();
    br.emit({ url: '', title: '', error: null });
    expect(empty().textContent).toBe('Code\'s browser opens http and https addresses only.');
    expect(input().value).toBe('electron docs');
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(empty().textContent).toBe('Nothing is open.');
    expect(input().value).toBe('');
  });

  it('shows the address being opened while its page is on the way, not the page before it', async () => {
    mount();
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: null, pending: '' });
    expect(input().value).toBe('http://localhost:3000/');
    // A slow site: the old page is still the one showing.
    br.emit({ url: 'http://localhost:3000/', title: 'App', loading: true, error: null, pending: 'https://slow.example/' });
    expect(input().value).toBe('https://slow.example/');
    // Escape goes back to what the bar would show, which is that address.
    input().value = 'slo';
    input().dispatchEvent(new Event('input'));
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(input().value).toBe('https://slow.example/');
    // The load was stopped: the page that is showing again.
    br.emit({ url: 'http://localhost:3000/', title: 'App', loading: false, error: null, pending: '' });
    expect(input().value).toBe('http://localhost:3000/');
  });

  it('shows the address being opened when no page was open, and still draws no page for it', async () => {
    mount();
    br.emit({ url: '', title: '', loading: true, error: null, pending: 'https://slow.example/' });
    expect(input().value).toBe('https://slow.example/');
    expect(empty().textContent).toBe('Nothing is open.');
    // Reload, Back and the picker go by the page that is open, which is none.
    expect(body.querySelector('[data-nav="back"]').getAttribute('aria-disabled')).toBe('true');
    expect(br.place).not.toHaveBeenCalled();
  });

  it('leaves the keyboard where the user is writing when it comes up with no page open', async () => {
    const prompt = document.getElementById('prompt');
    prompt.focus();
    mount();
    await flush();
    expect(document.activeElement).toBe(prompt);
  });

  it('puts the keyboard in the address bar when the user is not writing anywhere, or asked for the panel', async () => {
    document.getElementById('tab').focus();
    let pane = mount();
    expect(document.activeElement).toBe(input());
    pane.unmount();
    // Asked for by the user (its tab, its key) while in the prompt box.
    document.getElementById('prompt').focus();
    pane = mount({ focus: true });
    expect(document.activeElement).toBe(input());
    pane.unmount();
    // Never, when the view says so.
    document.getElementById('tab').focus();
    mount({ focus: false });
    expect(document.activeElement).not.toBe(input());
  });

  it('leaves the keyboard alone when a page is open', async () => {
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: null });
    BrowserPanel.watch();
    br.emit({ url: 'http://localhost:3000/', title: 'App', error: null });
    document.getElementById('tab').focus();
    mount({ focus: true });
    expect(document.activeElement).toBe(document.getElementById('tab'));
  });
});
