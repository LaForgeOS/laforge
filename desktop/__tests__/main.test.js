// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const Module = require('module');

/* main.js, run against a stand-in for Electron: enough of it to start the
   app, open its window and answer the page. */
/* `updater` stands in for electron-updater's autoUpdater, in a build that
   says it may update itself (package.json's autoUpdate, set when signing). */
function startApp({ platform = process.platform, packaged = false, switches = null, updater = null } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-main-test-'));
  const windows = [];
  let nextId = 1;
  class FakeContents extends EventEmitter {
    constructor() { super(); this.id = nextId++; this.mainFrame = { url: 'nice://app/app/' }; this.sent = []; }
    setWindowOpenHandler() {}
    send(...a) { this.sent.push(a); }
    isDestroyed() { return false; }
    executeJavaScript = vi.fn(async () => undefined);
    getZoomFactor() { return 1; }
  }
  class FakeWindow extends EventEmitter {
    constructor(opts) { super(); this.opts = opts; this.webContents = new FakeContents(); this.destroyed = false; windows.push(this); }
    static getAllWindows() { return windows.filter(w => !w.destroyed); }
    static fromWebContents(wc) { return windows.find(w => w.webContents === wc) || null; }
    loadURL = vi.fn();
    show = vi.fn();
    focus = vi.fn();
    hide = vi.fn();
    showInactive = vi.fn();
    restore = vi.fn();
    setBounds() {}
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    isMinimized() { return false; }
    isVisible() { return true; }
    isDestroyed() { return this.destroyed; }
    close() { this.destroyed = true; this.emit('closed'); }
    destroy() { this.close(); }
  }
  const app = new EventEmitter();
  let ready;
  Object.assign(app, {
    isPackaged: packaged,
    setName() {}, getName: () => 'nice-spaceship-desktop', getVersion: () => '9.9.9',
    setPath() {}, getPath: (n) => (n === 'userData' ? userData : os.tmpdir()),
    setAboutPanelOptions() {}, showAboutPanel: vi.fn(),
    requestSingleInstanceLock: () => true,
    commandLine: { hasSwitch: (s) => (switches ? switches.includes(s) : true), appendSwitch() {}, getSwitchValue: () => '' },
    whenReady: () => new Promise((r) => { ready = r; }),
    isReady: () => true,
    quit: vi.fn(), exit: vi.fn(), focus: vi.fn(),
  });
  const handlers = new Map();
  const dialog = { showMessageBox: vi.fn(async () => ({ response: 1 })), showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })) };
  const electron = {
    app, dialog,
    BrowserWindow: FakeWindow,
    WebContentsView: class {},
    Tray: class { setToolTip() {} setContextMenu() {} on() {} },
    Menu: { buildFromTemplate: (t) => t, setApplicationMenu: vi.fn() },
    Notification: { isSupported: () => false },
    nativeImage: { createFromPath: () => ({ setTemplateImage() {}, resize() { return this; } }) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onHeadersReceived() {} } } },
    shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() },
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on() {} },
    safeStorage: { isEncryptionAvailable: () => false },
    desktopCapturer: { getSources: async () => [] },
    screen: { getPrimaryDisplay: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 }, workArea: { x: 0, y: 0, width: 1440, height: 860 }, scaleFactor: 2 }) },
    globalShortcut: { register: () => true, unregister() {}, unregisterAll() {} },
    systemPreferences: { getMediaAccessStatus: () => 'granted', isTrustedAccessibilityClient: () => false },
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
    return load.call(this, request, ...rest);
  };
  // The built app reads its web files from beside itself.
  const hadResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
  if (packaged) Object.defineProperty(process, 'resourcesPath', { value: userData, configurable: true });
  try { require('../main.js'); } finally {
    Module._load = load;
    if (packaged) { if (hadResources) Object.defineProperty(process, 'resourcesPath', hadResources); else delete process.resourcesPath; }
  }
  const restore = () => Object.defineProperty(process, 'platform', realPlatform);
  const main = () => FakeWindow.getAllWindows().filter(w => w.opts && w.opts.title === 'La Forge');
  /** As the page calls: its main frame, on nice://app/app/. */
  const invoke = (channel, ...args) => {
    const sender = main()[0].webContents;
    return handlers.get(channel)({ sender, senderFrame: sender.mainFrame }, ...args);
  };
  return { app, electron, dialog, handlers, windows, FakeWindow, main, invoke, restore, ready: async () => { ready(); await new Promise(r => setImmediate(r)); } };
}

describe('the main process', () => {
  let t;
  beforeEach(() => { if (t) t.restore(); t = null; });

  it('opens one window when it starts', async () => {
    t = startApp();
    await t.ready();
    expect(t.main()).toHaveLength(1);
    t.restore();
  });

  it('opens the window again from the Dock, also when another window of the app (computer control\'s bar) is still there', async () => {
    t = startApp({ platform: 'darwin' });
    await t.ready();
    // Some other window of the app's, as the bar is.
    new t.FakeWindow({ title: 'bar' });
    t.main()[0].close();
    expect(t.main()).toHaveLength(0);
    t.app.emit('activate');
    expect(t.main()).toHaveLength(1);
    // And not a second one while it is open.
    t.app.emit('activate');
    expect(t.main()).toHaveLength(1);
    t.restore();
  });

  it('opens the window again when La Forge is started a second time with its window closed', async () => {
    t = startApp({ platform: 'darwin' });
    await t.ready();
    t.main()[0].close();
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
        expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'La Forge 9.9.10 is out', buttons: ['Download', 'Later'] });
        // The banner learns of it too, without another ask.
        expect((await t.invoke('desktop:latest-release')).value).toMatchObject({ latest: '9.9.10', newer: true });
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);
        t.restore(); t = null;
      }
    } finally {
      globalThis.fetch = realFetch;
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
      expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'La Forge 10.0.0 is out', buttons: ['Download', 'Later'], cancelId: 1 });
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
      expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'La Forge 10.0.0 is ready', buttons: ['Restart', 'Later'] });
      expect(t.dialog.showMessageBox.mock.calls[1][1]).toMatchObject({ message: 'La Forge 10.0.0 is out', buttons: ['Download', 'Later'] });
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
      expect(t.dialog.showMessageBox.mock.calls[0][1]).toMatchObject({ message: 'La Forge 10.0.0 is ready', buttons: ['Restart', 'Later'] });
      expect(t.dialog.showMessageBox.mock.calls[0][1].detail).not.toContain('has come out since');
      // 10.1.0 comes out while 10.0.0 waits for its restart.
      tags.push('desktop-v10.1.0');
      item.click();
      await vi.waitFor(() => expect(t.dialog.showMessageBox).toHaveBeenCalledTimes(2));
      expect(t.dialog.showMessageBox.mock.calls[1][1]).toMatchObject({ message: 'La Forge 10.0.0 is ready', buttons: ['Restart', 'Later'] });
      expect(t.dialog.showMessageBox.mock.calls[1][1].detail).toContain('La Forge 10.1.0 has come out since');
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

  it('makes "Don\'t allow" the default answer when Code asks to control an app', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const ask = src.slice(src.indexOf('async function _askApp'), src.indexOf('function _computerBar'));
    expect(ask).toMatch(/buttons: \['Allow', 'Don’t allow'\]/);
    expect(ask).toMatch(/defaultId: 1,\s+cancelId: 1/);
  });
});
