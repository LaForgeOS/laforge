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
function startApp({ platform = process.platform, packaged = false, switches = null } = {}) {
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
  Module._load = function (request, ...rest) { return request === 'electron' ? electron : load.call(this, request, ...rest); };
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

  it('makes "Don\'t allow" the default answer when Code asks to control an app', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
    const ask = src.slice(src.indexOf('async function _askApp'), src.indexOf('function _computerBar'));
    expect(ask).toMatch(/buttons: \['Allow', 'Don’t allow'\]/);
    expect(ask).toMatch(/defaultId: 1,\s+cancelId: 1/);
  });
});
