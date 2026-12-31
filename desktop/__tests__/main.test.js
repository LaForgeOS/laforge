// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const Module = require('module');

// The tests' own folders, gone when they are done.
const folders = [];
const tempDir = () => { folders.push(fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-main-test-'))); return folders.at(-1); };
afterAll(() => { for (const d of folders) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* still in use on Windows */ } } });

/* main.js, run against a stand-in for Electron: enough of it to start the
   app, open its window and answer the page. */
/* `updater` stands in for electron-updater's autoUpdater, in a build that
   says it may update itself (package.json's autoUpdate, set when signing). */
/* `modules` stands in for main.js's own files, by the name it asks for
   them ('./computer-host'). */
/* `userData` is the data folder to start with (a second start of the same
   app); `displays` the screens that are connected, the first the primary. */
function startApp({ platform = process.platform, packaged = false, switches = null, updater = null, modules = {}, userData = tempDir(), displays = null, store = false } = {}) {
  const windows = [];
  let nextId = 1;
  class FakeContents extends EventEmitter {
    constructor() { super(); this.id = nextId++; this.mainFrame = { url: 'nice://app/app/' }; this.sent = []; this.session = { addWordToSpellCheckerDictionary: vi.fn(), flushStorageData: vi.fn() }; }
    replaceMisspelling = vi.fn();
    reload = vi.fn();
    setWindowOpenHandler(fn) { this.openWindow = fn; }
    send(...a) { this.sent.push(a); }
    isDestroyed() { return false; }
    executeJavaScript = vi.fn(async () => undefined);
    getZoomFactor() { return 1; }
  }
  class FakeWindow extends EventEmitter {
    constructor(opts) {
      super(); this.opts = opts; this.webContents = new FakeContents(); this.destroyed = false; this.visible = opts.show !== false; this.fullScreen = false; windows.push(this);
      // Where it stands when not maximized; Electron centres one given no x and y.
      this.normal = { x: opts.x == null ? 120 : opts.x, y: opts.y == null ? 50 : opts.y, width: opts.width, height: opts.height };
      this.maximized = false;
    }
    static getAllWindows() { return windows.filter(w => !w.destroyed); }
    static fromWebContents(wc) { return windows.find(w => w.webContents === wc) || null; }
    loadURL = vi.fn();
    show = vi.fn(() => { this.visible = true; });
    focus = vi.fn();
    hide = vi.fn(() => { this.visible = false; });
    showInactive = vi.fn();
    restore = vi.fn();
    setBounds(b) { if (b && this.normal) { Object.assign(this.normal, b); this.emit('resize'); this.emit('move'); } }
    getNormalBounds() { return { ...this.normal }; }
    isMaximized() { return this.maximized; }
    maximize = vi.fn(() => { this.maximized = true; this.emit('maximize'); });
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    isMinimized() { return false; }
    isVisible() { return this.visible; }
    isFullScreen() { return this.fullScreen; }
    // As macOS does it: the window says it has left full screen a moment later.
    setFullScreen(on) { setImmediate(() => { this.fullScreen = on; this.emit(on ? 'enter-full-screen' : 'leave-full-screen'); }); }
    isDestroyed() { return this.destroyed; }
    // As Electron does it: 'close' first, which a listener can refuse.
    close() {
      const e = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      this.emit('close', e);
      if (!e.defaultPrevented) this.destroy();
      return !e.defaultPrevented;
    }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const app = new EventEmitter();
  let ready;
  Object.assign(app, {
    isPackaged: packaged,
    setName() {}, getName: () => 'nice-spaceship-desktop', getVersion: () => '9.9.9',
    setPath() {}, getPath: (n) => (n === 'userData' ? userData : os.tmpdir()),
    setAboutPanelOptions() {}, showAboutPanel: vi.fn(), setAppUserModelId: vi.fn(),
    requestSingleInstanceLock: () => true,
    commandLine: { hasSwitch: (s) => (switches ? switches.includes(s) : true), appendSwitch() {}, getSwitchValue: () => '' },
    whenReady: () => new Promise((r) => { ready = r; }),
    isReady: () => true,
    quit: vi.fn(), exit: vi.fn(), focus: vi.fn(),
    setAsDefaultProtocolClient: vi.fn(() => true),
  });
  const handlers = new Map();
  const dialog = { showMessageBox: vi.fn(async () => ({ response: 1 })), showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) };
  const trays = [];
  // Every menu opened with popup(), as its template.
  const popups = [];
  // The session's two permission handlers, as Chromium would call them.
  const guards = {};
  const electron = {
    app, dialog,
    BrowserWindow: FakeWindow,
    WebContentsView: class {},
    Tray: class extends EventEmitter { constructor() { super(); trays.push(this); } setToolTip() {} setContextMenu(m) { this.menu = m; } },
    Menu: { buildFromTemplate: (t) => Object.assign([...t], { popup: (o) => popups.push({ template: t, options: o }) }), setApplicationMenu: vi.fn() },
    clipboard: { writeText: vi.fn() },
    nativeImage: { createFromPath: () => ({ setTemplateImage() {}, resize() { return this; } }) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    session: { defaultSession: { setPermissionRequestHandler: (fn) => { guards.request = fn; }, setPermissionCheckHandler: (fn) => { guards.check = fn; }, webRequest: { onHeadersReceived() {} } } },
    shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() },
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on() {} },
    safeStorage: { isEncryptionAvailable: () => false },
    desktopCapturer: { getSources: async () => [] },
    screen: (() => {
      const all = displays || [{ id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 0, width: 1440, height: 860 }, scaleFactor: 2 }];
      return { getPrimaryDisplay: () => all[0], getAllDisplays: () => all };
    })(),
    globalShortcut: { register: () => true, unregister() {}, unregisterAll() {} },
    systemPreferences: { getMediaAccessStatus: () => 'granted', isTrustedAccessibilityClient: () => false },
    powerMonitor: new EventEmitter(),
  };
  const load = Module._load;
  const mainPath = require.resolve('../main.js');
  delete require.cache[mainPath];
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform });
  const realPackage = require('../package.json');
  Module._load = function (request, ...rest) {
    if (request === 'electron') return electron;
    if (updater && request === 'electron-updater') return { autoUpdater: updater };
    if (updater && request === './package.json') return { ...realPackage, autoUpdate: true };
    if (Object.prototype.hasOwnProperty.call(modules, request)) return modules[request];
    return load.call(this, request, ...rest);
  };
  // The built app reads its web files from beside itself.
  const hadResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
  if (packaged) Object.defineProperty(process, 'resourcesPath', { value: userData, configurable: true });
  // `store`: the copy installed from the Microsoft Store, as Electron says.
  if (store) process.windowsStore = true;
  let exported;
  try { exported = require('../main.js'); } finally {
    Module._load = load;
    delete process.windowsStore;
    if (packaged) { if (hadResources) Object.defineProperty(process, 'resourcesPath', hadResources); else delete process.resourcesPath; }
  }
  const restore = () => Object.defineProperty(process, 'platform', realPlatform);
  const main = () => FakeWindow.getAllWindows().filter(w => w.opts && w.opts.title === 'LaForge');
  /** As the page calls: its main frame, on nice://app/app/. */
  const invoke = (channel, ...args) => {
    const sender = main()[0].webContents;
    return handlers.get(channel)({ sender, senderFrame: sender.mainFrame }, ...args);
  };
  return { app, electron, dialog, handlers, windows, trays, popups, guards, FakeWindow, main, invoke, restore, userData, exported, ready: async () => { ready(); await new Promise(r => setImmediate(r)); } };
}

describe('the main process', () => {
  let t;
  beforeEach(() => { if (t) t.restore(); t = null; });

  it('restricts Control to the visible app frame and revokes Codex consent on reload and close', async () => {
    const close = vi.fn(), list = vi.fn(async () => ({ threads: [] }));
    const createCodexHost = vi.fn(() => ({ close, list }));
    t = startApp({ platform: 'darwin', modules: { './codex-host': { createCodexHost } } });
    await t.ready();
    const win = t.main()[0], sender = win.webContents;
    win.show();
    for (const op of ['list', 'read', 'send', 'stop', 'close']) {
      const frame = { sender, senderFrame: { url: sender.mainFrame.url } };
      expect((await t.handlers.get('codex:' + op)(frame)).ok).toBe(false);
    }
    expect(createCodexHost).not.toHaveBeenCalled();
    expect((await t.invoke('codex:list')).ok).toBe(true);
    sender.emit('did-navigate');
    expect(close).toHaveBeenCalledOnce();
    expect((await t.invoke('codex:list')).ok).toBe(true);
    expect(createCodexHost).toHaveBeenCalledTimes(2);
    win.close();
    expect(close).toHaveBeenCalledTimes(2);
    expect(sender.sent).toContainEqual(['codex:closed']);
    expect((await t.invoke('codex:list')).ok).toBe(false);
    expect(list).toHaveBeenCalledTimes(2);
    t.restore();
  });

  it('limits Google sign-in to the Mac app page and cancels it on reload and quit', async () => {
    const start = vi.fn(async () => 'test-code'), cancel = vi.fn();
    const createMacSignIn = vi.fn(() => ({ start, cancel }));
    t = startApp({ platform: 'darwin', packaged: true, switches: [], modules: { './mac-sign-in': { createMacSignIn } } });
    await t.ready();
    expect(createMacSignIn).toHaveBeenCalledWith(path.join(t.userData, 'laforge-sign-in'));
    const sender = t.main()[0].webContents;
    const badFrame = { sender, senderFrame: { url: sender.mainFrame.url } };
    const channel = 'desktop:google-sign-in';
    expect((await t.handlers.get(channel)(badFrame, 'test-request')).ok).toBe(false);
    expect(start).not.toHaveBeenCalled();
    expect(await t.invoke(channel, 'test-request')).toEqual({ ok: true, value: 'test-code' });
    expect(start).toHaveBeenCalledExactlyOnceWith('test-request');
    sender.emit('did-navigate');
    expect(cancel).toHaveBeenCalledOnce();
    t.app.emit('before-quit');
    expect(cancel).toHaveBeenCalledTimes(2);
    t.restore();
  });

  it('does not register the Mac sign-in helper on Windows', async () => {
    t = startApp({ platform: 'win32' });
    await t.ready();
    expect(t.handlers.has('desktop:google-sign-in')).toBe(false);
    t.restore();
  });

  it('opens one window when it starts', async () => {
    t = startApp();
    await t.ready();
    expect(t.main()).toHaveLength(1);
    t.restore();
  });

  // Left to the browser, a chat reached the disk a minute or two later, and
  // a crash or a lost battery took it.
  it('writes what the page keeps to disk every few seconds, and when the window or the computer is left', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      t = startApp({ platform: 'darwin' });
      await t.ready();
      const win = t.main()[0];
      const flush = win.webContents.session.flushStorageData;
      expect(flush).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60000);
      expect(flush.mock.calls.length).toBeGreaterThanOrEqual(4);
      for (const [from, event] of [[win, 'blur'], [win, 'hide'], [win, 'session-end'], [t.electron.powerMonitor, 'suspend'], [t.electron.powerMonitor, 'lock-screen']]) {
        flush.mockClear();
        from.emit(event);
        expect(flush, event).toHaveBeenCalledTimes(1);
      }
      // Closed for good, it asks no more of a page that is gone.
      win.destroy();
      flush.mockClear();
      vi.advanceTimersByTime(60000);
      t.electron.powerMonitor.emit('suspend');
      expect(flush).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); t.restore(); }
  });

  it('opens the window again from the Dock, also when another window of the app (computer control\'s bar) is still there', async () => {
    t = startApp({ platform: 'darwin' });
    await t.ready();
    // Some other window of the app's, as the bar is.
    new t.FakeWindow({ title: 'bar' });
    // The window is gone altogether (on a Mac its close button only puts it away).
    t.main()[0].destroy();
    expect(t.main()).toHaveLength(0);
    t.app.emit('activate');
    expect(t.main()).toHaveLength(1);
    // And not a second one while it is open.
    t.app.emit('activate');
    expect(t.main()).toHaveLength(1);
    t.restore();
  });

  it('opens the window again when LaForge is started a second time with its window closed', async () => {
    t = startApp({ platform: 'darwin' });
    await t.ready();
    t.main()[0].destroy();
    t.app.emit('second-instance');
    expect(t.main()).toHaveLength(1);
    // With the window open, it comes forward instead.
    t.app.emit('second-instance');
    expect(t.main()).toHaveLength(1);
    expect(t.main()[0].focus).toHaveBeenCalled();
    t.restore();
  });

  it('leaves at once when the built app is started with a debugging switch, and not otherwise', () => {
    t = startApp({ packaged: true, switches: ['remote-debugging-port'] });
    expect(t.app.exit).toHaveBeenCalledWith(1);
    t.restore();
    // A switch that names a program for the app to start as its own child.
    for (const s of ['gpu-launcher', 'browser-subprocess-path']) {
      t = startApp({ packaged: true, switches: ['user-data-dir', s] });
      expect(t.app.exit).toHaveBeenCalledWith(1);
      t.restore();
    }
    t = startApp({ packaged: true, switches: ['user-data-dir'] });
    expect(t.app.exit).not.toHaveBeenCalled();
    t.restore();
    // The development app is driven this way by its own tests.
    t = startApp({ packaged: false, switches: ['remote-debugging-port', 'inspect'] });
    expect(t.app.exit).not.toHaveBeenCalled();
    t.restore();
  });

  it('answers only its own page: another frame or another address gets EFORBIDDEN', async () => {
    t = startApp();
    await t.ready();
    const sender = t.main()[0].webContents;
    const call = t.handlers.get('code:workspace');
    expect(await call({ sender, senderFrame: sender.mainFrame })).toEqual({ ok: true, value: null });
    expect(await call({ sender, senderFrame: { url: 'nice://app/app/' } })).toMatchObject({ ok: false, error: { code: 'EFORBIDDEN' } });
    sender.mainFrame.url = 'https://example.com/';
    expect(await call({ sender, senderFrame: sender.mainFrame })).toMatchObject({ ok: false, error: { code: 'EFORBIDDEN' } });
    t.restore();
  });

  it('gives its own page the microphone, notifications and writing to the clipboard, and nothing else', async () => {
    t = startApp();
    await t.ready();
    const PAGE = 'nice://app/app/';
    const asked = (permission, details = {}) => {
      let said;
      t.guards.request(null, permission, (yes) => { said = yes; }, { requestingUrl: PAGE, isMainFrame: true, ...details });
      return said;
    };
    const has = (permission, origin = 'nice://app/', details = {}) => t.guards.check(null, permission, origin, { requestingUrl: PAGE, isMainFrame: true, ...details });
    expect(asked('media', { mediaTypes: ['audio'] })).toBe(true);
    expect(has('media', 'nice://app/', { mediaType: 'audio' })).toBe(true);
    for (const p of ['notifications', 'clipboard-sanitized-write']) {
      expect(asked(p), p).toBe(true);
      expect(has(p), p).toBe(true);
    }
    // The camera, alone, with the microphone, or when it isn't said which.
    for (const mediaTypes of [['video'], ['audio', 'video'], [], undefined]) expect(asked('media', { mediaTypes }), String(mediaTypes)).toBe(false);
    expect(has('media', 'nice://app/', { mediaType: 'video' })).toBe(false);
    for (const p of ['geolocation', 'clipboard-read', 'display-capture', 'midi', 'midiSysex', 'openExternal', 'fullscreen', 'pointerLock', 'hid', 'serial', 'usb', 'unknown']) {
      expect(asked(p), p).toBe(false);
      expect(has(p), p).toBe(false);
    }
    // A frame in the page (a preview), and any other page.
    for (const p of ['notifications', 'clipboard-sanitized-write']) {
      expect(asked(p, { isMainFrame: false }), p).toBe(false);
      expect(has(p, 'nice://app/', { isMainFrame: false }), p).toBe(false);
      for (const url of ['https://example.com/', 'file:///x.html', 'nice://app/public/x.html', '']) {
        expect(asked(p, { requestingUrl: url }), url).toBe(false);
      }
      expect(has(p, 'https://example.com', { requestingUrl: 'https://example.com/' })).toBe(false);
    }
    t.restore();
  });

  it('never leaves its own page or opens a window: web links go to the browser, others nowhere', async () => {
    t = startApp();
    await t.ready();
    const contents = t.main()[0].webContents;
    const { openExternal } = t.electron.shell;
    const goes = (url) => {
      const e = { preventDefault: vi.fn() };
      contents.emit('will-navigate', e, url);
      return e.preventDefault.mock.calls.length === 0;
    };
    expect(goes('nice://app/app/#/code')).toBe(true);
    expect(openExternal).not.toHaveBeenCalled();
    for (const url of ['https://example.com/a', 'http://localhost:3000/', 'mailto:a@example.com', 'tel:+15550100']) {
      openExternal.mockClear();
      expect(goes(url), url).toBe(false);
      expect(openExternal, url).toHaveBeenCalledWith(url);
      openExternal.mockClear();
      expect(contents.openWindow({ url }), url).toEqual({ action: 'deny' });
      expect(openExternal, url).toHaveBeenCalledWith(url);
    }
    openExternal.mockClear();
    for (const url of ['file:///etc/passwd', 'smb://server/share', 'javascript:alert(1)', 'data:text/html,x', 'vscode://file/x', 'ms-msdt:/id', 'nice://application/']) {
      expect(goes(url), url).toBe(false);
      expect(contents.openWindow({ url }), url).toEqual({ action: 'deny' });
    }
    expect(openExternal).not.toHaveBeenCalled();
    t.restore();
  });

  it('says the open folder is gone, in one sentence, on every call that needs it', async () => {
    t = startApp();
    await t.ready();
    // Not made a real path here: the temp folder is a link on a Mac and a
    // short name on Windows (C:\\Users\\RUNNER~1), and the workspace keeps the
    // real, long one. Its root is taken from what the app answers.
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-main-folder-'));
    const dir = path.join(base, 'my-project');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
    try {
      t.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [dir] });
      const opened = (await t.invoke('code:open-folder')).value;
      expect(opened.name).toBe('my-project');
      expect((await t.invoke('code:list', '.')).ok).toBe(true);

      // Renamed in the Finder while it is open here.
      fs.renameSync(dir, path.join(base, 'renamed'));
      const gone = { ok: false, error: { code: 'EFOLDERGONE', message: 'my-project is not there any more. It may have been moved, renamed or deleted. Open it again from where it is now.' } };
      expect(await t.invoke('code:list', '.')).toEqual(gone);
      expect(await t.invoke('code:read', 'a.txt')).toEqual(gone);
      expect(await t.invoke('code:write', 'b.txt', 'x')).toEqual(gone);
      expect(await t.invoke('code:edit', 'a.txt', 'hello', 'bye')).toEqual(gone);
      expect(await t.invoke('code:search', 'hello')).toEqual(gone);
      expect(await t.invoke('code:run', 'echo hi')).toEqual(gone);
      // A terminal says why it cannot start, in place of a shell that ends at once.
      expect(await t.invoke('term:open', { cols: 80, rows: 24 })).toEqual(gone);
      // The window still knows which folder it had open.
      expect((await t.invoke('code:workspace')).value).toEqual(opened);

      // Back where it was, it works again.
      fs.renameSync(path.join(base, 'renamed'), dir);
      expect((await t.invoke('code:read', 'a.txt')).ok).toBe(true);
    } finally {
      t.main()[0].destroy();
      fs.rmSync(base, { recursive: true, force: true });
    }
    t.restore();
  });

  describe('work asked for just before the page goes or the folder changes', () => {
    // The window's folder is looked at before each call (is it still
    // there?), and that takes a moment in which the page can reload.
    let base;
    const openFolder = async (name) => {
      const dir = path.join(base, name);
      fs.mkdirSync(dir);
      t.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [dir] });
      expect((await t.invoke('code:open-folder')).ok).toBe(true);
      return dir;
    };
    const stopped = { ok: false, error: { code: 'ESTOPPED', message: 'Stopped: the page reloaded or the folder changed.' } };
    beforeEach(() => { base = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-main-race-')); });
    afterEach(() => {
      for (const w of t ? t.main() : []) w.destroy();
      fs.rmSync(base, { recursive: true, force: true });
    });

    it('does not start a command or a search after the reload', async () => {
      t = startApp();
      await t.ready();
      const dir = await openFolder('proj');
      fs.writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
      const contents = t.main()[0].webContents;
      const run = t.invoke('code:run', 'echo ran > marker.txt');
      const search = t.invoke('code:search', 'hello');
      // Cmd+R straight after.
      contents.emit('did-navigate');
      expect(await run).toEqual(stopped);
      expect(await search).toEqual(stopped);
      expect(fs.existsSync(path.join(dir, 'marker.txt'))).toBe(false);
      // The page that loads next works in the folder as before.
      expect((await t.invoke('code:search', 'hello')).ok).toBe(true);
      t.restore();
    });

    it('does not open a terminal after the reload, where nothing would end it', async () => {
      const opened = [];
      const ptyHost = { open: (owner, o) => { opened.push(o.cwd); return { id: opened.length, shell: 'zsh' }; }, write() {}, resize() {}, kill() {}, killAll() {}, count: () => 0 };
      t = startApp({ modules: { './pty-host': { createPtyHost: () => ptyHost } } });
      await t.ready();
      await openFolder('proj');
      const asked = t.invoke('term:open', { cols: 80, rows: 24 });
      t.main()[0].webContents.emit('did-navigate');
      expect(await asked).toEqual(stopped);
      expect(opened).toEqual([]);
      expect((await t.invoke('term:open', { cols: 80, rows: 24 })).ok).toBe(true);
      expect(opened).toHaveLength(1);
      t.restore();
    });

    it('does not start in the old folder once another one is open', async () => {
      const opened = [];
      const ptyHost = { open: (owner, o) => { opened.push(o.cwd); return { id: opened.length, shell: 'zsh' }; }, write() {}, resize() {}, kill() {}, killAll() {}, count: () => 0 };
      t = startApp({ modules: { './pty-host': { createPtyHost: () => ptyHost } } });
      await t.ready();
      const old = await openFolder('old');
      // The look at the old folder takes until the new one is open.
      const { Workspace } = require('../code-host.js');
      let look;
      const looking = new Promise((r) => { look = r; });
      const gone = vi.spyOn(Workspace.prototype, 'gone').mockImplementation(async () => { await looking; return false; });
      try {
        const run = t.invoke('code:run', 'echo ran > marker.txt');
        const term = t.invoke('term:open', { cols: 80, rows: 24 });
        await openFolder('new');
        look();
        expect(await run).toEqual(stopped);
        expect(await term).toEqual(stopped);
        expect(fs.existsSync(path.join(old, 'marker.txt'))).toBe(false);
        expect(opened).toEqual([]);
      } finally {
        gone.mockRestore();
      }
      t.restore();
    });
  });

  it('still says no folder is open when none is', async () => {
    t = startApp();
    await t.ready();
    for (const [channel, ...args] of [['code:list', '.'], ['code:read', 'a.txt'], ['code:run', 'echo hi'], ['term:open', {}], ['code:kill', 1]]) {
      expect(await t.invoke(channel, ...args), channel).toMatchObject({ ok: false, error: { code: 'ENOWORKSPACE' } });
    }
    t.restore();
  });

  it('asks before turning computer control on, and leaves it off when the user says no', async () => {
    t = startApp();
    await t.ready();
    const r = await t.invoke('computer:set-enabled', true);
    if (r.ok) {
      expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(1);
      expect(r.value.enabled).toBe(false);
    } else {
      // A machine without the helper built: there is nothing to turn on.
      expect(r.error.code).toBe('EUNSUPPORTED');
    }
    t.restore();
  });

  it('fills in its version and the computer\'s in a report of a problem', async () => {
    process.getSystemVersion = () => '10.0.26100';   // Electron's own
    try {
      t = startApp({ platform: 'win32' });
      await t.ready();
      const menu = t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0];
      menu.flatMap(m => m.submenu || []).find(i => i.label === 'Report a Problem…').click();
      expect(t.electron.shell.openExternal).toHaveBeenCalledWith('mailto:hello@laforgeos.com?subject=LaForge%209.9.9%20on%20Windows%2010.0.26100');
    } finally {
      delete process.getSystemVersion;
    }
  });

  it('leaves updates and laforge:// links to the Microsoft Store in the copy from it', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ tag_name: 'desktop-v99.0.0' }) }));
    try {
      t = startApp({ platform: 'win32', packaged: true, store: true });
      await t.ready();
      // Its package declares the links; it registers none itself.
      expect(t.app.setAsDefaultProtocolClient).not.toHaveBeenCalled();
      // No banner, and GitHub isn't asked.
      expect((await t.invoke('desktop:latest-release')).value).toBeNull();
      const menu = t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0];
      menu.flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…').click();
      await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalled());
      expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'The Microsoft Store keeps LaForge up to date', buttons: ['OK'] });
      expect(globalThis.fetch).not.toHaveBeenCalled();
      t.restore(); t = null;
      // The installer's copy registers them, and shows the banner.
      t = startApp({ platform: 'win32', packaged: true });
      await t.ready();
      expect(t.app.setAsDefaultProtocolClient).toHaveBeenCalledWith('laforge');
      expect((await t.invoke('desktop:latest-release')).value).toMatchObject({ latest: '99.0.0', newer: true });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('asks GitHub afresh when Check for Updates is chosen, not the answer kept for the banner', async () => {
    const realFetch = globalThis.fetch;
    const tags = ['desktop-v9.9.9', 'desktop-v9.9.10'];
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ tag_name: tags.shift() }) }));
    try {
      for (const platform of ['darwin', 'win32']) {
        tags.splice(0, tags.length, 'desktop-v9.9.9', 'desktop-v9.9.10');
        globalThis.fetch.mockClear();
        t = startApp({ platform });
        await t.ready();
        // The page's banner asked a moment ago: nothing newer then.
        expect((await t.invoke('desktop:latest-release')).value).toMatchObject({ latest: '9.9.9', newer: false });
        // 9.9.10 comes out, and the person chooses Check for Updates.
        const menu = t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0];
        const item = menu.flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…');
        item.click();
        await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalled());
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);
        expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'LaForge 9.9.10 is out', buttons: ['Download', 'Later'] });
        // The banner learns of it too, without another ask.
        expect((await t.invoke('desktop:latest-release')).value).toMatchObject({ latest: '9.9.10', newer: true });
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);
        t.restore(); t = null;
      }
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('makes way for an update that macOS is putting in, and only then', async () => {
    // The updater's timers are not this test's.
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      const real = require('../auto-update.js');
      const userData = tempDir();
      const note = path.join(userData, 'update-ready.json');
      const asked = [], opened = [];
      let installer = '';
      const modules = { './auto-update': { ...real, createPendingInstall: (o) => {
        asked.push(o);
        return real.createPendingInstall({ ...o, find: () => ({ stdout: installer }), start: (...a) => { opened.push(a); return { pid: 1, on() {}, unref() {} }; } });
      } } };
      const start = (o = {}) => {
        const updater = new EventEmitter();
        updater.checkForUpdates = vi.fn(async () => null);
        t = startApp({ platform: 'darwin', packaged: true, switches: [], updater, modules, userData, ...o });
        return updater;
      };

      // Ready, then refused by macOS: nothing is left of it.
      let updater = start();
      await t.ready();
      updater.emit('update-downloaded', { version: '10.0.0' });
      expect(JSON.parse(fs.readFileSync(note, 'utf8'))).toEqual({ version: '10.0.0' });
      updater.emit('error', new Error('refused'));
      expect(fs.existsSync(note)).toBe(false);
      expect(t.app.exit).not.toHaveBeenCalled();
      t.restore();

      // Ready, quit, and opened while the installer is at work: it leaves.
      updater = start();
      await t.ready();
      updater.emit('update-downloaded', { version: '10.0.0' });
      t.restore();
      installer = '4242\n';
      start();
      expect(t.app.exit).toHaveBeenCalledWith(0);
      expect(opened).toHaveLength(1);
      // It is this very app that is opened again, not its program file.
      expect(opened[0][1].slice(-2)).toEqual(['225', '4242']);
      expect(opened[0][2].env.LAFORGE_APP).toBe(path.resolve(process.execPath, '..', '..', '..'));
      expect(asked.at(-1)).toMatchObject({ version: '9.9.9', bundleId: 'com.laforgeos.desktop' });
      t.restore();

      // The installer has ended: it starts.
      installer = '';
      start();
      expect(t.app.exit).not.toHaveBeenCalled();
      t.restore();

      // Copies that don't update themselves never look.
      const times = asked.length;
      for (const o of [{ platform: 'win32' }, { packaged: false }, { updater: null }]) { start(o); expect(t.app.exit).not.toHaveBeenCalled(); t.restore(); }
      expect(asked).toHaveLength(times);
      t = null;
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes Restart back and offers the download when macOS refuses an update', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
    // The updater's timers (first check, every six hours) are not this test's.
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      const updater = new EventEmitter();
      updater.checkForUpdates = vi.fn(async () => null);
      updater.quitAndInstall = vi.fn();
      t = startApp({ platform: 'darwin', packaged: true, switches: [], updater });
      await t.ready();
      const page = t.main()[0].webContents;
      const menu = t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0];
      const checkItem = menu.flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…');

      // 10.0.0 downloads: the page is told it is ready, and Restart installs.
      updater.emit('update-available', { version: '10.0.0' });
      updater.emit('update-downloaded', { version: '10.0.0' });
      expect(page.sent).toContainEqual(['desktop:update-ready', { current: '9.9.9', latest: '10.0.0' }]);
      expect((await t.invoke('desktop:latest-release')).value).toMatchObject({ latest: '10.0.0', ready: true, auto: true });

      // macOS turns it away.
      updater.emit('error', new Error('Cannot update while running on a read-only volume.'));
      const refused = { current: '9.9.9', latest: '10.0.0', newer: true, url: 'https://laforgeos.com/download' };
      expect(page.sent).toContainEqual(['desktop:update-refused', refused]);
      // The page's own asks get the Download answer, with nothing that says "ready" or "wait".
      expect((await t.invoke('desktop:latest-release')).value).toEqual(refused);
      // Restart, from a banner drawn before: nothing to install, and it says so.
      expect((await t.invoke('desktop:install-update')).value).toBe(false);
      expect(updater.quitAndInstall).not.toHaveBeenCalled();

      // Check for Updates: out, with Download, even with GitHub out of reach.
      t.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
      checkItem.click();
      await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalled());
      expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'LaForge 10.0.0 is out', buttons: ['Download', 'Later'], cancelId: 1 });
      await vi.waitFor(() => expect(t.electron.shell.openExternal).toHaveBeenCalledWith('https://laforgeos.com/download'));
      // It did not ask the updater again, to be refused again.
      expect(updater.checkForUpdates).not.toHaveBeenCalled();
      t.restore(); t = null;
    } finally {
      vi.useRealTimers();
      globalThis.fetch = realFetch;
    }
  });

  it('says what there is when Restart in the dialog has nothing to install any more', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      const updater = new EventEmitter();
      updater.checkForUpdates = vi.fn(async () => null);
      updater.quitAndInstall = vi.fn();
      t = startApp({ platform: 'darwin', packaged: true, switches: [], updater });
      await t.ready();
      const menu = t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0];
      const checkItem = menu.flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…');
      updater.emit('update-available', { version: '10.0.0' });
      updater.emit('update-downloaded', { version: '10.0.0' });
      // The dialog says ready. While it is open macOS refuses; then Restart is chosen.
      t.dialog.showMessageBox.mockImplementationOnce(async () => {
        updater.emit('error', new Error('Code signature did not pass validation'));
        return { response: 0 };
      });
      checkItem.click();
      await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(2));
      expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'LaForge 10.0.0 is ready', buttons: ['Restart', 'Later'] });
      expect(t.dialog.showMessageBox.mock.calls[1][1]).toMatchObject({ message: 'LaForge 10.0.0 is out', buttons: ['Download', 'Later'] });
      expect(updater.quitAndInstall).not.toHaveBeenCalled();
      t.restore(); t = null;
    } finally {
      vi.useRealTimers();
      globalThis.fetch = realFetch;
    }
  });

  it('says in the ready dialog when GitHub knows a still newer release, and not otherwise', async () => {
    const realFetch = globalThis.fetch;
    const tags = [];
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ tag_name: tags.shift() }) }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      const updater = new EventEmitter();
      updater.checkForUpdates = vi.fn(async () => null);
      updater.quitAndInstall = vi.fn();
      t = startApp({ platform: 'darwin', packaged: true, switches: [], updater });
      await t.ready();
      const item = t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0].flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…');
      updater.emit('update-available', { version: '10.0.0' });
      updater.emit('update-downloaded', { version: '10.0.0' });
      // GitHub's newest is the one that is ready.
      tags.push('desktop-v10.0.0');
      item.click();
      await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(1));
      expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'LaForge 10.0.0 is ready', buttons: ['Restart', 'Later'] });
      expect(t.dialog.showMessageBox.mock.calls[0][1].detail).not.toContain('has come out since');
      // 10.1.0 comes out while 10.0.0 waits for its restart.
      tags.push('desktop-v10.1.0');
      item.click();
      await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(2));
      expect(t.dialog.showMessageBox.mock.calls[1][1]).toMatchObject({ message: 'LaForge 10.0.0 is ready', buttons: ['Restart', 'Later'] });
      expect(t.dialog.showMessageBox.mock.calls[1][1].detail).toContain('LaForge 10.1.0 has come out since');
      // The updater itself was not asked again: a second download would undo the first.
      expect(updater.checkForUpdates).not.toHaveBeenCalled();
      t.restore(); t = null;
    } finally {
      vi.useRealTimers();
      globalThis.fetch = realFetch;
    }
  });

  it('restarts to install from the dialog when the update is ready', async () => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    try {
      const updater = new EventEmitter();
      updater.checkForUpdates = vi.fn(async () => null);
      updater.quitAndInstall = vi.fn();
      t = startApp({ platform: 'darwin', packaged: true, switches: [], updater });
      await t.ready();
      const menu = t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0];
      updater.emit('update-available', { version: '10.0.0' });
      updater.emit('update-downloaded', { version: '10.0.0' });
      t.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
      menu.flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…').click();
      await vi.waitFor(() => expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true));
      expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(1);
      t.restore(); t = null;
    } finally {
      vi.useRealTimers();
      globalThis.fetch = realFetch;
    }
  });

  describe('closing the window on a Mac', () => {
    // What the 'closed' teardown does: the page is told nothing, its work is killed.
    const open = async (opts) => {
      t = startApp({ platform: 'darwin', ...opts });
      await t.ready();
      return t.main()[0];
    };

    it('puts the window away and keeps its page, so what runs there goes on', async () => {
      const win = await open();
      const closed = vi.fn();
      win.on('closed', closed);
      // Cmd+W, the red button, or File > Close.
      expect(win.close()).toBe(false);
      expect(win.hide).toHaveBeenCalledTimes(1);
      expect(closed).not.toHaveBeenCalled();
      expect(win.isDestroyed()).toBe(false);
      expect(t.main()).toHaveLength(1);
      t.restore();
    });

    it('shows that same window again from the Dock, the menu bar icon and a second start', async () => {
      const win = await open();
      win.show.mockClear();
      for (const again of [() => t.app.emit('activate'), () => t.trays[0].menu.find(i => i.label === 'Open LaForge').click(), () => t.app.emit('second-instance')]) {
        win.close();
        expect(win.isVisible()).toBe(false);
        again();
        expect(win.isVisible()).toBe(true);
        expect(t.main()).toEqual([win]);
      }
      // A click on the Dock icon with the window in view leaves it alone.
      win.show.mockClear();
      t.app.emit('activate');
      expect(win.show).not.toHaveBeenCalled();
      t.restore();
    });

    it('leaves full screen first: a hidden full-screen window leaves a black screen behind', async () => {
      const win = await open();
      win.fullScreen = true;
      expect(win.close()).toBe(false);
      expect(win.hide).not.toHaveBeenCalled();
      await new Promise(r => setImmediate(r));
      expect(win.isFullScreen()).toBe(false);
      expect(win.hide).toHaveBeenCalledTimes(1);
      t.restore();
    });

    it('ends computer control, as closing the window always has: the apps allowed are asked about again', async () => {
      const helper = vi.spyOn(fs, 'existsSync').mockImplementation((p) => /laforge-computer(\.exe)?$/.test(String(p)));
      try {
        const hosts = [];
        const win = await open({ modules: { './computer-host': { createHelper: () => ({ close() {} }), createComputerHost: () => { const h = { act: async () => ({}), end() {}, stop() {}, destroy: vi.fn(), log: () => [] }; hosts.push(h); return h; } } } });
        await t.invoke('computer:act', 'screenshot', {});
        expect(hosts).toHaveLength(1);
        expect(win.close()).toBe(false);
        expect(hosts[0].destroy).toHaveBeenCalledTimes(1);
        // The page lives on: what it asks for next starts with nothing allowed.
        await t.invoke('computer:act', 'screenshot', {});
        expect(hosts).toHaveLength(2);

        // At once, also when the window first has to leave full screen.
        win.show();
        win.fullScreen = true;
        win.close();
        expect(win.hide).toHaveBeenCalledTimes(1);
        expect(hosts[1].destroy).toHaveBeenCalledTimes(1);
        await new Promise(r => setImmediate(r));
      } finally {
        helper.mockRestore();
      }
      t.restore();
    });

    it('shows a dialog by itself while the window is put away: a sheet on a hidden window is never seen', async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ tag_name: 'desktop-v9.9.9' }) }));
      try {
        const win = await open();
        const check = t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0].flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…');
        win.emit('ready-to-show');
        check.click();
        await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(1));
        expect(t.dialog.showMessageBox.mock.calls[0][0]).toBe(win);
        win.close();
        check.click();
        await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(2));
        expect(t.dialog.showMessageBox.mock.calls[1][0]).toBeUndefined();
        expect(t.dialog.showMessageBox.mock.calls[1][1]).toMatchObject({ message: 'LaForge is up to date' });
      } finally {
        globalThis.fetch = realFetch;
      }
      t.restore();
    });

    it('closes for good when LaForge quits', async () => {
      const win = await open();
      t.app.emit('before-quit');
      expect(win.close()).toBe(true);
      expect(win.hide).not.toHaveBeenCalled();
      expect(t.main()).toHaveLength(0);
      t.restore();
    });

    it('closes for good when it restarts to install an update, and not when there was none to install', async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
      try {
        const updater = new EventEmitter();
        updater.checkForUpdates = vi.fn(async () => null);
        // The updater closes every window, and quits only once all are closed.
        let closedAll = null;
        updater.quitAndInstall = vi.fn(() => { closedAll = t.main().map(w => w.close()); });
        const win = await open({ packaged: true, switches: [], updater });
        // Restart pressed with nothing ready: the window is still only put away.
        expect((await t.invoke('desktop:install-update')).value).toBe(false);
        expect(win.close()).toBe(false);
        win.show();
        updater.emit('update-available', { version: '10.0.0' });
        updater.emit('update-downloaded', { version: '10.0.0' });
        // Restart on the page's banner.
        expect((await t.invoke('desktop:install-update')).value).toBe(true);
        expect(closedAll).toEqual([true]);
        t.restore(); t = null;

        // The same from Check for Updates.
        closedAll = null;
        await open({ packaged: true, switches: [], updater });
        updater.emit('update-downloaded', { version: '10.0.0' });
        t.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
        t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0].flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…').click();
        await vi.waitFor(() => expect(closedAll).toEqual([true]));
        t.restore(); t = null;
      } finally {
        vi.useRealTimers();
        globalThis.fetch = realFetch;
      }
    });

    it('goes back to putting the window away when macOS refuses the update after Restart', async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
      try {
        const updater = new EventEmitter();
        updater.checkForUpdates = vi.fn(async () => null);
        // The install is on its way, and no window has been closed yet.
        updater.quitAndInstall = vi.fn();
        const win = await open({ packaged: true, switches: [], updater });
        updater.emit('update-available', { version: '10.0.0' });
        updater.emit('update-downloaded', { version: '10.0.0' });
        expect((await t.invoke('desktop:install-update')).value).toBe(true);
        updater.emit('error', new Error('Code signature did not pass validation'));
        // LaForge runs on: Cmd+W must not end what the page is doing.
        expect(win.close()).toBe(false);
        expect(win.hide).toHaveBeenCalledTimes(1);
        t.restore(); t = null;
      } finally {
        vi.useRealTimers();
        globalThis.fetch = realFetch;
      }
    });

    it('is left as it was on Windows: closing the window closes it', async () => {
      t = startApp({ platform: 'win32' });
      await t.ready();
      const win = t.main()[0];
      expect(win.close()).toBe(true);
      expect(win.hide).not.toHaveBeenCalled();
      expect(t.main()).toHaveLength(0);
      t.restore();
    });
  });

  it('puts what the page has stored on disk within two seconds, once for all of it, so a crash cannot take it', async () => {
    t = startApp();
    await t.ready();
    const { flushStorageData } = t.main()[0].webContents.session;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      expect(await t.invoke('code:flush')).toEqual({ ok: true, value: true });
      await t.invoke('code:flush');
      expect(flushStorageData).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2000);
      expect(flushStorageData).toHaveBeenCalledTimes(1);
      // Nothing new, nothing written.
      await vi.advanceTimersByTimeAsync(60000);
      expect(flushStorageData).toHaveBeenCalledTimes(1);
      await t.invoke('code:flush');
      await vi.advanceTimersByTimeAsync(2000);
      expect(flushStorageData).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
    t.restore();
  });

  describe('when the page dies', () => {
    // As Electron says when the page crashed or ran out of memory.
    const dies = async (reason = 'crashed') => {
      t.main()[0].webContents.emit('render-process-gone', {}, { reason, exitCode: 5 });
      await new Promise(r => setImmediate(() => setImmediate(r)));
    };

    it('starts it again by itself, so no empty window is left', async () => {
      t = startApp();
      await t.ready();
      await dies('oom');
      expect(t.main()[0].webContents.reload).toHaveBeenCalledTimes(1);
      expect(t.dialog.showMessageBox).not.toHaveBeenCalled();
      t.restore();
    });

    it('asks when it dies again soon after, and starts it again or quits', async () => {
      const now = vi.spyOn(Date, 'now');
      try {
        t = startApp();
        await t.ready();
        const { reload } = t.main()[0].webContents;
        const start = 1.8e12;
        now.mockReturnValue(start);
        await dies();
        // Much later: a new mishap, not the same one again.
        now.mockReturnValue(start + 3600000);
        await dies();
        expect(reload).toHaveBeenCalledTimes(2);
        expect(t.dialog.showMessageBox).not.toHaveBeenCalled();
        now.mockReturnValue(start + 3610000);
        t.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
        await dies();
        expect(t.dialog.showMessageBox.mock.calls[0].at(-1)).toMatchObject({ message: 'LaForge stopped working', buttons: ['Reload', 'Quit'] });
        expect(reload).toHaveBeenCalledTimes(3);
        now.mockReturnValue(start + 3620000);
        t.dialog.showMessageBox.mockResolvedValueOnce({ response: 1 });
        await dies();
        expect(reload).toHaveBeenCalledTimes(3);
        expect(t.app.quit).toHaveBeenCalledTimes(1);
      } finally {
        now.mockRestore();
      }
      t.restore();
    });

    it('leaves a page alone that ended as it should, or because LaForge quits', async () => {
      t = startApp({ platform: 'darwin' });
      await t.ready();
      const { reload } = t.main()[0].webContents;
      await dies('clean-exit');
      t.app.emit('before-quit');
      await dies('killed');
      expect(reload).not.toHaveBeenCalled();
      expect(t.dialog.showMessageBox).not.toHaveBeenCalled();
      t.restore();
    });
  });

  describe('quitting while Code works', () => {
    // As Electron asks: true when the quit goes on.
    const quit = () => {
      const e = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      t.app.emit('before-quit', e);
      return !e.defaultPrevented;
    };
    const box = () => t.dialog.showMessageBox.mock.calls.at(-1).at(-1);
    const answered = () => new Promise(r => setImmediate(r));

    it('asks first, leaves everything running on Cancel, and quits on Quit', async () => {
      const { Workspace } = require('../code-host.js');
      const killAll = vi.spyOn(Workspace.prototype, 'killAll');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-main-quit-'));
      try {
        t = startApp({ platform: 'darwin' });
        await t.ready();
        const win = t.main()[0];
        t.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [dir] });
        await t.invoke('code:open-folder');
        expect(await t.invoke('code:working', true)).toEqual({ ok: true, value: true });
        expect(quit()).toBe(false);
        expect(box()).toMatchObject({ message: 'Code is still working', buttons: ['Quit', 'Cancel'], defaultId: 1, cancelId: 1 });
        // Pressed again with the question open: one question.
        expect(quit()).toBe(false);
        expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(1);
        await answered();
        expect(t.app.quit).not.toHaveBeenCalled();
        expect(killAll).not.toHaveBeenCalled();
        // The window's close still only puts it away, and the next quit asks again.
        expect(win.close()).toBe(false);
        t.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
        expect(quit()).toBe(false);
        await vi.waitFor(() => expect(t.app.quit).toHaveBeenCalledTimes(1));
        expect(quit()).toBe(true);
        expect(killAll).toHaveBeenCalledWith({ hard: true });
        expect(win.close()).toBe(true);
        expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(2);
      } finally {
        killAll.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
      }
      t.restore();
    });

    it('asks on Windows when the window is closed, which ends LaForge there', async () => {
      t = startApp({ platform: 'win32' });
      await t.ready();
      const win = t.main()[0];
      await t.invoke('code:working', true);
      expect(win.close()).toBe(false);
      expect(box().message).toBe('Code is still working');
      await answered();
      expect(t.main()).toEqual([win]);
      t.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
      expect(win.close()).toBe(false);
      await vi.waitFor(() => expect(t.app.quit).toHaveBeenCalledTimes(1));
      expect(quit()).toBe(true);
      expect(win.close()).toBe(true);
      t.restore();
    });

    it('does not ask when nothing is under way: the turn is over, or its page is gone', async () => {
      t = startApp({ platform: 'win32' });
      await t.ready();
      await t.invoke('code:working', true);
      await t.invoke('code:working', false);
      expect(quit()).toBe(true);
      t.restore();
      t = startApp({ platform: 'darwin' });
      await t.ready();
      await t.invoke('code:working', true);
      t.main()[0].webContents.emit('render-process-gone', {}, { reason: 'crashed' });
      expect(quit()).toBe(true);
      expect(t.dialog.showMessageBox).not.toHaveBeenCalled();
      t.restore();
    });

    it('asks once when Restart is pressed to install an update, and installs nothing on Cancel', async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
      try {
        const updater = new EventEmitter();
        updater.checkForUpdates = vi.fn(async () => null);
        updater.quitAndInstall = vi.fn();
        t = startApp({ platform: 'darwin', packaged: true, switches: [], updater });
        await t.ready();
        updater.emit('update-available', { version: '10.0.0' });
        updater.emit('update-downloaded', { version: '10.0.0' });
        await t.invoke('code:working', true);
        // Not false, which has the page look for the update afresh.
        expect((await t.invoke('desktop:install-update')).value).toBe(null);
        expect(box()).toMatchObject({ message: 'Code is still working', buttons: ['Restart', 'Cancel'], defaultId: 1, cancelId: 1 });
        expect(updater.quitAndInstall).not.toHaveBeenCalled();
        t.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
        expect((await t.invoke('desktop:install-update')).value).toBe(true);
        expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
        expect(quit()).toBe(true);
        expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(2);
        t.restore(); t = null;
      } finally {
        vi.useRealTimers();
        globalThis.fetch = realFetch;
      }
    });
  });

  describe('the menu bar and tray icon', () => {
    // On a Mac one click opens the icon's menu and is also reported as a
    // click; on Windows a left click is only a click.
    it('opens its menu on a Mac without also bringing the window forward or opening a new one', async () => {
      t = startApp({ platform: 'darwin' });
      await t.ready();
      expect(t.trays).toHaveLength(1);
      expect(t.trays[0].listenerCount('click')).toBe(0);
      // The menu's own item is the way to the window.
      t.main()[0].destroy();
      t.trays[0].menu.find(i => i.label === 'Open LaForge').click();
      expect(t.main()).toHaveLength(1);
      t.restore();
    });

    it('shows or opens the window on a click on Windows', async () => {
      t = startApp({ platform: 'win32' });
      await t.ready();
      expect(t.trays[0].listenerCount('click')).toBe(1);
      const win = t.main()[0];
      win.emit('ready-to-show');
      t.trays[0].emit('click');
      expect(win.focus).toHaveBeenCalled();
      win.destroy();
      t.trays[0].emit('click');
      expect(t.main()).toHaveLength(1);
      t.restore();
    });
  });

  describe('on Windows', () => {
    it('runs under the app id its installer gives the shortcuts, and only there', async () => {
      const { appId } = require('../electron-builder.config.js');
      t = startApp({ platform: 'win32' });
      expect(t.app.setAppUserModelId).toHaveBeenCalledWith(appId);
      t.restore();
      t = startApp({ platform: 'darwin' });
      expect(t.app.setAppUserModelId).not.toHaveBeenCalled();
      t.restore();
    });

    it('titles every dialog LaForge, not the name of its data folder', async () => {
      const realFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ tag_name: 'desktop-v9.9.9' }) }));
      const helper = vi.spyOn(fs, 'existsSync').mockImplementation((p) => /laforge-computer(\.exe)?$/.test(String(p)));
      try {
        const hosts = [];
        t = startApp({ platform: 'win32', modules: { './computer-host': { createHelper: () => ({ close() {} }), createComputerHost: (o) => { hosts.push(o); return { act: async () => ({}), end() {}, stop() {}, destroy() {}, log: () => [] }; } } } });
        await t.ready();
        // Check for Updates.
        t.electron.Menu.setApplicationMenu.mock.calls.at(-1)[0].flatMap(m => m.submenu || []).find(i => i.label === 'Check for Updates…').click();
        await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(1));
        // Turning computer control on, and Code asking about an app.
        await t.invoke('computer:set-enabled', true);
        await t.invoke('computer:act', 'screenshot', {});
        await hosts[0].ask({ pid: 7, name: 'Notepad', path: 'C:\\Windows\\notepad.exe' }, 'full');
        // Opening a whole drive in Code.
        t.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [path.parse(os.homedir()).root] });
        helper.mockRestore();
        await t.invoke('code:open-folder');
        expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(4);
        for (const call of t.dialog.showMessageBox.mock.calls) expect(call.at(-1), call.at(-1).message).toMatchObject({ title: 'LaForge' });
      } finally {
        helper.mockRestore();
        globalThis.fetch = realFetch;
      }
      t.restore();
    });
  });

  describe('a right-click in the window', () => {
    const rightClick = (params) => {
      const contents = t.main()[0].webContents;
      contents.emit('context-menu', {}, { editFlags: {}, dictionarySuggestions: [], ...params });
      return t.popups.at(-1);
    };
    const said = (menu) => menu.template.map(i => i.label || i.role || i.type);

    it('offers Copy for selected text, in the window it was made in', async () => {
      t = startApp();
      await t.ready();
      const menu = rightClick({ selectionText: 'a reply', isEditable: false, editFlags: { canCopy: true } });
      expect(said(menu)).toEqual(['copy']);
      expect(menu.options).toEqual({ window: t.main()[0] });
      t.restore();
    });

    it('opens no menu where there is nothing to offer', async () => {
      t = startApp();
      await t.ready();
      rightClick({ selectionText: '', isEditable: false });
      expect(t.popups).toHaveLength(0);
      t.restore();
    });

    it('corrects a misspelled word in the prompt box, or adds it to the dictionary', async () => {
      t = startApp();
      await t.ready();
      const contents = t.main()[0].webContents;
      const menu = rightClick({ isEditable: true, misspelledWord: 'teh', dictionarySuggestions: ['the', 'tech'], editFlags: { canPaste: true, canSelectAll: true } });
      expect(said(menu).slice(0, 3)).toEqual(['the', 'tech', 'Add to Dictionary']);
      menu.template[0].click();
      expect(contents.replaceMisspelling).toHaveBeenCalledWith('the');
      menu.template[2].click();
      expect(contents.session.addWordToSpellCheckerDictionary).toHaveBeenCalledWith('teh');
      t.restore();
    });

    it('copies a web link or opens it in the browser, and offers neither for any other kind of link', async () => {
      t = startApp();
      await t.ready();
      const menu = rightClick({ linkURL: 'https://example.com/a?b=1' });
      menu.template.find(i => i.label === 'Copy Link').click();
      expect(t.electron.clipboard.writeText).toHaveBeenCalledWith('https://example.com/a?b=1');
      menu.template.find(i => i.label === 'Open Link in Browser').click();
      expect(t.electron.shell.openExternal).toHaveBeenCalledWith('https://example.com/a?b=1');
      t.popups.length = 0;
      for (const linkURL of ['file:///etc/passwd', 'nice://app/app/#/code', 'javascript:alert(1)', 'smb://server/share']) rightClick({ linkURL });
      expect(t.popups).toHaveLength(0);
      t.restore();
    });

    it('offers the same on a page in Code\'s browser, and has Copy act on that page', async () => {
      let made = null;
      t = startApp({ modules: { './browser-host': { createBrowser: (o) => { made = o; return { read: async () => ({}), destroy() {} }; } } } });
      await t.ready();
      await t.invoke('browser:read');
      const page = { focus: vi.fn() };
      made.onMenu(page, { linkURL: 'https://example.com/a', selectionText: 'a', isEditable: false, editFlags: { canCopy: true } });
      expect(said(t.popups.at(-1))).toEqual(['Open Link in Browser', 'Copy Link', 'separator', 'copy']);
      expect(t.popups.at(-1).options).toEqual({ window: t.main()[0] });
      // Copy is the system's own item: it acts on what has the keyboard.
      expect(page.focus).toHaveBeenCalledTimes(1);
      t.restore();
    });
  });

  it('hands the browser where to read on from, and nothing else the page sends with it', async () => {
    const read = vi.fn(async () => ({ text: '' }));
    t = startApp({ modules: { './browser-host': { createBrowser: () => ({ read, destroy() {}, state: () => null }) } } });
    await t.ready();
    expect(await t.invoke('browser:read', { from: 20000 })).toMatchObject({ ok: true });
    expect(read).toHaveBeenLastCalledWith({ from: 20000 });
    // Nothing said: from the top, as before.
    await t.invoke('browser:read');
    expect(read).toHaveBeenLastCalledWith({});
    // Only a count of characters gets through.
    for (const bad of [{ from: -1 }, { from: 'x' }, { from: Infinity }, { from: NaN }, { from: {} }, 'x', 7, [3], null]) {
      await t.invoke('browser:read', bad);
      expect(read).toHaveBeenLastCalledWith({});
    }
    await t.invoke('browser:read', { from: 12.9, other: 'x' });
    expect(read).toHaveBeenLastCalledWith({ from: 12 });
    t.restore();
  });

  it('hands a folder listing where to list on from, and nothing else the page sends with it', async () => {
    t = startApp();
    await t.ready();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-main-list-'));
    fs.writeFileSync(path.join(dir, 'a.txt'), '');
    fs.writeFileSync(path.join(dir, 'b.txt'), '');
    const { Workspace } = require('../code-host.js');
    const listDir = vi.spyOn(Workspace.prototype, 'listDir');
    try {
      t.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [dir] });
      await t.invoke('code:open-folder');
      expect((await t.invoke('code:list', '.', { offset: 1 })).value.entries).toEqual([{ name: 'b.txt', type: 'file' }]);
      expect(listDir).toHaveBeenLastCalledWith('.', { offset: 1 });
      // Nothing said: from the first entry, as before.
      expect((await t.invoke('code:list', '.')).value.entries).toHaveLength(2);
      expect(listDir).toHaveBeenLastCalledWith('.', {});
      // Only a count of entries gets through.
      for (const bad of [{ offset: -1 }, { offset: '1' }, { offset: Infinity }, { offset: NaN }, { offset: {} }, 'x', 7, [3], null]) {
        await t.invoke('code:list', '.', bad);
        expect(listDir).toHaveBeenLastCalledWith('.', {});
      }
      await t.invoke('code:list', '.', { offset: 1.9, other: 'x' });
      expect(listDir).toHaveBeenLastCalledWith('.', { offset: 1 });
    } finally {
      listDir.mockRestore();
      t.main()[0].destroy();
      fs.rmSync(dir, { recursive: true, force: true });
    }
    t.restore();
  });

  // Code's own Stop (its button, Esc, a paired phone) reaches the action
  // in flight as the bar's Stop does. The helper is one for all windows and
  // a stop closes it, so only the page that asks is stopped, and only while
  // something of its own runs.
  it('stops a computer action for Code\'s own Stop as the bar does: only the asking page\'s, and only while one runs', async () => {
    const helperFile = vi.spyOn(fs, 'existsSync').mockImplementation((p) => /laforge-computer(\.exe)?$/.test(String(p)));
    const userData = tempDir();
    fs.writeFileSync(path.join(userData, 'computer-control.json'), JSON.stringify({ enabled: true }));
    let barOpts = null;
    try {
      const helper = { call: vi.fn(async () => ({})), close: vi.fn() };
      const bar = { show: vi.fn(), hide: vi.fn() };
      t = startApp({ platform: 'darwin', userData, modules: {
        './computer-host': { ...require('../computer-host.js'), createHelper: () => helper },
        './computer-bar': { createBar: (o) => { barOpts = o; return bar; }, HOTKEY_LABEL: 'Cmd+Shift+Esc' },
      } });
      await t.ready();
      const page = t.main()[0].webContents;
      const other = new t.FakeWindow({ title: 'Another window' }).webContents;
      const from = (sender, channel, ...args) => t.handlers.get(channel)({ sender, senderFrame: sender.mainFrame }, ...args);
      const stops = async (sender) => (await from(sender, 'computer:log')).value.filter(e => e.action === 'stop');
      const soon = () => new Promise(r => setTimeout(r, 20));

      // Before the page has used the computer there is nothing to stop.
      expect(await t.invoke('computer:stop')).toEqual({ ok: true, value: true });
      expect(helper.close).not.toHaveBeenCalled();

      // A long wait in each of two windows.
      const mine = t.invoke('computer:act', 'wait', { seconds: 30 });
      const theirs = from(other, 'computer:act', 'wait', { seconds: 30 });
      await soon();
      expect(await t.invoke('computer:stop')).toEqual({ ok: true, value: true });
      expect(await mine).toMatchObject({ ok: false, error: { code: 'ESTOPPED' } });
      // As the bar's Stop: the helper lets go, the log says who stopped it, the page hears of it.
      expect(helper.close).toHaveBeenCalledTimes(1);
      expect(helper.call).toHaveBeenCalledWith('release');
      expect(await stops(page)).toEqual([expect.objectContaining({ action: 'stop', ok: true, detail: 'Stopped by the user' })]);
      expect(page.sent).toContainEqual(['computer:stopped']);
      // The other window's action goes on, and its bar stays.
      expect(await stops(other)).toEqual([]);
      expect(other.sent).not.toContainEqual(['computer:stopped']);
      expect(bar.hide).not.toHaveBeenCalled();
      // Stopped until the next message, as after the bar's Stop.
      expect(await t.invoke('computer:act', 'wait', { seconds: 0.01 })).toMatchObject({ ok: false, error: { code: 'ESTOPPED' } });

      // A turn that has ended has nothing running: Stop leaves the helper
      // the other window is using, writes nothing, and the next turn works.
      await t.invoke('computer:resume');
      expect((await t.invoke('computer:act', 'wait', { seconds: 0.01 })).ok).toBe(true);
      await t.invoke('computer:end');
      expect(await t.invoke('computer:stop')).toEqual({ ok: true, value: true });
      expect(helper.close).toHaveBeenCalledTimes(1);
      expect(await stops(page)).toHaveLength(1);
      expect((await t.invoke('computer:act', 'wait', { seconds: 0.01 })).ok).toBe(true);
      await t.invoke('computer:end');

      // Not from any other page.
      expect(await t.handlers.get('computer:stop')({ sender: other, senderFrame: { url: 'https://example.com/' } })).toMatchObject({ ok: false, error: { code: 'EFORBIDDEN' } });
      expect(await stops(other)).toEqual([]);

      // The bar's own Stop ends every window's.
      barOpts.onStop();
      expect(await theirs).toMatchObject({ ok: false, error: { code: 'ESTOPPED' } });
      expect(await stops(other)).toHaveLength(1);
    } finally {
      if (barOpts) barOpts.onStop();
      helperFile.mockRestore();
    }
    t.restore();
  });

  it('names Visual Studio Code in full when Code asks to control it: its own name is also "Code"', async () => {
    const helper = vi.spyOn(fs, 'existsSync').mockImplementation((p) => /laforge-computer(\.exe)?$/.test(String(p)));
    try {
      const hosts = [];
      t = startApp({ platform: 'darwin', modules: { './computer-host': { createHelper: () => ({ close() {} }), createComputerHost: (o) => { hosts.push(o); return { act: async () => ({}), end() {}, stop() {}, destroy() {}, log: () => [] }; } } } });
      await t.ready();
      await t.invoke('computer:act', 'screenshot', {});
      const asked = async (appInfo, tier) => {
        t.dialog.showMessageBox.mockClear();
        await hosts[0].ask(appInfo, tier);
        return t.dialog.showMessageBox.mock.calls[0].at(-1);
      };
      const vscode = { pid: 9, bundleId: 'com.microsoft.VSCode', name: 'Code', path: '/Applications/Visual Studio Code.app' };
      let said = await asked(vscode, 'click');
      expect(said.message).toBe('Let Code control Visual Studio Code?');
      expect(said.detail).toContain('Code will be able to click and scroll in Visual Studio Code, but not type or press keys there.');
      said = await asked(vscode, 'full');
      expect(said.detail).toContain('Code will be able to click, type and press keys in Visual Studio Code.');
      // Any other app keeps the name it goes by.
      expect((await asked({ pid: 3, bundleId: 'com.apple.TextEdit', name: 'TextEdit', path: '/System/Applications/TextEdit.app' }, 'full')).message).toBe('Let Code control TextEdit?');
      expect((await asked({ pid: 4, bundleId: 'com.example.x', name: 'Xcode', path: '/Applications/Xcode-beta.app' }, 'full')).message).toBe('Let Code control Xcode?');
      // No file to name it by: as before.
      expect((await asked({ pid: 5, name: 'Code' }, 'full')).message).toBe('Let Code control Code?');
    } finally {
      helper.mockRestore();
    }
    t.restore();
  });

  it('makes "Don\'t allow" the default answer when Code asks to control an app', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const ask = src.slice(src.indexOf('async function _askApp'), src.indexOf('function _computerBar'));
    expect(ask).toMatch(/buttons: \['Allow', 'Don’t allow'\]/);
    expect(ask).toMatch(/defaultId: 1,\s+cancelId: 1/);
  });
});

/* The window's size and place are kept in the data folder (window-state.json)
   and used at the next start, or the next time the window is made. The file
   is never trusted: what it says is fitted to a screen that is connected
   now, and anything else in it gives the usual 1200 by 800 window. */
describe('where the window was', () => {
  const LAPTOP = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 25, width: 1440, height: 835 } };
  const SIDE = { id: 2, bounds: { x: -1920, y: -180, width: 1920, height: 1080 }, workArea: { x: -1920, y: -180, width: 1920, height: 1040 } };
  const DEFAULT = { width: 1200, height: 800, maximized: false };
  let t;
  afterEach(() => { vi.useRealTimers(); if (t) t.restore(); t = null; });
  const stateFile = (dir) => path.join(dir, 'window-state.json');
  const kept = (dir) => JSON.parse(fs.readFileSync(stateFile(dir), 'utf8'));

  describe('windowBounds(saved, displays)', () => {
    let windowBounds;
    beforeEach(() => { t = startApp(); windowBounds = t.exported.windowBounds; });

    it('gives the usual window, placed by the system, when nothing was kept', () => {
      for (const none of [undefined, null]) expect(windowBounds(none, [LAPTOP])).toEqual(DEFAULT);
    });

    it('gives back a rectangle that is on a screen as it was', () => {
      expect(windowBounds({ x: 60, y: 60, width: 1000, height: 700 }, [LAPTOP])).toEqual({ x: 60, y: 60, width: 1000, height: 700, maximized: false });
      // Also on a screen to the left of and above the main one.
      expect(windowBounds({ x: -1800, y: -100, width: 1000, height: 700, maximized: true }, [LAPTOP, SIDE])).toEqual({ x: -1800, y: -100, width: 1000, height: 700, maximized: true });
    });

    it('moves a window that hangs off its screen back onto it', () => {
      expect(windowBounds({ x: 900, y: 500, width: 1000, height: 700 }, [LAPTOP])).toEqual({ x: 440, y: 160, width: 1000, height: 700, maximized: false });
      expect(windowBounds({ x: -300, y: -40, width: 1000, height: 700 }, [LAPTOP])).toEqual({ x: 0, y: 25, width: 1000, height: 700, maximized: false });
    });

    it('fits a window larger than the screen to the screen, and never goes under the smallest size', () => {
      expect(windowBounds({ x: 0, y: 25, width: 3000, height: 2000 }, [LAPTOP])).toEqual({ x: 0, y: 25, width: 1440, height: 835, maximized: false });
      expect(windowBounds({ x: 100, y: 100, width: 200, height: 10 }, [LAPTOP])).toEqual({ x: 100, y: 100, width: 800, height: 600, maximized: false });
    });

    it('gives the usual window when the screen it was on is gone', () => {
      expect(windowBounds({ x: -1800, y: -100, width: 1000, height: 700 }, [LAPTOP])).toEqual(DEFAULT);
      expect(windowBounds({ x: 99999, y: 99999, width: 1000, height: 700 }, [LAPTOP, SIDE])).toEqual(DEFAULT);
    });

    it('gives the usual window for anything that is not four whole-enough numbers', () => {
      const ok = { x: 60, y: 60, width: 1000, height: 700 };
      for (const bad of [
        'x', 7, [], [60, 60, 1000, 700], {}, { ...ok, x: '60' }, { ...ok, y: null }, { ...ok, width: NaN }, { ...ok, height: Infinity },
        { ...ok, width: 0 }, { ...ok, height: -700 }, { x: 60, y: 60 }, { ...ok, x: 1e308, width: 1e308 },
      ]) expect(windowBounds(bad, [LAPTOP]), JSON.stringify(bad)).toEqual(DEFAULT);
    });

    it('gives the usual window when no screen can be read', () => {
      const ok = { x: 60, y: 60, width: 1000, height: 700 };
      for (const none of [undefined, null, [], [{}], [{ workArea: { x: 0, y: 0, width: 'wide', height: 900 } }], 'screens']) {
        expect(windowBounds(ok, none)).toEqual(DEFAULT);
      }
    });

    it('rounds to whole points and keeps maximized only when the file says true', () => {
      expect(windowBounds({ x: 60.4, y: 60.6, width: 1000.2, height: 700.5, maximized: 'yes' }, [LAPTOP])).toEqual({ x: 60, y: 61, width: 1000, height: 701, maximized: false });
    });
  });

  it('opens the usual 1200 by 800 window the first time', async () => {
    t = startApp();
    await t.ready();
    expect(t.main()[0].opts).toMatchObject({ width: 1200, height: 800, minWidth: 800, minHeight: 600 });
    expect(t.main()[0].opts).not.toHaveProperty('x');
    expect(t.main()[0].opts).not.toHaveProperty('y');
  });

  it('comes back where it was, and as large, after LaForge is closed and started again', async () => {
    t = startApp({ platform: 'win32', displays: [LAPTOP] });
    await t.ready();
    t.main()[0].setBounds({ x: 60, y: 60, width: 1000, height: 700 });
    // Closing the window quits the app there.
    t.main()[0].close();
    expect(kept(t.userData)).toEqual({ x: 60, y: 60, width: 1000, height: 700, maximized: false });
    const dir = t.userData;
    t.restore();
    t = startApp({ platform: 'win32', displays: [LAPTOP], userData: dir });
    await t.ready();
    expect(t.main()[0].opts).toMatchObject({ x: 60, y: 60, width: 1000, height: 700, minWidth: 800, minHeight: 600 });
    t.main()[0].emit('ready-to-show');
    expect(t.main()[0].show).toHaveBeenCalled();
    expect(t.main()[0].maximize).not.toHaveBeenCalled();
  });

  it('writes it down a moment after the window is moved or resized, once for a whole drag', async () => {
    t = startApp({ displays: [LAPTOP] });
    await t.ready();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const write = vi.spyOn(fs, 'writeFileSync');
    try {
      const win = t.main()[0];
      for (let i = 0; i < 20; i++) win.setBounds({ x: 60 + i, y: 60, width: 1000 + i, height: 700 });
      expect(fs.existsSync(stateFile(t.userData))).toBe(false);
      vi.advanceTimersByTime(2000);
      expect(kept(t.userData)).toEqual({ x: 79, y: 60, width: 1019, height: 700, maximized: false });
      expect(write.mock.calls.filter(c => String(c[0]).includes('window-state'))).toHaveLength(1);
      // Nothing moved since: nothing written again.
      win.emit('move');
      vi.advanceTimersByTime(2000);
      expect(write.mock.calls.filter(c => String(c[0]).includes('window-state'))).toHaveLength(1);
    } finally { write.mockRestore(); }
  });

  it('writes it down at once when the Mac window is put away, and uses it when the window is made again', async () => {
    t = startApp({ platform: 'darwin', displays: [LAPTOP] });
    await t.ready();
    const win = t.main()[0];
    win.setBounds({ x: 200, y: 100, width: 900, height: 650 });
    win.close(); // Cmd+W: hidden, not gone
    expect(win.hide).toHaveBeenCalled();
    expect(kept(t.userData)).toEqual({ x: 200, y: 100, width: 900, height: 650, maximized: false });
    // Gone altogether, then asked for from the Dock.
    win.destroy();
    t.app.emit('activate');
    expect(t.main()[0].opts).toMatchObject({ x: 200, y: 100, width: 900, height: 650 });
  });

  it('opens maximized again when it was, over the size it had before', async () => {
    t = startApp({ platform: 'win32', displays: [LAPTOP] });
    await t.ready();
    const win = t.main()[0];
    win.setBounds({ x: 60, y: 60, width: 1000, height: 700 });
    win.maximize();
    win.close();
    expect(kept(t.userData)).toEqual({ x: 60, y: 60, width: 1000, height: 700, maximized: true });
    const dir = t.userData;
    t.restore();
    t = startApp({ platform: 'win32', displays: [LAPTOP], userData: dir });
    await t.ready();
    expect(t.main()[0].opts).toMatchObject({ x: 60, y: 60, width: 1000, height: 700 });
    // Not before the page is ready to show: maximize() would show the window early.
    expect(t.main()[0].maximize).not.toHaveBeenCalled();
    t.main()[0].emit('ready-to-show');
    expect(t.main()[0].maximize).toHaveBeenCalledTimes(1);
    expect(t.main()[0].show).toHaveBeenCalled();
  });

  it('opens the usual window when the file is not what LaForge wrote', async () => {
    for (const text of ['', 'not json', '[1,2,3]', '{"x":"0","y":0,"width":1000,"height":700}', '{"x":-5000,"y":-5000,"width":1000,"height":700}', JSON.stringify({ x: 0, y: 0, width: 1e9, height: -1 })]) {
      const dir = tempDir();
      fs.writeFileSync(stateFile(dir), text);
      t = startApp({ displays: [LAPTOP], userData: dir });
      await t.ready();
      expect(t.main()[0].opts, text).toMatchObject({ width: 1200, height: 800 });
      expect(t.main()[0].opts, text).not.toHaveProperty('x');
      t.restore(); t = null;
    }
  });

  it('still opens, and still closes, when the data folder cannot be written', async () => {
    t = startApp({ platform: 'win32', displays: [LAPTOP] });
    await t.ready();
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('EACCES'); });
    try {
      t.main()[0].setBounds({ x: 60, y: 60, width: 1000, height: 700 });
      expect(() => t.main()[0].close()).not.toThrow();
      expect(t.main()).toHaveLength(0);
    } finally { write.mockRestore(); }
  });
});

describe('laforge:// links and connector sign-in in the browser', () => {
  let t;
  const realFetch = globalThis.fetch;
  const realArgv = process.argv;
  afterEach(() => { if (t) t.restore(); t = null; globalThis.fetch = realFetch; process.argv = realArgv; });
  const openUrl = (url) => { const e = { preventDefault: vi.fn() }; t.app.emit('open-url', e, url); return e; };

  it('is the laforge:// app in the built app, and not in development unless asked', async () => {
    t = startApp({ packaged: true, switches: ['user-data-dir'] });
    await t.ready();
    expect(t.app.setAsDefaultProtocolClient).toHaveBeenCalledWith('laforge');
    t.restore();
    t = startApp({ packaged: false });
    await t.ready();
    expect(t.app.setAsDefaultProtocolClient).not.toHaveBeenCalled();
  });

  it('hands a Mac link to the page and brings the window forward', async () => {
    t = startApp({ platform: 'darwin' });
    await t.ready();
    const win = t.main()[0];
    win.hide();
    const e = openUrl('laforge://connected?service=stripe');
    expect(e.preventDefault).toHaveBeenCalled();
    expect(win.show).toHaveBeenCalled();
    expect(win.focus).toHaveBeenCalled();
    expect(win.webContents.sent.some(([ch]) => ch === 'desktop:app-link')).toBe(true);
    expect(await t.invoke('desktop:take-app-links')).toEqual({ ok: true, value: [{ kind: 'connected', service: 'stripe' }] });
    // Each link once.
    expect(await t.invoke('desktop:take-app-links')).toEqual({ ok: true, value: [] });
    // Nothing for a link it doesn't know.
    openUrl('laforge://open?url=https://evil.example');
    expect(await t.invoke('desktop:take-app-links')).toEqual({ ok: true, value: [] });
  });

  it('keeps a link that came before the app was ready, as a Mac launch by link does', async () => {
    t = startApp({ platform: 'darwin' });
    openUrl('laforge://auth?code=abc123');
    await t.ready();
    expect(await t.invoke('desktop:take-app-links')).toEqual({ ok: true, value: [{ kind: 'auth', code: 'abc123' }] });
  });

  it('takes a Windows link from a second launch\'s arguments, and from its own first launch', async () => {
    t = startApp({ platform: 'win32' });
    await t.ready();
    t.app.emit('second-instance', {}, ['C:\\LaForge\\LaForge.exe', 'laforge://connected?service=github']);
    expect(t.main()[0].focus).toHaveBeenCalled();
    expect(await t.invoke('desktop:take-app-links')).toEqual({ ok: true, value: [{ kind: 'connected', service: 'github' }] });
    t.restore();
    process.argv = ['C:\\LaForge\\LaForge.exe', 'laforge://connected?service=slack'];
    t = startApp({ platform: 'win32' });
    await t.ready();
    expect(await t.invoke('desktop:take-app-links')).toEqual({ ok: true, value: [{ kind: 'connected', service: 'slack' }] });
  });

  it('asks the server for a one-time start link with the user\'s token and opens it in the browser', async () => {
    const begin = 'https://api.laforgeos.com/functions/v1/stripe-oauth/begin?ticket=t1';
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ url: begin }) }));
    t = startApp();
    await t.ready();
    expect(await t.invoke('desktop:connector-start', 'stripe', 'jwt-abc')).toEqual({ ok: true, value: true });
    const [url, init] = globalThis.fetch.mock.calls[0];
    expect(url).toBe('https://api.laforgeos.com/functions/v1/stripe-oauth/start');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer jwt-abc');
    expect(JSON.parse(init.body)).toEqual({ desktop: true });
    expect(t.electron.shell.openExternal).toHaveBeenCalledWith(begin);
  });

  it.each(['cf-pages', 'supabase'])('returns only a valid %s project selection ID after consent', async (service) => {
    const setup = 's'.repeat(43);
    const claim = 'c'.repeat(43);
    t = startApp();
    await t.ready();
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ code: 'not_configured' }) }));
    expect((await t.invoke('desktop:connector-start', service, 'jwt')).error.code).toBe('ENOTCONFIGURED');
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 503, json: async () => ({ url: 'https://example.invalid' }) }));
    expect((await t.invoke('desktop:connector-start', service, 'jwt')).error).toMatchObject({ code: 'ESTART', status: 503 });
    expect(t.electron.shell.openExternal).not.toHaveBeenCalled();
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 422 }));
    expect((await t.invoke('desktop:connector-claim', service, claim, 'jwt')).error.code).toBe('EACCESS');
    for (const body of [{ connected: true }, { setup: 'short' }, { setup: [setup] }]) {
      globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));
      expect((await t.invoke('desktop:connector-claim', service, claim, 'jwt')).ok).toBe(false);
    }
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ setup, access_token: 'not-for-renderer' }) }));
    expect(await t.invoke('desktop:connector-claim', service, claim, 'jwt')).toEqual({ ok: true, value: { setup } });
    expect((await t.invoke('desktop:connector-claim', 'zapier', claim, 'jwt')).ok).toBe(false);
  });

  it('claims a held sign-in with the user\'s token, and says why when it can\'t', async () => {
    const claim = 'c'.repeat(43);
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ connected: true }) }));
    t = startApp();
    await t.ready();
    expect(await t.invoke('desktop:connector-claim', 'stripe', claim, 'jwt-abc')).toEqual({ ok: true, value: true });
    const [url, init] = globalThis.fetch.mock.calls[0];
    expect(url).toBe('https://api.laforgeos.com/functions/v1/stripe-oauth/claim');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer jwt-abc');
    expect(JSON.parse(init.body)).toEqual({ claim });
    // Google's boxes left unticked, for the page to name.
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ connected: true, missing: 'gmail,drive' }) }));
    expect(await t.invoke('desktop:connector-claim', 'google', claim, 'jwt-abc')).toEqual({ ok: true, value: { missing: 'gmail,drive' } });
    for (const [status, code] of [[403, 'EOTHERACCOUNT'], [404, 'EEXPIRED'], [422, 'ENOTHING'], [502, 'ECLAIM']]) {
      globalThis.fetch = vi.fn(async () => ({ ok: false, status, json: async () => ({ error: 'x' }) }));
      const r = await t.invoke('desktop:connector-claim', 'stripe', claim, 'jwt-abc');
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe(code);
    }
    globalThis.fetch = vi.fn();
    expect((await t.invoke('desktop:connector-claim', 'stripe', 'short', 'jwt')).ok).toBe(false);
    expect((await t.invoke('desktop:connector-claim', '../x', claim, 'jwt')).ok).toBe(false);
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('opens nothing when the server answers with anything but that start link', async () => {
    t = startApp();
    await t.ready();
    for (const answer of [
      { ok: true, status: 200, json: async () => ({ url: 'https://connect.stripe.com/oauth/authorize?state=x' }) },
      { ok: false, status: 401, json: async () => ({ error: 'no' }) },
    ]) {
      globalThis.fetch = vi.fn(async () => answer);
      const r = await t.invoke('desktop:connector-start', 'stripe', 'jwt-abc');
      expect(r.ok).toBe(false);
    }
    globalThis.fetch = vi.fn();
    expect((await t.invoke('desktop:connector-start', '../stripe', 'jwt')).ok).toBe(false);
    expect((await t.invoke('desktop:connector-start', 'stripe', '')).ok).toBe(false);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(t.electron.shell.openExternal).not.toHaveBeenCalled();
  });
});
