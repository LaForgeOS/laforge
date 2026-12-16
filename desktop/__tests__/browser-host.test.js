// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';

const require = createRequire(import.meta.url);
const B = require('../browser-host.js');
const { normalizeUrl, isWebUrl, hostOf, parseKey, cleanBounds, pageSnapshot, pageLocate, pageScroll, pagePick, pageUnpick, createBrowser } = B;

describe('normalizeUrl', () => {
  it('turns what people type into http(s) addresses', () => {
    expect(normalizeUrl('localhost:3000')).toBe('http://localhost:3000/');
    expect(normalizeUrl('127.0.0.1:8080/x')).toBe('http://127.0.0.1:8080/x');
    expect(normalizeUrl('app.localhost')).toBe('http://app.localhost/');
    expect(normalizeUrl('example.com/docs')).toBe('https://example.com/docs');
    expect(normalizeUrl('  https://example.com  ')).toBe('https://example.com/');
    expect(normalizeUrl('http://example.com:81/a?b=1#c')).toBe('http://example.com:81/a?b=1#c');
  });

  it('refuses anything that is not a plain web address', () => {
    for (const bad of ['file:///etc/hosts', 'nice://app/app/', 'javascript:alert(1)', 'data:text/html,hi', 'chrome://settings',
      'about:blank', 'ftp://example.com', 'https://user:pw@example.com', 'https://user@example.com', 'just words', 'hello', '', null]) {
      expect(normalizeUrl(bad)).toBeNull();
    }
  });

  it('knows a web URL and its host', () => {
    expect(isWebUrl('https://a.com')).toBe(true);
    expect(isWebUrl('file:///x')).toBe(false);
    expect(hostOf('http://localhost:3000/x')).toBe('localhost:3000');
    expect(hostOf('nice://app/app/')).toBe('');
  });
});

describe('cdpKey', () => {
  it('gives signs the code of the key that types them, not of the key their character code names', () => {
    const vk = (spec) => B.cdpKey(parseKey(spec)).windowsVirtualKeyCode;
    // "." is 46 as a character, which is Delete as a key; "'" is 39, the right arrow.
    expect(vk('.')).toBe(190);
    expect(vk("'")).toBe(222);
    expect(vk('#')).toBe(51);
    expect(vk('$')).toBe(52);
    expect(vk('/')).toBe(191);
    for (const sign of '.\'#$%&(!"') {
      expect([8, 9, 13, 27, 33, 34, 35, 36, 37, 38, 39, 40, 46]).not.toContain(vk(sign));
    }
    expect(B.cdpKey(parseKey('.'))).toMatchObject({ key: '.', code: 'Period', text: '.' });
    expect(B.cdpKey(parseKey('ctrl+/'))).toMatchObject({ key: '/', code: 'Slash', modifiers: 2 });
  });

  it('keeps letters, digits and named keys as they were', () => {
    expect(B.cdpKey(parseKey('a'))).toMatchObject({ key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 });
    expect(B.cdpKey(parseKey('5'))).toMatchObject({ key: '5', code: 'Digit5', windowsVirtualKeyCode: 53 });
    expect(B.cdpKey(parseKey('Delete'))).toMatchObject({ key: 'Delete', windowsVirtualKeyCode: 46 });
    expect(B.cdpKey(parseKey('F5'))).toMatchObject({ key: 'F5', windowsVirtualKeyCode: 116 });
  });
});

describe('parseKey', () => {
  it('reads key names and shortcuts', () => {
    expect(parseKey('Enter')).toEqual({ keyCode: 'Enter', modifiers: [], char: '\r' });
    expect(parseKey('ArrowDown')).toEqual({ keyCode: 'Down', modifiers: [], char: null });
    expect(parseKey('ctrl+a')).toEqual({ keyCode: 'a', modifiers: ['control'], char: null });
    expect(parseKey('Shift+Tab')).toEqual({ keyCode: 'Tab', modifiers: ['shift'], char: null });
    expect(parseKey('shift+a')).toEqual({ keyCode: 'a', modifiers: ['shift'], char: 'A' });
    expect(parseKey('cmd+shift+k').modifiers).toEqual(['meta', 'shift']);
    expect(parseKey('F5').keyCode).toBe('F5');
  });

  it('refuses keys it does not know', () => {
    for (const bad of ['', 'hyper+q', 'Enterr', 'ctrl+', 'F13']) expect(parseKey(bad)).toBeNull();
  });
});

describe('cdpKey', () => {
  it('gives the DevTools protocol the key, code, virtual key and modifier bits', () => {
    expect(B.cdpKey(parseKey('Enter'))).toMatchObject({ key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, modifiers: 0, text: '\r' });
    expect(B.cdpKey(parseKey('ArrowDown'))).toMatchObject({ key: 'ArrowDown', windowsVirtualKeyCode: 40, text: undefined });
    expect(B.cdpKey(parseKey('ctrl+shift+a'))).toMatchObject({ key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 10, text: undefined });
    expect(B.cdpKey(parseKey('7'))).toMatchObject({ code: 'Digit7', windowsVirtualKeyCode: 55, text: '7' });
    expect(B.cdpKey(parseKey('F5'))).toMatchObject({ windowsVirtualKeyCode: 116 });
  });
});

describe('cleanBounds', () => {
  it('rounds, scales by the page zoom and refuses empty or bad bounds', () => {
    expect(cleanBounds({ x: 10.4, y: 20.6, width: 300.2, height: 400 }, 1)).toEqual({ x: 10, y: 21, width: 300, height: 400 });
    expect(cleanBounds({ x: 10, y: 10, width: 100, height: 100 }, 1.5)).toEqual({ x: 15, y: 15, width: 150, height: 150 });
    expect(cleanBounds({ x: -5, y: 0, width: 10, height: 10 })).toEqual({ x: 0, y: 0, width: 10, height: 10 });
    expect(cleanBounds({ x: 0, y: 0, width: 0, height: 10 })).toBeNull();
    expect(cleanBounds({ x: 'a', y: 0, width: 10, height: 10 })).toBeNull();
    expect(cleanBounds(null)).toBeNull();
  });
});

describe('page scripts', () => {
  beforeEach(() => {
    delete window.__niceRefs;
    document.body.innerHTML = `
      <h1>Docs</h1>
      <a href="/next">Next page</a>
      <button aria-label="Close dialog">x</button>
      <label>Email <input id="email" value="a@b.c"></label>
      <input type="password" id="pw" value="hunter2" placeholder="Password">
      <input type="checkbox" checked id="c"> <button disabled>Off</button>
      <button style="display:none">Hidden</button>
      <div contenteditable="true">Notes</div>`;
    // jsdom has no layout: give every element a box so it counts as visible.
    Element.prototype.getBoundingClientRect = function () { return { left: 10, top: 20, width: 100, height: 30, right: 110, bottom: 50 }; };
    Element.prototype.getClientRects = function () { return [this.getBoundingClientRect()]; };
    Element.prototype.scrollIntoView = function () {};
  });

  it('lists what can be used, with refs, and never a password', () => {
    const r = pageSnapshot({ textMax: 1000, elementsMax: 50 });
    const byName = Object.fromEntries(r.elements.map(e => [e.name, e]));
    expect(byName['Next page']).toMatchObject({ role: 'link', href: 'http://localhost:3000/next' });
    expect(byName['Close dialog'].role).toBe('button');
    expect(byName['Email']).toMatchObject({ role: 'textbox', value: 'a@b.c' });
    const pw = r.elements.find(e => e.placeholder === 'Password');
    expect(pw.value).toBe('••••');
    expect(JSON.stringify(r)).not.toContain('hunter2');
    expect(r.elements.find(e => e.role === 'checkbox').checked).toBe(true);
    expect(r.elements.some(e => e.name === 'Off' || e.name === 'Hidden')).toBe(false);
    expect(r.elements.find(e => e.name === 'Notes').role).toBe('textbox');
    expect(r.text).toContain('Docs');
  });

  it('keeps an element\'s ref across reads and cuts long text', () => {
    const a = pageSnapshot({});
    document.body.insertAdjacentHTML('beforeend', '<p>' + 'y'.repeat(50) + '</p>');
    const b = pageSnapshot({ textMax: 20 });
    expect(b.elements[0].ref).toBe(a.elements[0].ref);
    expect(b.text.length).toBe(20);
    expect(b.textCut).toBeGreaterThan(0);
  });

  it('caps the element list and counts the rest', () => {
    const r = pageSnapshot({ elementsMax: 2 });
    expect(r.elements).toHaveLength(2);
    expect(r.moreElements).toBeGreaterThan(0);
  });

  it('finds an element by ref, focuses it and selects its text', () => {
    const r = pageSnapshot({});
    const email = r.elements.find(e => e.name === 'Email');
    const at = pageLocate({ ref: email.ref, focus: true, select: true });
    expect(at).toMatchObject({ x: 60, y: 35 });
    expect(document.activeElement.id).toBe('email');
    expect(pageLocate({ ref: '999' })).toEqual({ error: 'ENOREF' });
    document.getElementById('email').remove();
    expect(pageLocate({ ref: email.ref })).toEqual({ error: 'EGONE' });
  });

  it('forgets refs when the document changes', () => {
    const r = pageSnapshot({});
    window.__niceRefsDoc = {};
    expect(pageLocate({ ref: r.elements[0].ref })).toEqual({ error: 'ENOREF' });
  });

  it('scrolls by most of a screen', () => {
    window.scrollBy = vi.fn();
    pageScroll({ direction: 'up' });
    expect(window.scrollBy).toHaveBeenCalledWith(0, -Math.round(window.innerHeight * 0.8));
  });
});

/* Stand-ins for Electron's WebContentsView, its webContents and session. */
function fakes() {
  const views = [];
  class FakeContents extends EventEmitter {
    constructor() {
      super();
      this.url = '';
      this.loading = false;
      this.inputs = [];
      this.typed = [];
      this.scripts = [];
      this.closed = false;
      this.navigationHistory = { canGoBack: () => false, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() };
      this.answer = (code) => (code.includes('pageLocate') ? { x: 5, y: 5, vw: 100, vh: 100 } : code.includes('pageSnapshot') ? { url: this.url, title: 't', text: 'hi', elements: [], moreElements: 0 } : true);
    }
    isDestroyed() { return this.closed; }
    getURL() { return this.url; }
    getTitle() { return 'Title'; }
    isLoading() { return this.loading; }
    loadURL(u) { this.url = u; this.emit('did-navigate', {}, u, 200); return Promise.resolve(); }
    setWindowOpenHandler(fn) { this.openHandler = fn; }
    executeJavaScriptInIsolatedWorld(id, scripts) { this.scripts.push({ id, code: scripts[0].code }); return Promise.resolve(this.answer(scripts[0].code)); }
    sendInputEvent(e) { this.inputs.push(e); }
    insertText(t) { this.typed.push(t); return Promise.resolve(); }
    reload() {}
    stop() {}
    focus() { this.focused = true; }
    close() { this.closed = true; }
  }
  class WebContentsView {
    constructor(opts) { this.opts = opts; this.webContents = new FakeContents(); this.visible = null; this.bounds = null; views.push(this); }
    setBounds(b) { this.bounds = b; }
    setVisible(v) { this.visible = v; }
  }
  const ses = new EventEmitter();
  ses.setPermissionRequestHandler = vi.fn((fn) => { ses.request = fn; });
  ses.setPermissionCheckHandler = vi.fn((fn) => { ses.check = fn; });
  const session = { fromPartition: vi.fn(() => ses) };
  const win = { contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }, webContents: { focus: vi.fn(), isDestroyed: () => false } };
  const notify = vi.fn();
  return { views, WebContentsView, session, ses, win, notify };
}

describe('pageLocate hit test', () => {
  beforeEach(() => {
    delete window.__niceRefs;
    document.body.innerHTML = '<button id="go">Next</button><div id="banner">Accept cookies</div><label id="l">Name <input id="name"></label><iframe id="f"></iframe>';
    Element.prototype.getBoundingClientRect = function () { return { left: 10, top: 20, width: 100, height: 30 }; };
    Element.prototype.getClientRects = function () { return [this.getBoundingClientRect()]; };
    Element.prototype.scrollIntoView = function () {};
  });
  const refOf = (id) => pageSnapshot({}).elements.find(e => window.__niceRefs.get(e.ref).id === id).ref;

  it('refuses a click that would land on something covering the element', () => {
    const ref = refOf('go');
    document.elementFromPoint = () => document.getElementById('banner');
    expect(pageLocate({ ref, hitTest: true })).toEqual({ error: 'EOBSCURED', by: 'Accept cookies' });
    document.elementFromPoint = () => document.getElementById('f');
    expect(pageLocate({ ref, hitTest: true })).toEqual({ error: 'EOBSCURED', by: 'a frame from another page' });
    document.elementFromPoint = () => document.getElementById('go');
    expect(pageLocate({ ref, hitTest: true }).x).toBe(60);
  });

  it('lets a click on a field\'s label through', () => {
    const ref = refOf('name');
    document.elementFromPoint = () => document.getElementById('l');
    expect(pageLocate({ ref, hitTest: true }).error).toBeUndefined();
  });
});

describe('createBrowser', () => {
  let f, b;
  beforeEach(() => {
    B._resetSession();
    f = fakes();
    b = createBrowser({ win: f.win, WebContentsView: f.WebContentsView, session: f.session, notify: f.notify, zoom: () => 1 });
  });

  it('makes nothing until it is used, then a sandboxed page in its own session', async () => {
    expect(b.state().url).toBe('');
    expect(f.views).toHaveLength(0);
    await b.open('localhost:3000');
    const [v] = f.views;
    expect(f.session.fromPartition).toHaveBeenCalledWith(B.PARTITION);
    expect(v.opts.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });
    expect(v.opts.webPreferences.preload).toBeUndefined();
    expect(v.visible).toBe(false);
    expect(b.state()).toMatchObject({ url: 'http://localhost:3000/', host: 'localhost:3000', status: 200 });
    expect(f.notify).toHaveBeenCalled();
  });

  it('refuses permissions and downloads in its session', async () => {
    await b.open('example.com');
    const cb = vi.fn();
    f.ses.request(null, 'media', cb);
    expect(cb).toHaveBeenCalledWith(false);
    expect(f.ses.check()).toBe(false);
    const item = { cancel: vi.fn() };
    const e = { preventDefault: vi.fn() };
    f.ses.emit('will-download', e, item);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(item.cancel).toHaveBeenCalled();
  });

  it('refuses to open or be sent anywhere but http and https', async () => {
    await expect(b.open('file:///etc/passwd')).rejects.toMatchObject({ code: 'EINVAL' });
    await b.open('example.com');
    const c = f.views[0].webContents;
    for (const ev of ['will-navigate', 'will-redirect']) {
      const bad = { preventDefault: vi.fn() };
      c.emit(ev, bad, 'nice://app/app/');
      expect(bad.preventDefault).toHaveBeenCalled();
      const ok = { preventDefault: vi.fn() };
      c.emit(ev, ok, 'https://example.com/b');
      expect(ok.preventDefault).not.toHaveBeenCalled();
    }
    const att = { preventDefault: vi.fn() };
    c.emit('will-attach-webview', att);
    expect(att.preventDefault).toHaveBeenCalled();
  });

  it('leaves a page that asks to be stayed on (beforeunload), rather than be held by it', async () => {
    await b.open('example.com');
    const c = f.views[0].webContents;
    // Electron keeps the page unless this event is prevented.
    const e = { preventDefault: vi.fn() };
    c.emit('will-prevent-unload', e);
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('opens new windows in the same view, and never other schemes', async () => {
    await b.open('example.com');
    const c = f.views[0].webContents;
    expect(c.openHandler({ url: 'file:///x' })).toEqual({ action: 'deny' });
    expect(c.openHandler({ url: 'https://example.com/pop' })).toEqual({ action: 'deny' });
    await new Promise(r => setImmediate(r));
    expect(c.url).toBe('https://example.com/pop');
  });

  it('shows itself where the page says, and hides on null', async () => {
    expect(b.place({ x: 10, y: 20, width: 300, height: 200 })).toBe(true);
    const v = f.views[0];
    expect(v.bounds).toEqual({ x: 10, y: 20, width: 300, height: 200 });
    expect(v.visible).toBe(true);
    expect(b.place(null)).toBe(false);
    expect(v.visible).toBe(false);
  });

  it('waits for its first showing before it clicks', async () => {
    vi.useFakeTimers();
    try {
      await b.open('example.com');
      const clicked = b.click('1').catch(e => e);
      await vi.advanceTimersByTimeAsync(3100);
      expect(await clicked).toMatchObject({ code: 'EHIDDEN' });
      const later = b.click('1');
      await vi.advanceTimersByTimeAsync(100);
      b.place({ x: 0, y: 0, width: 100, height: 100 });
      await vi.advanceTimersByTimeAsync(1000);
      await later;
      const c = f.views[0].webContents;
      expect(c.inputs.map(i => i.type)).toEqual(['mouseMove', 'mouseDown', 'mouseUp']);
    } finally { vi.useRealTimers(); }
  });

  it('refuses to act once the page is on another site than the one allowed', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    c.url = 'https://evil.test/';
    await expect(b.click('1', { expectHost: 'example.com' })).rejects.toMatchObject({ code: 'ESITE' });
    await expect(b.type(null, 'secret', { expectHost: 'example.com' })).rejects.toMatchObject({ code: 'ESITE' });
    await expect(b.key('Enter', { expectHost: 'example.com' })).rejects.toMatchObject({ code: 'ESITE' });
    expect(c.inputs).toEqual([]);
    expect(c.typed).toEqual([]);
    // The page moves between finding the element and the click.
    c.url = 'https://example.com/';
    const answer = c.answer;
    c.answer = (code) => { if (code.includes('pageLocate')) c.url = 'https://evil.test/'; return answer(code); };
    await expect(b.click('1', { expectHost: 'example.com' })).rejects.toMatchObject({ code: 'ESITE' });
    expect(c.inputs).toEqual([]);
    await expect(b.open('evil.test', { expectHost: 'example.com' })).rejects.toMatchObject({ code: 'ESITE' });
    // An approval whose site could not be read binds to no site, and is refused.
    await expect(b.key('Enter', { expectHost: '' })).rejects.toMatchObject({ code: 'ESITE' });
  });

  it('sends input through the DevTools protocol when it can attach', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    const sent = [];
    let attached = false;
    c.debugger = { isAttached: () => attached, attach: vi.fn(() => { attached = true; }), sendCommand: vi.fn(async (m, p) => { sent.push([m, p]); }) };
    await b.click('1');
    expect(c.debugger.attach).toHaveBeenCalledWith('1.3');
    expect(sent.map(([m, p]) => m + ':' + p.type)).toEqual(['Input.dispatchMouseEvent:mouseMoved', 'Input.dispatchMouseEvent:mousePressed', 'Input.dispatchMouseEvent:mouseReleased']);
    expect(c.inputs).toEqual([]);
    sent.length = 0;
    await b.type(null, 'hi', { submit: true });
    expect(sent[0]).toEqual(['Input.insertText', { text: 'hi' }]);
    expect(sent.slice(1).map(([, p]) => p.type + ':' + p.key)).toEqual(['keyDown:Enter', 'keyUp:Enter']);
    expect(sent[1][1]).toMatchObject({ windowsVirtualKeyCode: 13, text: '\r' });
    expect(c.debugger.attach).toHaveBeenCalledTimes(1);
  });

  it('turns down device choosers and Bluetooth', async () => {
    await b.open('example.com');
    const pick = (ev, ...args) => { const e = { preventDefault: vi.fn() }; const cb = vi.fn(); f.ses.emit(ev, e, ...args, cb); return { e, cb }; };
    let r = pick('select-hid-device', {});
    expect(r.e.preventDefault).toHaveBeenCalled(); expect(r.cb).toHaveBeenCalledWith(null);
    r = pick('select-usb-device', {});
    expect(r.cb).toHaveBeenCalledWith();
    r = pick('select-serial-port', [], {});
    expect(r.cb).toHaveBeenCalledWith('');
    const e = { preventDefault: vi.fn() }; const cb = vi.fn();
    f.views[0].webContents.emit('select-bluetooth-device', e, [{ deviceId: 'x' }], cb);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(cb).toHaveBeenCalledWith('');
  });

  it('takes screenshots as JPEG data URLs, scaled down past 1280 wide, without showing a hidden browser', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    const img = { isEmpty: () => false, getSize: () => ({ width: 2560, height: 1600 }), resize: vi.fn(() => small), toJPEG: () => Buffer.from('big') };
    const small = { isEmpty: () => false, getSize: () => ({ width: 1280, height: 800 }), toJPEG: vi.fn(() => Buffer.from('jpg')) };
    c.capturePage = vi.fn(async () => img);
    const r = await b.screenshot();
    expect(c.capturePage).toHaveBeenCalledWith(undefined, { stayHidden: true });
    expect(img.resize).toHaveBeenCalledWith({ width: 1280, quality: 'good' });
    expect(r).toMatchObject({ width: 1280, height: 800, dataUrl: 'data:image/jpeg;base64,' + Buffer.from('jpg').toString('base64') });
    c.capturePage = vi.fn(async () => ({ isEmpty: () => true }));
    await expect(b.screenshot()).rejects.toMatchObject({ code: 'ESHOT' });
  });

  it('runs its scripts in an isolated world', async () => {
    await b.open('example.com');
    await b.read();
    const c = f.views[0].webContents;
    expect(c.scripts[0].id).toBe(B.WORLD_ID);
    expect(c.scripts[0].code).toContain('pageSnapshot');
  });

  it('types and presses keys as input events', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    await b.type('3', 'hello', { clear: true, submit: true });
    expect(c.typed).toEqual(['hello']);
    expect(c.inputs.filter(i => i.type === 'char').map(i => i.keyCode)).toEqual(['\r']);
    c.inputs.length = 0;
    await b.key('Tab ctrl+a');
    expect(c.inputs.map(i => i.type + ':' + i.keyCode)).toEqual(['keyDown:Tab', 'keyUp:Tab', 'keyDown:a', 'keyUp:a']);
    await expect(b.key('hyper+q')).rejects.toMatchObject({ code: 'EINVAL' });
  });

  it('says when there is no page or no such element', async () => {
    await expect(b.read()).rejects.toMatchObject({ code: 'ENOPAGE' });
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    f.views[0].webContents.answer = () => ({ error: 'ENOREF' });
    await expect(b.click('9')).rejects.toMatchObject({ code: 'ENOREF' });
  });

  it('keeps the page\'s console, and starts it over on a new page', async () => {
    await b.open('example.com');
    const c = f.views[0].webContents;
    c.emit('console-message', { level: 'error', message: 'boom', lineNumber: 7, sourceId: 'https://example.com/a.js' });
    expect(b.console()).toEqual([{ level: 'error', message: 'boom', source: 'https://example.com/a.js', line: 7 }]);
    c.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(b.console()).toEqual([]);
  });

  it('closes its page when destroyed', async () => {
    await b.open('example.com');
    const v = f.views[0];
    b.destroy();
    expect(f.win.contentView.removeChildView).toHaveBeenCalledWith(v);
    expect(v.webContents.closed).toBe(true);
    await expect(b.open('example.com')).rejects.toMatchObject({ code: 'EGONE' });
  });
});


describe('picking in the page', () => {
  let f, b, onPickKey;
  const shot = () => {
    const img = { isEmpty: () => false, getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Buffer.from('jpg') };
    return vi.fn(async () => img);
  };
  beforeEach(() => {
    B._resetSession();
    f = fakes();
    onPickKey = vi.fn();
    b = createBrowser({ win: f.win, WebContentsView: f.WebContentsView, session: f.session, notify: f.notify, zoom: () => 1, onPickKey });
  });

  it('gives the picked element with a screenshot, then takes the toolbar off the page', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    const element = { tag: 'button', selector: '#go', html: '<button id="go">Go</button>' };
    c.answer = (code) => (code.includes('pagePick') ? { element, marks: false } : true);
    c.capturePage = shot();
    const r = await b.pick();
    expect(c.focused).toBe(true);
    expect(r).toMatchObject({ url: 'https://example.com/', element, marks: false, image: 'data:image/jpeg;base64,' + Buffer.from('jpg').toString('base64') });
    expect(c.capturePage).toHaveBeenCalledWith(undefined, { stayHidden: true });
    const sent = c.scripts.map(x => x.code);
    expect(sent.findIndex(x => x.includes('pageUnpick'))).toBeGreaterThan(sent.findIndex(x => x.includes('pagePick')));
    expect(c.scripts.every(x => x.id === B.WORLD_ID)).toBe(true);
  });

  it('sends nothing when the user closes the toolbar, the page navigates or cancelPick runs', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    c.capturePage = shot();
    c.answer = (code) => (code.includes('pagePick') ? { cancelled: true } : true);
    expect(await b.pick()).toEqual({ cancelled: true });
    c.answer = (code) => (code.includes('pagePick') ? new Promise(() => {}) : true);
    let p = b.pick();
    await Promise.resolve();
    c.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(await p).toEqual({ cancelled: true });
    p = b.pick();
    await Promise.resolve();
    await b.cancelPick();
    expect(await p).toEqual({ cancelled: true });
    expect(c.capturePage).not.toHaveBeenCalled();
  });

  it('gives the keyboard back to La Forge when a pick ends', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    c.capturePage = shot();
    c.answer = (code) => (code.includes('pagePick') ? { marks: true } : true);
    await b.pick();
    expect(f.win.webContents.focus).toHaveBeenCalled();
  });

  it('keeps the agent out of a pick: its keys never start one, and its input waits while the user picks', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    // As Chromium does, the agent's key comes through before-input-event.
    c.sendInputEvent = (e) => {
      c.inputs.push(e);
      if (e.type === 'keyDown') c.emit('before-input-event', { preventDefault: vi.fn() }, { type: 'keyDown', key: String(e.keyCode).toLowerCase(), shift: e.modifiers.includes('shift'), meta: e.modifiers.includes('meta'), control: e.modifiers.includes('control'), alt: false });
    };
    await b.key(process.platform === 'darwin' ? 'cmd+shift+s' : 'ctrl+shift+s');
    expect(onPickKey).not.toHaveBeenCalled();
    c.answer = (code) => (code.includes('pagePick') ? new Promise(() => {}) : code.includes('pageLocate') ? { x: 5, y: 5, vw: 100, vh: 100 } : true);
    const p = b.pick();
    await Promise.resolve(); await Promise.resolve();
    await expect(b.click('e1')).rejects.toMatchObject({ code: 'EBUSY' });
    await expect(b.key('Enter')).rejects.toMatchObject({ code: 'EBUSY' });
    await expect(b.type('e1', 'x')).rejects.toMatchObject({ code: 'EBUSY' });
    await b.cancelPick();
    expect(await p).toEqual({ cancelled: true });
  });

  it('lets a newer pick keep its toolbar when it replaces an older one', async () => {
    await b.open('example.com');
    b.place({ x: 0, y: 0, width: 100, height: 100 });
    const c = f.views[0].webContents;
    c.answer = (code) => (code.includes('pagePick') ? new Promise(() => {}) : true);
    const first = b.pick();
    await Promise.resolve(); await Promise.resolve();
    const second = b.pick();
    expect(await first).toEqual({ cancelled: true });
    const after = c.scripts.slice(c.scripts.findLastIndex(x => x.code.includes('pagePick')));
    expect(after.some(x => x.code.includes('pageUnpick'))).toBe(false);
    await b.cancelPick();
    await second;
  });

  it('waits for the browser to have been on screen', async () => {
    await b.open('example.com');
    await expect(b.pick()).rejects.toMatchObject({ code: 'EHIDDEN' });
  }, 10000);

  it('tells the app when the user presses ⇧⌘S (⇧Ctrl+S off the Mac) in the page, and nothing else', async () => {
    await b.open('example.com');
    const c = f.views[0].webContents;
    const mac = process.platform === 'darwin';
    const press = (input) => { const e = { preventDefault: vi.fn() }; c.emit('before-input-event', e, { type: 'keyDown', key: 's', shift: true, alt: false, meta: mac, control: !mac, ...input }); return e; };
    const e = press({});
    expect(onPickKey).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).toHaveBeenCalled();
    press({ shift: false });
    press({ key: 'a' });
    press({ type: 'keyUp' });
    press({ alt: true });
    expect(onPickKey).toHaveBeenCalledTimes(1);
  });
});

describe('pagePick', () => {
  beforeEach(() => { document.body.innerHTML = '<main><button id="go">Go</button></main>'; delete window.__nicePick; HTMLCanvasElement.prototype.getContext = () => null; });

  it('puts one closed layer over the page, which the page\'s own events cannot drive', async () => {
    let settled = null;
    pagePick({}).then(v => { settled = v; });
    const hosts = [...document.body.children].filter(n => n.tagName === 'DIV');
    expect(hosts).toHaveLength(1);
    expect(hosts[0].shadowRoot).toBeNull();
    document.getElementById('go').dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 5, clientY: 5 }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await Promise.resolve();
    expect(settled).toBeNull();
    pagePick({});
    await Promise.resolve();
    expect(settled).toEqual({ cancelled: true });
    expect([...document.body.children].filter(n => n.tagName === 'DIV')).toHaveLength(1);
    expect(pageUnpick()).toBe(true);
    expect([...document.body.children].filter(n => n.tagName === 'DIV')).toHaveLength(0);
    expect(window.__nicePick).toBeUndefined();
  });

  describe('a double click', () => {
    const TAIL = ['auxclick', 'click', 'contextmenu', 'dblclick', 'mousedown', 'mouseup', 'pointercancel', 'pointerdown', 'pointerup'];
    // A real press, as the page's listener is handed it.
    const real = (o = {}) => ({ isTrusted: true, target: document.getElementById('go'), clientX: 5, clientY: 5, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(), ...o });
    let add, removed;
    beforeEach(() => {
      vi.useFakeTimers();
      document.elementFromPoint = () => document.getElementById('go');
      add = vi.spyOn(window, 'addEventListener');
      removed = vi.spyOn(window, 'removeEventListener');
    });
    afterEach(() => { vi.useRealTimers(); add.mockRestore(); removed.mockRestore(); delete document.elementFromPoint; pageUnpick(); });
    const listener = (type) => add.mock.calls.filter(c => c[0] === type && c[2] === true).pop()[1];

    it('picks on its first press and keeps the second from the page', async () => {
      let settled = null;
      pagePick({ tailMs: 500 }).then(v => { settled = v; });
      const click = listener('click');
      add.mockClear();
      click(real());
      // Every way a press is heard is kept from the page, and nothing else.
      const kept = add.mock.calls.filter(c => c[2] === true);
      expect(kept.map(c => c[0]).sort()).toEqual(TAIL);
      for (const [type, fn] of kept) {
        const e = real({ type });
        fn(e);
        expect(e.preventDefault, type).toHaveBeenCalled();
        expect(e.stopImmediatePropagation, type).toHaveBeenCalled();
        // A press the page makes up is the page's own business.
        const made = real({ type, isTrusted: false });
        fn(made);
        expect(made.stopImmediatePropagation, type).not.toHaveBeenCalled();
      }
      // The second press is over: its click has come.
      kept.find(c => c[0] === 'click')[1](real({ type: 'click' }));
      // The picker is taken off the page (the picture taken) with the second press still to come.
      await vi.advanceTimersByTimeAsync(200);
      expect(settled.element.tag).toBe('button');
      expect(settled.pressed).toBe(true);
      pageUnpick();
      removed.mockClear();
      await vi.advanceTimersByTimeAsync(299);
      expect(removed).not.toHaveBeenCalled();
      // Half a second after the press, the page hears its clicks again.
      await vi.advanceTimersByTimeAsync(1);
      expect(removed.mock.calls.map(c => c[0]).sort()).toEqual(TAIL);
      for (const [type, fn] of kept) expect(removed.mock.calls.some(c => c[0] === type && c[1] === fn && c[2] === true), type).toBe(true);
    });

    it('keeps the second press from what lay under the toolbar, when Close was pressed', async () => {
      const shadow = vi.spyOn(Element.prototype, 'attachShadow');
      const any = vi.spyOn(EventTarget.prototype, 'addEventListener');
      let settled = null;
      pagePick({ tailMs: 500 }).then(v => { settled = v; });
      const root = shadow.mock.results[0].value;
      const close = root.querySelector('button[aria-label="Close"]');
      const at = any.mock.calls.findIndex((c, i) => c[0] === 'click' && any.mock.contexts[i] === close.parentNode);
      const onBar = any.mock.calls[at][1];
      shadow.mockRestore(); any.mockRestore();
      add.mockClear();
      onBar(real({ detail: 1, composedPath: () => [close, close.parentNode] }));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toEqual({ cancelled: true, pressed: true });
      expect(add.mock.calls.filter(c => c[2] === true).map(c => c[0]).sort()).toEqual(TAIL);
    });

    // The picker's own parts, which the page cannot reach: its toolbar's click listener, its buttons, its canvas.
    const inside = () => {
      const shadow = vi.spyOn(Element.prototype, 'attachShadow');
      const any = vi.spyOn(EventTarget.prototype, 'addEventListener');
      let settled = { value: null };
      pagePick({ tailMs: 500 }).then(v => { settled.value = v; });
      const root = shadow.mock.results[0].value;
      const on = (el, type) => any.mock.calls[any.mock.calls.findIndex((c, i) => c[0] === type && any.mock.contexts[i] === el)][1];
      const button = (name) => root.querySelector('button[aria-label="' + name + '"]');
      const bar = button('Close').parentNode, canvas = root.querySelector('canvas');
      const got = { settled, button, bar: on(bar, 'click'), down: on(canvas, 'pointerdown'), up: on(canvas, 'pointerup') };
      shadow.mockRestore(); any.mockRestore();
      got.press = (name, detail) => got.bar(real({ detail, composedPath: () => [button(name), bar] }));
      // A line drawn, so there is something to add to the chat.
      got.draw = () => { got.press('Draw', 1); got.down(real({ pointerId: 1 })); got.up(real({ clientX: 40, clientY: 40 })); };
      return got;
    };

    it('holds nothing back when a key pressed the toolbar\'s button: there is no second press to come', async () => {
      // A canvas that draws, as a browser's does.
      HTMLCanvasElement.prototype.getContext = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({})), set: (t, k, v) => { t[k] = v; return true; } });
      let p = inside();
      add.mockClear();
      p.press('Close', 0);
      await vi.advanceTimersByTimeAsync(0);
      expect(p.settled.value).toEqual({ cancelled: true });
      expect(add.mock.calls.filter(c => c[2] === true)).toHaveLength(0);
      p = inside();
      p.draw();
      add.mockClear();
      p.press('Add to chat', 0);
      await vi.advanceTimersByTimeAsync(200);
      expect(p.settled.value).toEqual({ marks: true });
      expect(add.mock.calls.filter(c => c[2] === true)).toHaveLength(0);
      // Pressed with the mouse, it is a press like the one that picks.
      p = inside();
      p.draw();
      add.mockClear();
      p.press('Add to chat', 1);
      await vi.advanceTimersByTimeAsync(200);
      expect(p.settled.value).toEqual({ marks: true, pressed: true });
      expect(add.mock.calls.filter(c => c[2] === true).map(c => c[0]).sort()).toEqual(TAIL);
    });

    it('counts the half second from the press, not from the click that follows it', async () => {
      pagePick({ tailMs: 500 });
      // The press as Chromium sends it once the picker has stopped it: pointer events and the click, no mousedown.
      const down = listener('pointerdown'), click = listener('click');
      down(real());
      await vi.advanceTimersByTimeAsync(80);
      click(real());
      removed.mockClear();
      await vi.advanceTimersByTimeAsync(419);
      expect(removed.mock.calls.filter(c => TAIL.includes(c[0]))).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(removed.mock.calls.map(c => c[0]).sort()).toEqual(TAIL);
    });

    it('keeps a second press that began in time from the page to its end, however late its click', async () => {
      pagePick({ tailMs: 500 });
      const click = listener('click');
      add.mockClear();
      click(real());
      const kept = Object.fromEntries(add.mock.calls.filter(c => c[2] === true).map(c => [c[0], c[1]]));
      removed.mockClear();
      await vi.advanceTimersByTimeAsync(450);
      kept.pointerdown(real({ type: 'pointerdown' }));
      // The half second is up with the button still down: the page still hears nothing of this press.
      await vi.advanceTimersByTimeAsync(110);
      expect(removed.mock.calls.filter(c => TAIL.includes(c[0]))).toHaveLength(0);
      for (const type of ['pointerup', 'click', 'dblclick']) {
        const e = real({ type });
        kept[type](e);
        expect(e.stopImmediatePropagation, type).toHaveBeenCalled();
        // Still listening after the click: the double click comes right behind it.
        expect(removed.mock.calls.filter(c => TAIL.includes(c[0])), type).toHaveLength(0);
      }
      // Its click heard, the page has its clicks back.
      await vi.advanceTimersByTimeAsync(0);
      expect(removed.mock.calls.map(c => c[0]).sort()).toEqual(TAIL);
    });

    it('lets go at once of a touch in that time that is called off', async () => {
      pagePick({ tailMs: 500 });
      const click = listener('click');
      add.mockClear();
      click(real());
      const kept = Object.fromEntries(add.mock.calls.filter(c => c[2] === true).map(c => [c[0], c[1]]));
      removed.mockClear();
      await vi.advanceTimersByTimeAsync(450);
      kept.pointerdown(real({ type: 'pointerdown' }));
      await vi.advanceTimersByTimeAsync(100);
      const off = real({ type: 'pointercancel' });
      kept.pointercancel(off);
      expect(off.stopImmediatePropagation).toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(0);
      expect(removed.mock.calls.map(c => c[0]).sort()).toEqual(TAIL);
    });

    it('lets go in the end of a press that never becomes a click', async () => {
      pagePick({ tailMs: 500 });
      listener('click')(real());
      const down = add.mock.calls.filter(c => c[0] === 'pointerdown' && c[2] === true).pop()[1];
      removed.mockClear();
      await vi.advanceTimersByTimeAsync(450);
      down(real({ type: 'pointerdown' }));
      await vi.advanceTimersByTimeAsync(549);
      expect(removed.mock.calls.filter(c => TAIL.includes(c[0]))).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(removed.mock.calls.map(c => c[0]).sort()).toEqual(TAIL);
    });

    it('gives a new pick its own clicks: what the last one kept from the page ends as it starts', async () => {
      pagePick({ tailMs: 500 });
      listener('click')(real());
      expect(typeof window.__nicePickTail).toBe('function');
      removed.mockClear();
      let second = null;
      pagePick({ tailMs: 500 }).then(v => { second = v; });
      expect(removed.mock.calls.filter(c => c[2] === true).map(c => c[0]).sort()).toEqual(TAIL);
      expect(window.__nicePickTail).toBeUndefined();
      // The new pick's click picks.
      listener('click')(real());
      await vi.advanceTimersByTimeAsync(200);
      expect(second.element.tag).toBe('button');
    });

    it('keeps every part of the click that picks from the page, the pointer coming up too', () => {
      pagePick({ tailMs: 500 });
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
        const e = real({ type });
        listener(type)(e);
        expect(e.stopImmediatePropagation, type).toHaveBeenCalled();
      }
    });

    it('holds nothing back when a key ended the pick, or La Forge did', async () => {
      let settled = null;
      pagePick({ tailMs: 500 }).then(v => { settled = v; });
      const keydown = listener('keydown');
      add.mockClear();
      keydown(real({ key: 'Escape' }));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toEqual({ cancelled: true });
      expect(add).not.toHaveBeenCalled();
      pagePick({ tailMs: 500 }).then(v => { settled = v; });
      add.mockClear();
      pageUnpick();
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toEqual({ cancelled: true });
      expect(add).not.toHaveBeenCalled();
    });
  });
});

describe('the keyboard when a page loads', () => {
  let f, b, c, page;
  const bounds = { x: 0, y: 0, width: 100, height: 100 };
  const nav = { isMainFrame: true, isSameDocument: false };
  // A page loading: the web contents take the keyboard as it starts and
  // again as the page arrives.
  const starts = () => { c.emit('did-start-navigation', nav); c.emit('focus'); };
  const arrives = () => { c.emit('focus'); c.emit('did-stop-loading'); };
  const loadsByItself = () => { starts(); arrives(); };
  const userClicks = () => { c.emit('input-event', {}, { type: 'mouseDown' }); c.emit('focus'); };
  beforeEach(() => {
    B._resetSession();
    f = fakes();
    // La Forge's own page; given the keyboard, it hears so.
    page = f.win.webContents = Object.assign(new EventEmitter(), { focus: vi.fn(() => { page.emit('focus'); }), isDestroyed: () => false });
    f.win.isFocused = () => true;
    b = createBrowser({ win: f.win, WebContentsView: f.WebContentsView, session: f.session, notify: f.notify, zoom: () => 1 });
    b.place(bounds);
    c = f.views[0].webContents;
    c.loadURL = function (u) { this.url = u; loadsByItself(); return Promise.resolve(); };
    c.reload = vi.fn(() => { loadsByItself(); });
    c.navigationHistory = { canGoBack: () => true, canGoForward: () => true, goBack: vi.fn(() => { loadsByItself(); }), goForward: vi.fn(() => { loadsByItself(); }) };
  });
  afterEach(() => { vi.useRealTimers(); });

  it('hands it back to La Forge when the agent opens a page or goes back', async () => {
    await b.open('localhost:3000', { keepKeyboard: true });
    // Taken as the load started and as the page arrived: handed back both times.
    expect(page.focus).toHaveBeenCalledTimes(2);
    b.back({ keepKeyboard: true });
    expect(page.focus).toHaveBeenCalledTimes(4);
    // The load over, the keyboard going to the browser is the user's doing.
    c.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(4);
  });

  it('hands it back when the page loads by itself: a link the agent clicked, a redirect, a server\'s reload', () => {
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(2);
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(4);
  });

  it('lets the user\'s own loads take it, from the address bar and the toolbar', async () => {
    await b.open('localhost:3000');
    // In the browser now: a page that moves on straight after leaves them there.
    loadsByItself();
    expect(page.focus).not.toHaveBeenCalled();
    for (const go of [() => b.back(), () => b.forward(), () => b.reload()]) {
      page.emit('focus');
      go();
    }
    expect(c.navigationHistory.goBack).toHaveBeenCalledTimes(1);
    expect(c.navigationHistory.goForward).toHaveBeenCalledTimes(1);
    expect(c.reload).toHaveBeenCalledTimes(1);
    expect(page.focus).not.toHaveBeenCalled();
    // And a page loading under the agent's is the user's once they ask for one.
    page.emit('focus');
    starts();
    expect(page.focus).toHaveBeenCalledTimes(1);
    await b.open('localhost:3000/mine');
    expect(page.focus).toHaveBeenCalledTimes(1);
  });

  it('leaves it in the browser when the user had put it there', async () => {
    userClicks();
    await b.open('localhost:3000', { keepKeyboard: true });
    loadsByItself();
    expect(page.focus).not.toHaveBeenCalled();
    // By what the web contents say, too.
    page.emit('focus');
    c.isFocused = () => true;
    loadsByItself();
    expect(page.focus).not.toHaveBeenCalled();
    // Back in La Forge's page, it is kept there again.
    c.isFocused = () => false;
    page.emit('focus');
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(2);
  });

  it('keeps it out while the page is loading, and no longer', () => {
    vi.useFakeTimers();
    const stops = c.listenerCount('did-stop-loading');
    starts();
    vi.advanceTimersByTime(5000);
    c.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(2);
    // It moves on to another page before it has stopped: still the one load.
    starts();
    expect(page.focus).toHaveBeenCalledTimes(3);
    expect(c.listenerCount('did-stop-loading')).toBe(stops + 1);
    c.emit('did-stop-loading');
    expect(c.listenerCount('did-stop-loading')).toBe(stops);
    c.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(3);
    // A load that never stops is given up on.
    page.emit('focus');
    starts();
    vi.advanceTimersByTime(29999);
    c.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(5);
    vi.advanceTimersByTime(1);
    c.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(5);
    expect(c.listenerCount('did-stop-loading')).toBe(stops);
    // A frame inside the page, or a jump within it, is not a page loading.
    page.emit('focus');
    c.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    c.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    c.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(5);
  });

  it('gives a load the user asked for a moment to start, to be theirs', () => {
    vi.useFakeTimers();
    c.navigationHistory.goForward = vi.fn();
    b.forward();
    vi.advanceTimersByTime(999);
    loadsByItself();
    expect(page.focus).not.toHaveBeenCalled();
    // Nothing started in that moment: what loads later is not theirs.
    page.emit('focus');
    b.forward();
    vi.advanceTimersByTime(1000);
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(2);
    // Theirs until it has loaded, however long that takes.
    page.emit('focus');
    c.reload = vi.fn(() => { starts(); });
    b.reload();
    vi.advanceTimersByTime(8000);
    c.emit('focus');
    // It moves on to another page on the way: theirs still.
    page.emit('focus');
    starts();
    expect(page.focus).toHaveBeenCalledTimes(2);
  });

  it('lets the user\'s click in the page have it while a page is loading, and not the agent\'s', async () => {
    starts();
    expect(page.focus).toHaveBeenCalledTimes(1);
    // Their click: handed back a moment ago, it is given to the page.
    c.focus = vi.fn(() => { c.emit('focus'); });
    userClicks();
    expect(c.focus).toHaveBeenCalledTimes(1);
    arrives();
    expect(page.focus).toHaveBeenCalledTimes(1);
    // The agent's click is not the user's: what it loads is kept out.
    await b.open('localhost:3000', { keepKeyboard: true });
    page.emit('focus');
    page.focus.mockClear();
    c.debugger = { isAttached: () => true, attach: vi.fn(), sendCommand: vi.fn(async (m, p) => { if (p && p.type === 'mousePressed') c.emit('input-event', {}, { type: 'mouseDown' }); }) };
    await b.click('1');
    expect(c.debugger.sendCommand).toHaveBeenCalled();
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(2);
    expect(c.focus).toHaveBeenCalledTimes(1);
    // Their click while a click of the agent's is still under way is theirs all the same.
    page.emit('focus');
    let release;
    c.debugger.sendCommand = vi.fn((m, p) => {
      if (p && p.type === 'mousePressed') c.emit('input-event', {}, { type: 'mouseDown' });
      return p && p.type === 'mouseReleased' ? new Promise((r) => { release = r; }) : Promise.resolve();
    });
    const clicking = b.click('1');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    starts();
    userClicks();
    expect(c.focus).toHaveBeenCalledTimes(2);
    arrives();
    expect(page.focus).toHaveBeenCalledTimes(3);
    release();
    await clicking;
    page.emit('focus');
    page.focus.mockClear();
    c.focus.mockClear();
    c.focus();
    // The pointer moving over a page that is loading is not a click.
    page.emit('focus');
    starts();
    c.emit('input-event', {}, { type: 'mouseMove' });
    arrives();
    expect(c.focus).toHaveBeenCalledTimes(1);
    expect(page.focus).toHaveBeenCalledTimes(2);
    // Their click with no page loading says where they are, and asks for nothing.
    c.emit('input-event', {}, { type: 'mouseDown' });
    expect(c.focus).toHaveBeenCalledTimes(1);
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(2);
    // A press of the agent's that was never heard is not held against the user's next one.
    c.debugger.sendCommand = vi.fn(async () => {});
    await b.click('1');
    await new Promise((r) => setTimeout(r, 350));
    page.emit('focus');
    c.focus.mockClear();
    starts();
    userClicks();
    expect(c.focus).toHaveBeenCalledTimes(1);
  });

  it('lets a tap in the page have it while a page is loading', () => {
    c.focus = vi.fn(() => { c.emit('focus'); });
    for (const type of ['touchStart', 'gestureTapDown', 'pointerDown']) {
      page.emit('focus');
      starts();
      c.emit('input-event', {}, { type });
      arrives();
    }
    expect(c.focus).toHaveBeenCalledTimes(3);
    expect(page.focus).toHaveBeenCalledTimes(3);
  });

  it('hands it back when the page took it just before its load was heard to start', async () => {
    vi.useFakeTimers();
    c.emit('focus');
    vi.advanceTimersByTime(99);
    c.emit('did-start-navigation', nav);
    expect(page.focus).toHaveBeenCalledTimes(1);
    arrives();
    expect(page.focus).toHaveBeenCalledTimes(2);
    // It was not the user going to the browser: the next load is kept out too.
    vi.advanceTimersByTime(500);
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(4);
    // Longer before, it was the user putting it there.
    c.emit('focus');
    vi.advanceTimersByTime(100);
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(4);
    // So was a click of theirs, however close to the load (a link they
    // follow): the view takes the keyboard, then the press reaches the page.
    page.emit('focus');
    c.emit('focus');
    c.emit('input-event', {}, { type: 'mouseDown' });
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(4);
    // And a pick's.
    page.emit('focus');
    c.url = 'http://localhost:3000/';
    c.focus = vi.fn(() => { c.emit('focus'); });
    b.pick().catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(c.focus).toHaveBeenCalledTimes(1);
    page.focus.mockClear();
    c.emit('did-start-navigation', nav);
    await vi.advanceTimersByTimeAsync(0);
    // Once, by the pick as it ends; not for the page that loads.
    expect(page.focus.mock.calls.length).toBeLessThanOrEqual(1);
    c.emit('focus');
    expect(page.focus.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('ends what it kept for a page whose view is replaced', () => {
    const stops = c.listenerCount('did-stop-loading');
    starts();
    expect(c.listenerCount('did-stop-loading')).toBe(stops + 1);
    c.closed = true;
    b.place(bounds);
    expect(f.views).toHaveLength(2);
    expect(c.listenerCount('did-stop-loading')).toBe(stops);
    // The new page: the keyboard going to it now is the user's doing.
    page.focus.mockClear();
    const next = f.views[1].webContents;
    next.emit('focus');
    expect(page.focus).not.toHaveBeenCalled();
    // And where the user was in the old page says nothing of the new one.
    next.closed = true;
    b.place(bounds);
    const third = f.views[2].webContents;
    third.emit('did-start-navigation', nav);
    third.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(1);
  });

  it('does not raise the window over another app', () => {
    f.win.isFocused = () => false;
    loadsByItself();
    expect(page.focus).not.toHaveBeenCalled();
    // Nor was that the user's doing: in front again, it is kept as before.
    f.win.isFocused = () => true;
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(2);
    // The same when the page took it just before its load was heard to start.
    f.win.isFocused = () => false;
    c.emit('focus');
    c.emit('did-start-navigation', nav);
    arrives();
    f.win.isFocused = () => true;
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(4);
  });

  it('lets a pick have it, while a page is still loading too', async () => {
    c.url = 'http://localhost:3000/';
    starts();
    expect(page.focus).toHaveBeenCalledTimes(1);
    page.focus.mockClear();
    const img = { isEmpty: () => false, getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Buffer.from('jpg') };
    c.capturePage = vi.fn(async () => img);
    // The pick puts the keyboard in the page; it ends with it back in La Forge.
    c.focus = vi.fn(() => { c.emit('focus'); });
    c.answer = (code) => { if (code.includes('pagePick')) expect(page.focus).not.toHaveBeenCalled(); return code.includes('pagePick') ? { marks: true } : true; };
    await b.pick();
    expect(c.focus).toHaveBeenCalledTimes(1);
    expect(page.focus).toHaveBeenCalledTimes(1);
  });

  it('keeps a slow page out when the user clicks to pick something while it loads', async () => {
    c.url = 'http://localhost:3000/';
    const img = { isEmpty: () => false, getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Buffer.from('jpg') };
    c.capturePage = vi.fn(async () => img);
    c.focus = vi.fn(() => { c.emit('focus'); });
    let picked;
    c.answer = (code) => (code.includes('pagePick') ? new Promise((res) => { picked = res; }) : true);
    starts();
    const picking = b.pick();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.focus).toHaveBeenCalledTimes(1);
    // Their click on what they pick, and the pick ends with the keyboard in La Forge.
    c.emit('input-event', {}, { type: 'mouseDown' });
    // The second press of a double click lands while the pick's picture is being taken: the pick's still.
    let shot;
    c.capturePage = vi.fn(() => new Promise((res) => { shot = res; }));
    picked({ marks: true });
    await vi.waitFor(() => expect(shot).toBeTypeOf('function'));
    c.emit('input-event', {}, { type: 'mouseDown' });
    shot(img);
    await picking;
    // Or just after the pick is over.
    c.emit('input-event', {}, { type: 'mouseDown' });
    expect(c.focus).toHaveBeenCalledTimes(1);
    const back = page.focus.mock.calls.length;
    // The slow page arrives: still kept out.
    c.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(back + 1);
    // With no page loading, a click straight after a pick is the user's as ever: a link they follow.
    c.emit('did-stop-loading');
    page.emit('focus');
    const before = page.focus.mock.calls.length;
    c.emit('focus');
    c.emit('input-event', {}, { type: 'mouseDown' });
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(before);
  });

  describe('a double click that picks', () => {
    const img = { isEmpty: () => false, getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Buffer.from('jpg') };
    let picked, now;
    // A pick the user's click has just ended, the keyboard back in La Forge.
    const pick = async (answer, afterPress) => {
      c.url = 'http://localhost:3000/';
      c.capturePage = vi.fn(async () => img);
      c.focus = vi.fn(() => { c.emit('focus'); });
      c.answer = (code) => (code.includes('pagePick') ? new Promise((res) => { picked = res; }) : true);
      const picking = b.pick();
      await new Promise((r) => setTimeout(r, 0));
      c.emit('input-event', {}, { type: 'mouseDown' });
      if (afterPress) afterPress();
      picked(answer);
      await picking;
      page.focus.mockClear();
    };
    beforeEach(() => { now = vi.spyOn(Date, 'now'); });
    afterEach(() => { now.mockRestore(); });

    it('tells the page how long to keep the second press from itself', async () => {
      await pick({ element: { tag: 'a' }, marks: false, pressed: true });
      expect(c.scripts.find(x => x.code.includes('pagePick')).code).toContain('"tailMs":500');
    });

    it('hands the keyboard back when the second press takes it, and that press is not the user going to the page', async () => {
      const t0 = 1e12;
      now.mockReturnValue(t0);
      await pick({ element: { tag: 'a' }, marks: false, pressed: true });
      // The press is heard, then the keyboard goes to the browser, or the other way round.
      userClicks();
      expect(page.focus).toHaveBeenCalledTimes(1);
      c.emit('focus');
      c.emit('input-event', {}, { type: 'mouseDown' });
      expect(page.focus).toHaveBeenCalledTimes(2);
      expect(c.focus).toHaveBeenCalledTimes(1);
      // Not in the browser: a page that loads by itself later is kept out.
      now.mockReturnValue(t0 + 5000);
      loadsByItself();
      expect(page.focus).toHaveBeenCalledTimes(4);
    });

    it('counts the half second from the press, not from the end of the pick', async () => {
      const t0 = 1e12;
      now.mockReturnValue(t0);
      // The page answers, and the picture is taken, 200ms after the press.
      await pick({ element: { tag: 'a' }, marks: false, pressed: true }, () => now.mockReturnValue(t0 + 200));
      now.mockReturnValue(t0 + 499);
      userClicks();
      expect(page.focus).toHaveBeenCalledTimes(1);
      // Later, a click in the page is the user's as ever.
      now.mockReturnValue(t0 + 500);
      userClicks();
      expect(page.focus).toHaveBeenCalledTimes(1);
      loadsByItself();
      expect(page.focus).toHaveBeenCalledTimes(1);
    });

    it('leaves a click after a pick no press ended as the user\'s', async () => {
      await pick({ marks: true });
      userClicks();
      loadsByItself();
      expect(page.focus).not.toHaveBeenCalled();
    });

    it('ends with a new pick: a click after that one is the user\'s', async () => {
      await pick({ element: { tag: 'a' }, marks: false, pressed: true });
      // A new pick at once, which a key ends.
      const again = b.pick();
      await new Promise((r) => setTimeout(r, 0));
      picked({ cancelled: true });
      await again;
      page.focus.mockClear();
      userClicks();
      loadsByItself();
      expect(page.focus).not.toHaveBeenCalled();
    });

    it('is not set by a pick that a newer one took over as its click was heard', async () => {
      c.url = 'http://localhost:3000/';
      c.capturePage = vi.fn(async () => img);
      c.focus = vi.fn(() => { c.emit('focus'); });
      const answers = [];
      c.answer = (code) => (code.includes('pagePick') ? new Promise((res) => { answers.push(res); }) : true);
      const first = b.pick();
      await new Promise((r) => setTimeout(r, 0));
      c.emit('input-event', {}, { type: 'mouseDown' });
      // The newer pick starts, and the first one's answer arrives, in the same moment.
      const second = b.pick();
      answers[0]({ element: { tag: 'a' }, marks: false, pressed: true });
      await first;
      await vi.waitFor(() => expect(answers).toHaveLength(2));
      answers[1]({ cancelled: true });
      await second;
      page.focus.mockClear();
      userClicks();
      loadsByItself();
      expect(page.focus).not.toHaveBeenCalled();
    });

    it('leaves the keyboard with a page the user loads straight after the pick', async () => {
      await pick({ element: { tag: 'a' }, marks: false, pressed: true });
      await b.reload();
      expect(page.focus).not.toHaveBeenCalled();
    });
  });

  it('ends a pick quietly after the window has closed', async () => {
    c.url = 'http://localhost:3000/';
    c.focus = vi.fn();
    c.answer = (code) => (code.includes('pagePick') ? new Promise(() => {}) : true);
    const picking = b.pick();
    await new Promise((r) => setTimeout(r, 0));
    Object.defineProperty(f.win, 'webContents', { get() { throw new Error('Object has been destroyed'); } });
    page.isDestroyed = () => true;
    await b.cancelPick();
    await expect(picking).resolves.toEqual({ cancelled: true });
    expect(page.focus).not.toHaveBeenCalled();
  });

  it('tells the agent\'s press from the user\'s without the debugger, and never takes a tap for the agent\'s', async () => {
    await b.open('localhost:3000', { keepKeyboard: true });
    page.emit('focus');
    page.focus.mockClear();
    c.focus = vi.fn(() => { c.emit('focus'); });
    // No debugger: the press goes in as an input event, and is heard the same.
    c.debugger = null;
    c.sendInputEvent = vi.fn((e) => { if (e.type === 'mouseDown') c.emit('input-event', {}, { type: 'mouseDown' }); });
    await b.click('1');
    expect(c.sendInputEvent).toHaveBeenCalled();
    loadsByItself();
    expect(page.focus).toHaveBeenCalledTimes(2);
    expect(c.focus).not.toHaveBeenCalled();
    // A press of the agent's still to be heard, and the user taps: theirs.
    page.emit('focus');
    c.sendInputEvent = vi.fn();
    const clicking = b.click('1');
    await vi.waitFor(() => expect(c.sendInputEvent).toHaveBeenCalled());
    starts();
    c.emit('input-event', {}, { type: 'touchStart' });
    expect(c.focus).toHaveBeenCalledTimes(1);
    arrives();
    await clicking;
  });

  it('keeps a page out that loads during a pick, which it ends', async () => {
    c.url = 'http://localhost:3000/';
    const img = { isEmpty: () => false, getSize: () => ({ width: 800, height: 600 }), toJPEG: () => Buffer.from('jpg') };
    c.capturePage = vi.fn(async () => img);
    c.focus = vi.fn(() => { c.emit('focus'); });
    c.isFocused = () => true;
    let picked;
    c.answer = (code) => (code.includes('pagePick') ? new Promise((res) => { picked = res; }) : true);
    const picking = b.pick();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.focus).toHaveBeenCalledTimes(1);
    expect(page.focus).not.toHaveBeenCalled();
    // The page moves on by itself: the pick is over, and the page that arrives does not take the keyboard.
    c.emit('did-start-navigation', nav);
    await expect(picking).resolves.toEqual({ cancelled: true });
    c.isFocused = () => false;
    const back = page.focus.mock.calls.length;
    c.emit('focus');
    expect(page.focus).toHaveBeenCalledTimes(back + 1);
    picked({ cancelled: true });
  });

  it('keeps nothing when the page cannot say who has the keyboard', () => {
    c.isFocused = () => { throw new Error('Object has been destroyed'); };
    expect(() => loadsByItself()).not.toThrow();
    expect(page.focus).not.toHaveBeenCalled();
  });

  it('stops listening to La Forge\'s page when it is closed, and to a load of the user\'s', () => {
    expect(page.listenerCount('focus')).toBe(1);
    const stops = c.listenerCount('did-stop-loading');
    c.reload = vi.fn(() => { c.emit('did-start-navigation', nav); });
    b.reload();
    expect(c.listenerCount('did-stop-loading')).toBe(stops + 1);
    b.destroy();
    expect(page.listenerCount('focus')).toBe(0);
    expect(c.listenerCount('did-stop-loading')).toBe(stops);
  });

  it('closes after its window has: a closed window no longer answers', () => {
    const stops = c.listenerCount('did-stop-loading');
    starts();
    expect(c.listenerCount('did-stop-loading')).toBe(stops + 1);
    Object.defineProperty(f.win, 'webContents', { get() { throw new Error('Object has been destroyed'); } });
    f.win.isFocused = () => { throw new Error('Object has been destroyed'); };
    expect(() => c.emit('focus')).not.toThrow();
    expect(() => b.destroy()).not.toThrow();
    expect(page.listenerCount('focus')).toBe(0);
    expect(c.closed).toBe(true);
    // What it kept for the page that was loading ends with it.
    expect(c.listenerCount('did-stop-loading')).toBe(stops);
  });
});
