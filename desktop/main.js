/**
 * NICE Desktop — Electron Main Process
 * Lightweight wrapper loading the NICE web app locally.
 */

const { app, BrowserWindow, WebContentsView, Tray, Menu, nativeImage, protocol, session, shell, ipcMain, dialog, safeStorage, desktopCapturer, screen, globalShortcut, systemPreferences, clipboard, powerMonitor } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const AppProtocol = require('./app-protocol');
const AppLink = require('./app-link');
const { Workspace, CodeHostError, serializeError, runTag } = require('./code-host');
const { createLlmHost } = require('./llm-host');
const { createCodexHost } = require('./codex-host');
const { createBrowser } = require('./browser-host');
const { createRecentFolders } = require('./recent-folders');
const { createPtyHost } = require('./pty-host');
const { createUpdateCheck, isNewer, DOWNLOAD_URL } = require('./update-check');
const { menuTemplate, contextMenuTemplate, updateMessage, autoUpdateMessage, reportLink } = require('./app-menu');
const { createAutoUpdate, createPendingInstall } = require('./auto-update');
const { createComputerHost, createHelper } = require('./computer-host');
const { createBar, HOTKEY_LABEL } = require('./computer-bar');

// The built app leaves when it is started with a debugging switch, or one
// that names a program for it to start: nothing outside it gets to drive
// its page or run as its child (app-protocol.js says why).
if (AppProtocol.drivenFromOutside({ packaged: app.isPackaged, testBuild: require('./package.json').testBuild === true, hasSwitch: (s) => app.commandLine.hasSwitch(s) })) app.exit(1);

// The app's data (sign-in, saved keys, recent folders) and the Keychain
// item that encrypts its saved keys are named after app.getName(). The
// development app has always used the package name, so the built app, shown
// as LaForge, keeps it: both read and write the same folder and keys.
// Before anything reads a path or the key store.
const DATA_NAME = 'nice-spaceship-desktop';
app.setName(DATA_NAME);
// The built app's id (appId in electron-builder.config.js; a test holds the
// two together). The Windows installer stamps it on the Start menu and
// desktop shortcuts, so the running app must say the same one: under
// Electron's default id Windows does not tie the window or its
// notifications to the shortcut, and a pinned one gets a second taskbar
// button.
const APP_ID = 'com.laforgeos.desktop';
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
// --user-data-dir (a throwaway profile for testing) still wins.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', path.join(app.getPath('appData'), DATA_NAME));
app.setAboutPanelOptions({ applicationName: 'LaForge', applicationVersion: require('./package.json').version });
// One app per data folder: the built app and `npm start` share it, and two
// at once would fight over its sign-in and saved files. A second launch
// shows the first one's window instead.
if (!app.requestSingleInstanceLock()) app.exit(0);
// Opened while macOS is putting in an update: leave, or the update is
// given up. LaForge opens by itself when it is in (auto-update.js).
const UPDATES_ITSELF = app.isPackaged && process.platform === 'darwin' && require('./package.json').autoUpdate === true;
const pendingInstall = UPDATES_ITSELF ? createPendingInstall({
  file: path.join(app.getPath('userData'), 'update-ready.json'),
  version: app.getVersion(),
  appPath: path.resolve(process.execPath, '..', '..', '..'),
  bundleId: APP_ID,
  log: (m) => console.warn('[update]', m),
}) : null;
if (pendingInstall && pendingInstall.standAside()) app.exit(0);
app.on('second-instance', (_event, argv) => {
  // On Windows a laforge:// link starts a second LaForge with the link
  // among its arguments: it comes here instead (app-link.js).
  const link = AppLink.linkFromArgv(argv);
  if (link) { _appLink(link); return; }
  // Before the app is ready there is no window to show yet: it opens its own.
  if (!app.isReady()) return;
  _bringForward();
});

// laforge:// links: the user's browser handing a sign-in back (app-link.js).
// The built app is the one that answers them. The development app takes
// them over only when asked (LAFORGE_DEV_APP_LINKS=1), so `npm start` does
// not quietly become the handler in place of the installed app.
// The copy from the Microsoft Store has them declared in its package, which
// Windows reads when it is installed.
let _readyForWindows = false;
const appLinks = AppLink.createLinkQueue();
const fromStore = process.platform === 'win32' && !!process.windowsStore;
if (app.isPackaged && !fromStore) app.setAsDefaultProtocolClient(AppLink.SCHEME);
else if (process.env.LAFORGE_DEV_APP_LINKS === '1') {
  // Electron run on this folder: the link must start it with the folder too.
  app.setAsDefaultProtocolClient(AppLink.SCHEME, process.execPath, [path.resolve(process.argv[1] || '.')]);
}
// A Mac hands links to the running app (or starts it with one, before it is
// ready), whatever its arguments.
app.on('open-url', (event, url) => { event.preventDefault(); _appLink(url); });
// Windows and Linux start the app with the link as an argument.
{ const first = AppLink.linkFromArgv(process.argv); if (first) appLinks.push(AppLink.parseAppLink(first)); }

function _appLink(url) {
  const link = AppLink.parseAppLink(url);
  if (!link) return;
  appLinks.push(link);
  // Before the app is ready the window isn't there: the page takes the link
  // when it starts.
  if (!_readyForWindows) return;
  _bringForward();
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('desktop:app-link');
}

function _bringForward() {
  // On a Mac the app stays running with its window closed: open it again.
  if (!mainWindow) { createWindow(); return; }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// nice://app/app/…, /public/… and /assets/… are served from the repository
// root, or from web/ in the built app's archive (electron-builder.config.js).
const ROOT = path.join(__dirname, app.isPackaged ? 'web' : '..');

// Must run before the app is ready: nice:// behaves like https (a real
// origin for storage, fetch and the CSP) instead of an opaque file page.
protocol.registerSchemesAsPrivileged([
  { scheme: AppProtocol.SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Chromium stops drawing a window that other windows cover, and a page it
// isn't drawing can't take clicks. Code's agent works in its browser while
// the user is in other apps, so NICE's window keeps drawing when covered.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

// The origin the edge functions answer with when they don't recognise the
// caller's: nicespaceship.ai today, laforgeos.com once their fallback moves.
const SITE_ORIGINS = ['https://nicespaceship.ai', 'https://laforgeos.com'];
const APP_PAGE = AppProtocol.ORIGIN + '/app/';
// Links NICE opens in the user's own apps: the web, mail and phone.
const EXTERNAL = /^(https?|mailto|tel):/i;

// Only NICE's own page, its main frame, gets a permission, and only these:
// the microphone (dictation), notifications, and writing to the clipboard.
function _allowed(permission, { url, isMainFrame, mediaTypes } = {}) {
  if (!isMainFrame || !String(url || '').startsWith(APP_PAGE)) return false;
  if (permission === 'media') return Array.isArray(mediaTypes) && mediaTypes.length > 0 && mediaTypes.every(t => t === 'audio');
  return permission === 'notifications' || permission === 'clipboard-sanitized-write';
}

function serveApp() {
  protocol.handle(AppProtocol.SCHEME, async (request) => {
    const url = new URL(request.url);
    // nice://app/ itself (where location.href = '/' lands) is the app.
    if (url.host === AppProtocol.HOST && (url.pathname === '/' || url.pathname === '')) {
      return new Response(null, { status: 302, headers: { location: APP_PAGE, 'content-security-policy': AppProtocol.CSP } });
    }
    const hit = AppProtocol.resolveAppRequest(request.url, ROOT);
    const notFound = () => new Response('Not found', { status: 404, headers: AppProtocol.fileHeaders('text/plain; charset=utf-8', AppProtocol.CSP) });
    if (!hit) return notFound();
    try {
      const body = await fs.promises.readFile(hit.file);
      const csp = hit.isDocument ? AppProtocol.cspFor(body.toString('utf8'), hit) : AppProtocol.CSP;
      return new Response(body, { headers: AppProtocol.fileHeaders(hit.mime, csp) });
    } catch {
      return notFound();
    }
  });

  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(_allowed(permission, { url: details && details.requestingUrl, isMainFrame: details && details.isMainFrame, mediaTypes: details && details.mediaTypes }));
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    const url = (details && (details.requestingUrl || details.embeddingOrigin)) || requestingOrigin;
    const mediaTypes = details && details.mediaType ? [details.mediaType] : undefined;
    return _allowed(permission, { url: String(url || '').startsWith(AppProtocol.ORIGIN) ? APP_PAGE : url, isMainFrame: !details || details.isMainFrame !== false, mediaTypes });
  });

  // NICE's edge functions allow the website's origin by name. The desktop
  // page's origin is nice://app, so answer for it the same way, only on
  // NICE's own API hosts. A page in the preview frame gains nothing: its
  // own origin still does not match.
  ses.webRequest.onHeadersReceived({ urls: AppProtocol.API_HOSTS.map(h => 'https://' + h + '/*') }, (details, callback) => {
    const headers = details.responseHeaders || {};
    const key = Object.keys(headers).find(k => k.toLowerCase() === 'access-control-allow-origin');
    if (key && headers[key] && SITE_ORIGINS.includes(headers[key][0])) headers[key] = [AppProtocol.ORIGIN];
    callback({ responseHeaders: headers });
  });
}

let mainWindow = null;
let tray = null;

// Every message box goes through here. For its title: Windows shows one in
// the box's title bar, and with none given it shows the app's name, which
// is the data folder's (DATA_NAME); macOS shows no title. And for where it
// opens: on the window when that is in view, else by itself, since a box
// attached to a window that is put away or minimized may never be seen.
function _messageBox(win, options) {
  const onWindow = win && !win.isDestroyed() && win.isVisible() ? win : undefined;
  return dialog.showMessageBox(onWindow, { title: 'LaForge', ...options });
}

// On a Mac, closing the window puts it away (see createWindow). These say
// when a close is for good: LaForge is quitting, or restarting to install
// an update.
let _quitting = false;
let _installing = false;

/* ── The window's size and place ──
   Kept in the data folder (window-state.json) and used the next time the
   window is made, so it comes back where the user left it, as large as it
   was. The file is never trusted: a screen may have been unplugged since,
   and anyone can write the file. */
const WINDOW_SIZE = { width: 1200, height: 800 };
const WINDOW_MIN = { width: 800, height: 600 };
const WINDOW_KEEP_MS = 500; // after the last move or resize of a drag
const STORE_KEEP_MS = 15000;
const _windowFile = () => path.join(app.getPath('userData'), 'window-state.json');

/**
 * The window to open: { width, height, maximized }, with x and y when what
 * was kept is still on a screen. `saved` is whatever the file held;
 * `displays` the screens connected now (each with its workArea). A kept
 * rectangle is fitted to the screen it lies on most: no smaller than the
 * smallest window, no larger than the screen, and all of it on the screen.
 * Anything else (nothing kept, not four numbers, on no screen any more)
 * gives the usual size, and the system places it.
 */
function windowBounds(saved, displays) {
  const usual = { ...WINDOW_SIZE, maximized: false };
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return usual;
  if (![saved.x, saved.y, saved.width, saved.height].every(num) || saved.width <= 0 || saved.height <= 0) return usual;
  const areas = (Array.isArray(displays) ? displays : []).map(d => d && d.workArea)
    .filter(a => a && [a.x, a.y, a.width, a.height].every(num) && a.width > 0 && a.height > 0);
  const span = (from, size, aFrom, aSize) => Math.max(0, Math.min(from + size, aFrom + aSize) - Math.max(from, aFrom));
  let on = null;
  let most = 0;
  for (const a of areas) {
    const shared = span(saved.x, saved.width, a.x, a.width) * span(saved.y, saved.height, a.y, a.height);
    if (shared > most) { most = shared; on = a; }
  }
  if (!on) return usual;
  const fit = (v, lo, hi) => Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)));
  const width = fit(saved.width, WINDOW_MIN.width, on.width);
  const height = fit(saved.height, WINDOW_MIN.height, on.height);
  return {
    x: fit(saved.x, on.x, on.x + on.width - width),
    y: fit(saved.y, on.y, on.y + on.height - height),
    width, height,
    maximized: saved.maximized === true,
  };
}

function _keptWindow() {
  try { return JSON.parse(fs.readFileSync(_windowFile(), 'utf8')); } catch { return null; }
}

// Writes down where the window is, when that has changed. Its size and
// place are the ones it has when not maximized, minimized or full screen
// (getNormalBounds), so a window closed maximized opens maximized over the
// size it had before.
let _windowKept = '';
function _keepWindow(win) {
  try {
    if (win.isDestroyed()) return;
    const b = win.getNormalBounds();
    const text = JSON.stringify({ x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() });
    if (text === _windowKept) return;
    fs.writeFileSync(_windowFile(), text);
    _windowKept = text;
  } catch { /* not kept this time: the next window opens where the last kept one was */ }
}

// The menu a right-click opens on a page, the app's own or one in Code's
// browser: Copy, Paste, spelling, links (app-menu.js).
function _contextMenu(win, contents, params) {
  const template = contextMenuTemplate(params, {
    replace: (word) => contents.replaceMisspelling(word),
    learn: (word) => contents.session.addWordToSpellCheckerDictionary(word),
    open: (url) => { if (EXTERNAL.test(url)) shell.openExternal(url); },
    copy: (text) => clipboard.writeText(text),
  });
  if (template.length) Menu.buildFromTemplate(template).popup({ window: win });
}

function createWindow() {
  let displays = [];
  try { displays = screen.getAllDisplays(); } catch { /* no screen to read: the usual window */ }
  const { maximized, ...bounds } = windowBounds(_keptWindow(), displays);
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    title: 'LaForge',
    backgroundColor: '#080808',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      additionalArguments: ['--nice-version=' + require('./package.json').version],
    },
    // macOS: no title bar, with the window buttons centred in the app's
    // 52px header row; the page leaves room for them (html.desktop-mac in
    // app.css). Windows and Linux keep their own frame, with the menu bar
    // hidden until Alt.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 20 } }
      : { autoHideMenuBar: true, icon: path.join(__dirname, 'icons', 'app.png') }),
    show: false,
  });

  // Load NICE through nice:// (see app-protocol.js)
  // /app/ (not /app/index.html): the page's links resolve against <base href="/app/">,
  // so loading /app/ keeps in-app links as hash changes from the first click.
  mainWindow.loadURL(APP_PAGE);

  // The window only ever shows NICE's own pages; web links open in the
  // user's browser.
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(AppProtocol.ORIGIN + '/')) {
      e.preventDefault();
      if (EXTERNAL.test(url)) shell.openExternal(url);
    }
  });
  // Only NICE's own page can open windows: the preview frame has no
  // allow-popups and agent HTML no permissions at all.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (EXTERNAL.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Commands started by a page stop when that page goes away: a reload, a
  // crash or the window closing. The open folder stays open. A link to
  // another site also starts a navigation, but will-navigate cancels it and
  // the page stays, so its commands keep running.
  const contents = mainWindow.webContents;
  const contentsId = contents.id;
  // Code's browser goes with the page too: a new page starts with none.
  AppProtocol.stopWhenPageGoes(contents, () => {
    working.delete(contentsId);
    const ws = workspaces.get(contentsId);
    if (ws) ws.killAll();
    terminals.killAll(contentsId);
    _closeBrowser(contentsId);
    _closeComputer(contentsId);
    _closeCodex(contentsId);
    macSignIn?.cancel();
  });

  const win = mainWindow;
  contents.on('context-menu', (e, params) => _contextMenu(win, contents, params));

  // A page that dies (out of memory, say) leaves an empty window that
  // nothing in the app brings back, so it is started again. One that dies
  // again soon after is asked about: it could go round for ever.
  let diedAt = 0;
  contents.on('render-process-gone', (e, { reason }) => {
    if (_quitting || reason === 'clean-exit') return;
    const again = Date.now() - diedAt < 60000;
    diedAt = Date.now();
    const start = () => { if (!win.isDestroyed()) contents.reload(); };
    // Not from inside the event: the page is still being cleared away.
    if (!again) { setImmediate(start); return; }
    _messageBox(win, {
      type: 'error',
      message: 'LaForge stopped working',
      detail: 'Your chats and files are kept.',
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 0,
    }).then(({ response }) => { if (response === 1) app.quit(); else start(); }, () => {});
  });

  // Show when ready (prevents white flash). Maximized here and not when the
  // window is made: maximize() shows a window that is not yet on screen.
  mainWindow.once('ready-to-show', () => {
    if (maximized) mainWindow.maximize();
    mainWindow.show();
  });

  // Where the window is gets written down a moment after it stops moving
  // (a drag sends a stream of these), and at once when it closes or, on a
  // Mac, is put away.
  let keepSoon = null;
  const keepLater = () => { clearTimeout(keepSoon); keepSoon = setTimeout(() => _keepWindow(win), WINDOW_KEEP_MS); };
  for (const moved of ['resize', 'move', 'maximize', 'unmaximize']) win.on(moved, keepLater);
  win.on('close', () => { clearTimeout(keepSoon); _keepWindow(win); });

  // Chats live in the page's own storage, which the browser writes to disk
  // when it suits it, a minute or two later: a crash or an empty battery in
  // between took the newest ones. Written every few seconds, and at once
  // when the window or the computer is left.
  const keepStore = () => { if (!contents.isDestroyed()) contents.session.flushStorageData(); };
  const storeTimer = setInterval(keepStore, STORE_KEEP_MS);
  for (const left of ['blur', 'hide', 'session-end']) win.on(left, keepStore);
  for (const left of ['suspend', 'lock-screen']) powerMonitor.on(left, keepStore);

  // On a Mac the app stays in the Dock and the menu bar when its window is
  // closed, so it looks as if it were still working. Closing the window
  // (Cmd+W, the red button) therefore only puts it away: the page lives on,
  // and with it Code's run, a reply on its way and the terminals. The Dock,
  // the menu bar icon and a second start show it again. It closes for good
  // when LaForge quits. Elsewhere closing the window quits the app, so it
  // asks there as quitting does (_asksFirst).
  // Computer control does not live on: the apps the user allowed were
  // allowed "until you reload or close LaForge", and with no window on
  // screen nothing but the bar would say the mouse and keyboard are still
  // in use. It ends here, as it did when closing destroyed the page; what
  // the page asks for next starts with no app allowed.
  win.on('close', (e) => {
    if (_quitting || _installing) return;
    if (process.platform !== 'darwin') { _asksFirst(e); return; }
    e.preventDefault();
    _closeComputer(contentsId);
    if (codexHosts.has(contentsId)) _codexRevoked(contents);
    _closeCodex(contentsId);
    // Hidden while full screen, a window leaves its black Space behind.
    if (win.isFullScreen()) {
      win.once('leave-full-screen', () => win.hide());
      win.setFullScreen(false);
    } else {
      win.hide();
    }
  });

  mainWindow.on('closed', () => {
    clearTimeout(keepSoon);
    clearInterval(storeTimer);
    for (const left of ['suspend', 'lock-screen']) powerMonitor.off(left, keepStore);
    working.delete(contentsId);
    const ws = workspaces.get(contentsId);
    if (ws) _retire(ws);
    workspaces.delete(contentsId);
    terminals.killAll(contentsId);
    _closeBrowser(contentsId);
    _closeComputer(contentsId);
    _closeCodex(contentsId);
    mainWindow = null;
    // Computer control's bar is a window too: left behind, hidden, it
    // would keep the app from quitting on Windows once this one is closed.
    if (_bar) { _bar.destroy(); _bar = null; }
  });
}

/* ── Code bridge ──
   One workspace per window. A folder becomes one only after the user picks
   it in the native folder dialog; after that it is on the recent folders
   list, which the page can reopen by id (with the broad-folder warning
   again) but never extend with a path of its own.
   Each call answers { ok, value } or { ok:false, error:{ code, message } },
   and only NICE's own page (the main frame on nice://app/app/) may call. */
const workspaces = new Map();
// Workspaces no window holds any more whose processes are still being
// stopped, so quitting can still kill them.
const retired = new Set();

function _retire(ws) {
  ws.killAll();
  for (const r of retired) if (!r.busy) retired.delete(r);
  if (ws.busy) retired.add(ws);
}

// The SIGKILL that follows a SIGTERM runs on a timer, which dies with the
// app: on quit every process group gets SIGKILL at once instead.
function _killEverything() {
  for (const ws of [...workspaces.values(), ...retired]) ws.killAll({ hard: true });
  terminals.killAll();
}

/* Quitting ends what Code is doing part way, and so does a restart to
   install an update, so each is asked about first.
   The page says when a turn is under way: a model at work between two
   commands counts too, and only the page knows of it. */
const working = new Set();   // webContents ids
let _quitAgreed = false;
let _quitAsked = false;

// Whether the user goes on although Code is still working.
async function _stopsCode(button, detail) {
  const { response } = await _messageBox(mainWindow, {
    type: 'question', message: 'Code is still working', detail, buttons: [button, 'Cancel'], defaultId: 1, cancelId: 1,
  });
  return response === 0;
}

// Holds back a quit, or the close that leads to one, until the user agrees.
function _asksFirst(e) {
  if (!working.size || _quitAgreed || _installing) return false;
  e.preventDefault();
  if (_quitAsked) return true;
  _quitAsked = true;
  _bringForward();
  _stopsCode('Quit', 'If you quit now, it stops part way.').then((yes) => {
    _quitAsked = false;
    if (!yes) return;
    _quitAgreed = true;
    app.quit();
  }, () => { _quitAsked = false; });
  return true;
}

function _fromApp(event) {
  const frame = event.senderFrame;
  return !!frame && frame === event.sender.mainFrame && AppProtocol.isAppPage(frame.url);
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!_fromApp(event)) return { ok: false, error: { code: 'EFORBIDDEN', message: 'Not allowed from this page.' } };
    try {
      return { ok: true, value: await fn(event, ...args) };
    } catch (e) {
      return { ok: false, error: serializeError(e) };
    }
  });
}

function _workspace(event) {
  const ws = workspaces.get(event.sender.id);
  if (!ws) throw Object.assign(new Error('No folder is open. Open one first.'), { code: 'ENOWORKSPACE' });
  return ws;
}

// Scope native Codex consent to this app page. A preview frame or Code's
// browser can neither initiate requests nor inherit an approved thread.
const codexHosts = new Map();
function _codexRevoked(contents) {
  if (!contents.isDestroyed()) contents.send('codex:closed');
}
function _closeCodex(id) {
  codexHosts.get(id)?.close();
  codexHosts.delete(id);
}
function codex(event) {
  const win = mainWindow;
  if (!win || win.isDestroyed() || win.webContents !== event.sender || !win.isVisible()) {
    throw new CodeHostError('EFORBIDDEN', 'Open LaForge to use Control.');
  }
  const id = event.sender.id;
  if (!codexHosts.has(id)) {
    codexHosts.set(id, createCodexHost({
      revoked: () => _codexRevoked(win.webContents),
      confirm: async ({ message, detail, button, signal }) => {
        const result = await _messageBox(win, {
          type: 'question', message, detail, buttons: ['Cancel', button], defaultId: 0, cancelId: 0, signal,
        });
        return !signal.aborted && result.response === 1 && !win.isDestroyed() && win.isVisible();
      },
    }));
  }
  return codexHosts.get(id);
}
handle('codex:list', (event, cursor) => codex(event).list(cursor));
handle('codex:read', (event, id) => codex(event).read(id));
handle('codex:send', (event, id, text) => codex(event).send(id, text));
handle('codex:stop', (event, id) => codexHosts.get(event.sender.id)?.stop(id) || false);
handle('codex:close', (event, id) => id == null ? _closeCodex(event.sender.id) : codexHosts.get(event.sender.id)?.close(id));

// The window's workspace for a call that works in its folder. A folder
// renamed, moved or deleted while it is open here would fail each call in
// its own way ("no such file", "leads outside the workspace", a terminal
// that ends at once), so the agent takes a file for missing and writes it
// again. Said once, as what it is. The folder stays this window's: put
// back, or its drive plugged in again, it works as before.
// Looking takes a moment, long on a slow or sleeping drive, in which the
// page can reload, the window close or another folder be opened. Each of
// those ends with the workspace's killAll, and what was asked for before
// it must not start after it: nothing would stop that command or terminal
// any more. So the call is refused when a killAll came while it looked.
async function _workspaceThere(event) {
  const ws = _workspace(event);
  const gen = ws.generation;
  const gone = await ws.gone();
  if (ws.generation !== gen || workspaces.get(event.sender.id) !== ws) throw new CodeHostError('ESTOPPED', 'Stopped: the page reloaded or the folder changed.');
  if (gone) {
    throw Object.assign(new Error((path.basename(ws.root) || ws.root) + ' is not there any more. It may have been moved, renamed or deleted. Open it again from where it is now.'), { code: 'EFOLDERGONE' });
  }
  return ws;
}

const _describe = (ws) => ws ? { root: ws.root, name: path.basename(ws.root) || ws.root } : null;

// Opens a folder as this window's workspace after the broad-folder warning,
// and puts it at the top of the recent folders. null when the user backs out.
async function _openWorkspace(event, dir) {
  const win = BrowserWindow.fromWebContents(event.sender);
  // Judged by the real path: /Volumes/Macintosh HD is the whole disk.
  const broad = await Workspace.isBroad(dir);
  if (broad) {
    const what = { disk: 'your whole disk', home: 'your whole home folder', 'above-home': 'the folder that holds your home folder', volume: 'a whole drive' }[broad] || 'a folder this broad';
    const ok = await _messageBox(win, {
      type: 'warning',
      buttons: ['Choose another folder', 'Open anyway'],
      defaultId: 0,
      cancelId: 0,
      message: 'Give Code ' + what + '?',
      detail: 'Code can read and change every file inside the folder you open, and run commands there. A project folder is safer.',
    });
    if (ok.response !== 1) return null;
  }
  const ws = await Workspace.open(dir);
  const old = workspaces.get(event.sender.id);
  if (old) _retire(old);
  // The old folder's terminals go with it: a new one starts in the new folder.
  terminals.killAll(event.sender.id);
  workspaces.set(event.sender.id, ws);
  try { recentFolders().add(ws.root); } catch {}
  return _describe(ws);
}

// Where the folder dialog starts: beside the folder open now, or the one
// opened last, else the home folder. Electron starts it in Downloads otherwise.
function _dialogStart(event) {
  const ws = workspaces.get(event.sender.id);
  let root = ws && ws.root;
  if (!root) { try { root = (recentFolders().list()[0] || {}).root; } catch {} }
  const dir = root && path.dirname(root);
  return dir && fs.existsSync(dir) ? dir : app.getPath('home');
}

handle('code:open-folder', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const pick = await dialog.showOpenDialog(win, { title: 'Open a folder for Code', defaultPath: _dialogStart(event), properties: ['openDirectory', 'createDirectory'] });
  if (pick.canceled || !pick.filePaths[0]) return null;
  return _openWorkspace(event, pick.filePaths[0]);
});

/* Recent folders: the page sees ids, names and paths, and opens one only by
   its id, so it can never hand the app a path of its own. */
let _recent = null;
const recentFolders = () => _recent || (_recent = createRecentFolders({ file: path.join(app.getPath('userData'), 'recent-folders.json') }));

function _recentEntry(id) {
  const entry = typeof id === 'string' ? recentFolders().get(id) : null;
  if (!entry) throw Object.assign(new Error('That folder is no longer in the list.'), { code: 'ENORECENT' });
  return entry;
}

// A listed folder that is still on disk.
function _presentEntry(id) {
  const entry = _recentEntry(id);
  if (!fs.existsSync(entry.root)) throw Object.assign(new Error(entry.name + ' is not there any more. It may have been moved or deleted; its menu can remove it from the list.'), { code: 'ENOENT' });
  return entry;
}

// Whether a newer release is out. A Mac release signed with the Developer
// ID updates itself (auto-update.js): the page says so once the update is
// ready, with a Restart button. Elsewhere the page shows a banner that links
// to the download page (update-check.js).
const updateCheck = createUpdateCheck({ current: app.getVersion() });
const autoUpdate = _autoUpdate();
function _autoUpdate() {
  if (!UPDATES_ITSELF) return null;
  try {
    return createAutoUpdate({
      updater: require('electron-updater').autoUpdater,
      onReady: (version) => {
        pendingInstall.note(version);
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) w.webContents.send('desktop:update-ready', { current: app.getVersion(), latest: version });
        }
      },
      // macOS turned the update away: the page takes Restart back and
      // links to the download page instead.
      onRefused: (version) => {
        pendingInstall.forget();
        // No restart follows: closing the window puts it away again.
        _installing = false;
        for (const w of BrowserWindow.getAllWindows()) {
          if (!w.isDestroyed()) w.webContents.send('desktop:update-refused', { current: app.getVersion(), latest: version, newer: true, url: DOWNLOAD_URL });
        }
      },
      log: (m) => console.warn('[update]', m),
    });
  } catch (e) {
    console.warn('[update] off:', e.message);
    return null;
  }
}
handle('desktop:latest-release', async () => {
  // The Store installs its updates: no banner for one.
  if (fromStore) return null;
  if (!autoUpdate) return updateCheck.check();
  // The update downloads by itself: the page needs no Download link, only
  // a Restart once it's ready.
  const st = autoUpdate.state();
  if (st.status === 'ready') return { current: app.getVersion(), latest: st.version, newer: true, url: DOWNLOAD_URL, auto: true, ready: true };
  // Out, and not something this copy can install: the Download link.
  if (st.status === 'refused') return { current: app.getVersion(), latest: st.version, newer: true, url: DOWNLOAD_URL };
  const answer = await updateCheck.check();
  // When updating failed, the banner's Download link is the way.
  if (st.status === 'error') return answer;
  return answer && { ...answer, auto: true, ready: false };
});
// Restarts to install a ready update; false when there is none, null when the
// user would rather let Code finish. The updater closes every window before
// the app hears that it is quitting, so the Mac window has to know now that
// this close is for good, or it would only be put away and the restart would
// wait for ever.
async function _installUpdate() {
  if (!autoUpdate) return false;
  if (working.size && !await _stopsCode('Restart', 'If you restart now, it stops part way. The update also goes in the next time you quit.')) return null;
  _installing = true;
  if (!autoUpdate.install()) _installing = false;
  return _installing;
}
handle('desktop:install-update', () => _installUpdate());

// The laforge:// links that came in, each handed over once (app-link.js).
handle('desktop:take-app-links', () => appLinks.take());

// Keep the browser return in this Mac session, even with two copies installed.
const macSignIn = process.platform === 'darwin' ? require('./mac-sign-in').createMacSignIn(
  path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, 'native', 'bin'), 'laforge-sign-in')
) : null;
if (macSignIn) {
  handle('desktop:google-sign-in', async (_event, url) => {
    try { return await macSignIn.start(url); }
    finally { if (!_quitting) _bringForward(); }
  });
}

// A connector's sign-in happens in the user's own browser, where the
// provider's pages and saved passwords are. The server makes a one-time,
// short-lived start link for this signed-in user; the browser opening it
// gets the cookie the server's callback checks, so the flow is bound to that
// browser as on the website. Asked from here, not the page, so no cookie or
// cross-origin rule of the app's own page is involved, and only that start
// link is ever opened.
const CONNECT_API = 'https://' + AppProtocol.API_HOSTS[0];
handle('desktop:connector-start', async (_event, service, token) => {
  if (typeof service !== 'string' || !AppLink.SERVICE.test(service) || typeof token !== 'string' || !token || token.length > 8192) {
    throw new CodeHostError('EINVAL', 'Not a connector this app can sign in to.');
  }
  let url, status, unconfigured = false;
  try {
    const res = await fetch(`${CONNECT_API}/functions/v1/${service}-oauth/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ desktop: true }),
      signal: AbortSignal.timeout(20000),
    });
    status = res.status;
    if (res.ok) url = (await res.json())?.url;
    else if (status === 503) unconfigured = (await res.json())?.code === 'not_configured';
  } catch { /* said below */ }
  if (unconfigured) throw new CodeHostError('ENOTCONFIGURED', 'Provider login is not set up yet. Choose manual setup.');
  if (!AppLink.isStartLink(url, CONNECT_API, service)) {
    const error = new CodeHostError('ESTART', 'Could not start signing in.');
    if (status >= 400) error.status = status;
    throw error;
  }
  await shell.openExternal(url);
  return true;
});

// The browser finished; the server holds that sign-in until this app's user
// claims it (laforge://connected?…&claim=…). Only the user the flow was
// started for can, so a start link someone forwarded connects nothing.
handle('desktop:connector-claim', async (_event, service, claim, token) => {
  if (typeof service !== 'string' || !AppLink.SERVICE.test(service) || typeof claim !== 'string' || !AppLink.CLAIM.test(claim)
    || typeof token !== 'string' || !token || token.length > 8192) {
    throw new CodeHostError('EINVAL', 'Not a sign-in this app can finish.');
  }
  let res = null;
  try {
    res = await fetch(`${CONNECT_API}/functions/v1/${service}-oauth/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ claim }),
      signal: AbortSignal.timeout(30000),
    });
  } catch { /* said below */ }
  if (res && res.ok) {
    const body = await res.json().catch(() => null);
    // Consent is only the first step for a project. Hand the page a
    // short-lived selection ID, never the provider's credentials.
    if (service === 'cf-pages' || service === 'supabase') {
      if (typeof body?.setup === 'string' && AppLink.CLAIM.test(body.setup)) return { setup: body.setup };
      throw new CodeHostError('ECLAIM', 'Could not start project selection.');
    }
    // Google's boxes left unticked, for the page to name.
    if (body && body.connected === true) return body.missing ? { missing: String(body.missing) } : true;
  }
  const status = res ? res.status : 0;
  if (status === 403) throw new CodeHostError('EOTHERACCOUNT', 'This sign-in was started for a different LaForge account.');
  if (status === 404) throw new CodeHostError('EEXPIRED', 'This sign-in expired.');
  if (status === 422 && (service === 'cf-pages' || service === 'supabase')) throw new CodeHostError('EACCESS', 'Review access and select a project.');
  if (status === 422) throw new CodeHostError('ENOTHING', 'No box was ticked.');
  throw new CodeHostError('ECLAIM', 'Could not finish connecting.');
});

handle('code:recent', (event) => {
  const ws = workspaces.get(event.sender.id);
  return recentFolders().list().map(e => ({ ...e, current: !!ws && ws.root === e.root }));
});
handle('code:open-recent', async (event, id) => {
  return _openWorkspace(event, _presentEntry(id).root);
});
handle('code:forget-recent', (event, id) => recentFolders().remove(_recentEntry(id).id));
handle('code:reveal-recent', (event, id) => { shell.showItemInFolder(_presentEntry(id).root); return true; });
handle('code:workspace', (event) => _describe(workspaces.get(event.sender.id)));
handle('code:read', async (event, p, opts) => (await _workspaceThere(event)).readFile(p, opts || {}));
handle('code:write', async (event, p, content, opts) => {
  const o = opts || {};
  return (await _workspaceThere(event)).writeFile(p, content, { overwrite: o.overwrite, lineEndings: o.lineEndings, seen: o.seen, append: o.append });
});
handle('code:edit', async (event, p, oldText, newText, opts) => (await _workspaceThere(event)).editFile(p, oldText, newText, opts || {}));
// list() takes where to list on from (a count of entries), for a folder
// with more in it than one listing holds. Only that gets through, and only
// as a whole number that is not negative: anything else lists from the
// first entry.
function _listOpts(opts) {
  const offset = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts.offset : undefined;
  return typeof offset === 'number' && Number.isFinite(offset) && offset >= 0 ? { offset: Math.floor(offset) } : {};
}
handle('code:list', async (event, p, opts) => (await _workspaceThere(event)).listDir(p || '.', _listOpts(opts)));
handle('code:search', async (event, pattern, opts) => (await _workspaceThere(event)).search(pattern, opts || {}));
// Tags the page called off before their run had an id, per page.
const cancelledTags = new Map();
const _cancelled = (sender) => {
  if (!cancelledTags.has(sender.id)) cancelledTags.set(sender.id, new Set());
  return cancelledTags.get(sender.id);
};

handle('code:run', async (event, command, opts) => {
  const sender = event.sender;
  const o = opts || {};
  const tag = runTag(o.tag);
  return (await _workspaceThere(event)).run(command, {
    timeoutMs: o.timeoutMs,
    cwd: o.cwd,
    shouldStart: () => !(tag != null && _cancelled(sender).delete(tag)),
    // `tag` comes back on every event so the page can tell its runs apart.
    onData: (d) => { if (!sender.isDestroyed()) sender.send('code:run-data', { ...d, tag }); },
  });
});
// A turn of Code's has started (true) or ended: quitting asks in between.
handle('code:working', (event, on) => {
  if (on === true) working.add(event.sender.id); else working.delete(event.sender.id);
  return true;
});
// What the page stored (the chats, Code's conversations) goes to disk within
// two seconds, once for all of it. The browser puts that off, by half a minute
// when a lot is written, and a crash or a forced quit meanwhile would take it.
const flushing = new Set();
handle('code:flush', (event) => {
  const stored = event.sender.session;
  if (flushing.has(stored)) return true;
  flushing.add(stored);
  setTimeout(() => { flushing.delete(stored); stored.flushStorageData(); }, 2000);
  return true;
});
handle('code:kill', (event, id) => _workspace(event).kill(id));
handle('code:cancel', (event, tag) => {
  const t = runTag(tag);
  if (t == null) return false;
  const set = _cancelled(event.sender);
  set.add(t);
  if (set.size > 100) set.delete(set.values().next().value);
  return true;
});

/* ── Code's terminal (pty-host.js) ──
   Shells on pseudo-terminals, started in the window's open folder. Output
   goes as 'term:data' { id, data } and the end as 'term:exit'
   { id, exitCode }, only to the page that opened the terminal; they end
   when its folder changes or the page goes. */
const terminals = createPtyHost();
handle('term:open', async (event, opts) => {
  // In a folder that is gone a shell starts and ends at once, with no word
  // of why: the page shows this sentence instead.
  const ws = await _workspaceThere(event);
  const sender = event.sender;
  const send = (channel, payload) => { if (!sender.isDestroyed()) sender.send(channel, payload); };
  const o = opts || {};
  return terminals.open(sender.id, { cwd: ws.root, cols: o.cols, rows: o.rows }, {
    onData: (id, data) => send('term:data', { id, data }),
    onExit: (id, e) => send('term:exit', { id, exitCode: e.exitCode }),
  });
});
handle('term:write', (event, id, data) => terminals.write(event.sender.id, id, data));
handle('term:resize', (event, id, cols, rows) => terminals.resize(event.sender.id, id, cols, rows));
handle('term:kill', (event, id) => terminals.kill(event.sender.id, id));

/* ── Your own API keys (llm-host.js) ── */
let _llm = null;
const llm = () => _llm || (_llm = createLlmHost({ file: path.join(app.getPath('userData'), 'provider-keys.json'), safeStorage }));
handle('llm:providers', () => llm().providers());
handle('llm:set-key', (event, provider, key) => llm().setKey(provider, key));
handle('llm:clear-key', (event, provider) => llm().clearKey(provider));
handle('llm:models', (event, provider, opts) => llm().models(provider, { withTotal: !!(opts && opts.withTotal === true) }));
handle('llm:add-endpoint', (event, endpoint) => llm().addEndpoint(endpoint));
handle('llm:chat', (event, body) => llm().chat(body));

/* A streamed reply: each piece of text goes, as 'llm:delta' { id, text },
   only to the page that asked, under the id it chose; llm:stop aborts that
   page's own stream with that id, in the provider request itself. A page
   that goes (closed, reloaded, navigated) stops its streams. The key never
   leaves this process. */
const llmStreams = new Map(); // webContents id → Map(stream id → AbortController)
const STREAM_ID = /^[A-Za-z0-9_-]{1,64}$/;
function _llmStreamsOf(sender) {
  let m = llmStreams.get(sender.id);
  if (!m) {
    m = new Map();
    llmStreams.set(sender.id, m);
    const stopAll = () => { for (const c of m.values()) c.abort(); m.clear(); };
    sender.once('destroyed', () => { stopAll(); llmStreams.delete(sender.id); });
    // A reload, a crash or a new page (not a hash change, nor a link to
    // another site, which is cancelled and leaves the page), as for Code.
    AppProtocol.stopWhenPageGoes(sender, stopAll);
  }
  return m;
}
handle('llm:chat-stream', async (event, id, body) => {
  if (typeof id !== 'string' || !STREAM_ID.test(id)) throw Object.assign(new Error('A stream needs an id.'), { code: 'EINVAL' });
  const sender = event.sender;
  const mine = _llmStreamsOf(sender);
  if (mine.has(id)) throw Object.assign(new Error('That stream is already running.'), { code: 'EINVAL' });
  const ctl = new AbortController();
  mine.set(id, ctl);
  try {
    return await llm().chatStream(body, {
      signal: ctl.signal,
      onText: (text) => { if (!sender.isDestroyed() && !ctl.signal.aborted) sender.send('llm:delta', { id, text }); },
    });
  } finally {
    if (mine.get(id) === ctl) mine.delete(id);
  }
});
handle('llm:stop', (event, id) => {
  const ctl = typeof id === 'string' ? (llmStreams.get(event.sender.id) || new Map()).get(id) : null;
  if (ctl) ctl.abort();
  return !!ctl;
});

/* ── Code's browser (browser-host.js) ──
   One per window, made on first use and closed when NICE's page goes. */
const browsers = new Map();

function _closeBrowser(contentsId) {
  const b = browsers.get(contentsId);
  if (b) b.destroy();
  browsers.delete(contentsId);
}

function _browser(event) {
  const sender = event.sender;
  let b = browsers.get(sender.id);
  if (!b) {
    const win = BrowserWindow.fromWebContents(sender);
    if (!win) throw Object.assign(new Error('No window.'), { code: 'EGONE' });
    b = createBrowser({
      win, WebContentsView, session,
      zoom: () => (sender.isDestroyed() ? 1 : sender.getZoomFactor()),
      notify: (state) => { if (!sender.isDestroyed()) sender.send('browser:state', state); },
      onPickKey: () => { if (!sender.isDestroyed()) sender.send('browser:pick-key'); },
      // Its Copy and Paste act on whatever has the keyboard, which a
      // right-click does not give the page on every system.
      onMenu: (page, params) => { page.focus(); _contextMenu(win, page, params); },
    });
    browsers.set(sender.id, b);
  }
  return b;
}

handle('browser:state', (event) => { const b = browsers.get(event.sender.id); return b ? b.state() : null; });
handle('browser:place', (event, bounds) => {
  if (!bounds && !browsers.has(event.sender.id)) return false;
  return _browser(event).place(bounds);
});
handle('browser:open', (event, url, opts) => _browser(event).open(url, opts || {}));
handle('browser:back', (event, opts) => _browser(event).back(opts || {}));
handle('browser:forward', (event) => _browser(event).forward());
handle('browser:reload', (event) => _browser(event).reload());
handle('browser:stop', (event) => _browser(event).stop());
// read() takes where to read on from (a count of characters), for a page
// too long for one read. Chat takes only the page approved for this read,
// in its own more restricted mode.
function _readOpts(opts) {
  if (opts && opts.chat === true) return { chat: true, expectUrl: typeof opts.expectUrl === 'string' ? opts.expectUrl : '' };
  const from = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts.from : undefined;
  return typeof from === 'number' && Number.isFinite(from) && from >= 0 ? { from: Math.floor(from) } : {};
}
handle('browser:read', (event, opts) => _browser(event).read(_readOpts(opts)));
handle('browser:click', (event, ref, opts) => _browser(event).click(ref, opts || {}));
handle('browser:type', (event, ref, text, opts) => _browser(event).type(ref, text, opts || {}));
handle('browser:key', (event, keys, opts) => _browser(event).key(keys, opts || {}));
handle('browser:scroll', (event, direction) => _browser(event).scroll(direction));
handle('browser:console', (event) => _browser(event).console());
handle('browser:screenshot', (event) => _browser(event).screenshot());
handle('browser:pick', (event) => _browser(event).pick());
handle('browser:cancel-pick', (event) => { const b = browsers.get(event.sender.id); return b ? b.cancelPick() : true; });

/* ── Computer control (computer-host.js) ──
   Code's agent sees the screen and works the mouse and keyboard in other
   apps, on a Mac and on Windows: off until the user turns it on (Settings,
   under Code), with each app approved in a dialog of this process. One host
   per page, its approvals ending with the page; one helper process and one
   "LaForge is controlling your computer" bar for the app. */
const COMPUTER_HELPER_NAME = process.platform === 'win32' ? 'laforge-computer.exe' : 'laforge-computer';
const COMPUTER_HELPER = app.isPackaged
  ? path.join(process.resourcesPath, COMPUTER_HELPER_NAME)
  : path.join(__dirname, 'native', 'bin', COMPUTER_HELPER_NAME);
const PRIVACY_PANES = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
};
const computers = new Map();
let _helper = null;
let _bar = null;
let _computerPrefs = null;

const _computerSupported = () => (process.platform === 'darwin' || process.platform === 'win32') && fs.existsSync(COMPUTER_HELPER);
const _isMac = process.platform === 'darwin';
const _computerPrefsFile = () => path.join(app.getPath('userData'), 'computer-control.json');
function _computerEnabled() {
  if (_computerPrefs == null) {
    try { _computerPrefs = JSON.parse(fs.readFileSync(_computerPrefsFile(), 'utf8')) || {}; } catch { _computerPrefs = {}; }
  }
  return _computerSupported() && _computerPrefs.enabled === true;
}
function _setComputerEnabled(on) {
  _computerPrefs = { ...(_computerPrefs || {}), enabled: !!on };
  fs.writeFileSync(_computerPrefsFile(), JSON.stringify(_computerPrefs), { mode: 0o600 });
  // Turned off: whatever is running stops now.
  if (!on) for (const c of computers.values()) c.host.end();
}

// Windows asks for no permission to see the screen or send input.
function _screenAccess() {
  if (!_isMac) return 'granted';
  try { return systemPreferences.getMediaAccessStatus('screen'); } catch { return 'unknown'; }
}

function _computerStatus() {
  const supported = _computerSupported();
  return {
    supported,
    enabled: _computerEnabled(),
    accessibility: supported ? (_isMac ? systemPreferences.isTrustedAccessibilityClient(false) : true) : false,
    screen: supported ? _screenAccess() : 'unknown',
    hotkey: HOTKEY_LABEL,
  };
}

async function _captureScreen({ display, width, height }) {
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height }, fetchWindowIcons: false });
  const src = sources.find(s => String(s.display_id) === String(display.id)) || sources[0];
  return src ? src.thumbnail : null;
}

// The name an app is asked about by. Visual Studio Code calls itself
// "Code", the agent's own name, and "Let Code control Code?" tells nobody
// which app is meant: an app of that name goes by its file's name instead
// (Visual Studio Code.app), when that says more.
function _appName(appInfo) {
  const name = appInfo.name || appInfo.bundleId || 'this app';
  if (name.trim().toLowerCase() !== 'code' || typeof appInfo.path !== 'string') return name;
  const file = appInfo.path.split(/[\\/]/).filter(Boolean).pop() || '';
  const base = file.replace(/\.(app|exe)$/i, '').trim();
  return base && base.toLowerCase() !== 'code' ? base : name;
}

// Asked in this process, so a page can never answer it.
async function _askApp(appInfo, tier) {
  const name = _appName(appInfo);
  app.focus({ steal: true });
  const r = await _messageBox(null, {
    type: 'question',
    buttons: ['Allow', 'Don’t allow'],
    // Return says no: a key meant for another app must never say yes here.
    defaultId: 1,
    cancelId: 1,
    message: 'Let Code control ' + name + '?',
    detail: (tier === 'click'
      ? 'Code will be able to click and scroll in ' + name + ', but not type or press keys there.'
      : 'Code will be able to click, type and press keys in ' + name + '.')
      + ' This lasts until you reload or close LaForge. Stop it any time with the Stop button on the bar at the bottom of the screen, or ' + HOTKEY_LABEL + '.',
  });
  return r.response === 0;
}

function _computerBar() {
  if (!_bar) _bar = createBar({ BrowserWindow, screen, globalShortcut, onStop: () => { for (const c of computers.values()) c.host.stop(); } });
  return _bar;
}

function _computer(event) {
  const sender = event.sender;
  let c = computers.get(sender.id);
  if (!c) {
    if (!_computerSupported()) throw Object.assign(new Error('This build of LaForge doesn\u2019t have computer control.'), { code: 'EUNSUPPORTED' });
    if (!_helper) _helper = createHelper({ file: COMPUTER_HELPER, spawn });
    const host = createComputerHost({
      helper: _helper,
      display: () => screen.getPrimaryDisplay(),
      capture: _captureScreen,
      enabled: _computerEnabled,
      screenAccess: _screenAccess,
      ask: _askApp,
      indicator: { show: () => _computerBar().show(), hide: () => { if (![...computers.values()].some(o => o.host !== host && o.host.active)) _computerBar().hide(); } },
      onStop: () => { if (!sender.isDestroyed()) sender.send('computer:stopped'); },
      own: _isMac
        ? { pid: process.pid, bundleId: app.isPackaged ? APP_ID : 'com.github.Electron', path: app.isPackaged ? path.resolve(process.execPath, '..', '..', '..') : null }
        : { pid: process.pid, bundleId: path.basename(process.execPath).toLowerCase(), path: process.execPath },
      platform: process.platform,
      // Windows: the helper works in physical pixels, Electron in DIPs.
      ...(process.platform === 'win32' ? { points: { toDevice: (p) => screen.dipToScreenPoint(p), fromDevice: (p) => screen.screenToDipPoint(p) } } : {}),
    });
    c = { host };
    computers.set(sender.id, c);
  }
  return c.host;
}

function _closeComputer(contentsId) {
  const c = computers.get(contentsId);
  if (c) c.host.destroy();
  computers.delete(contentsId);
}

handle('computer:status', () => _computerStatus());
handle('computer:set-enabled', async (event, on) => {
  if (!on) { _setComputerEnabled(false); return _computerStatus(); }
  if (!_computerSupported()) throw Object.assign(new Error('This build of LaForge doesn\u2019t have computer control.'), { code: 'EUNSUPPORTED' });
  // Turning it on is the user's own yes, in this process.
  const win = BrowserWindow.fromWebContents(event.sender);
  const r = await _messageBox(win, {
    type: 'warning',
    buttons: ['Turn on', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    message: 'Let Code use your computer?',
    detail: 'Code’s agent will see your screen and can use the mouse and keyboard in apps you allow, one app at a time. Screenshots go to the model you chose, and are charged like any image. Browsers can only be seen, terminals and code editors only clicked, and passwords and payment details are never typed. A bar shows while it works; its Stop button or ' + HOTKEY_LABEL + ' stops it.\n\n'
      + (_isMac
        ? 'macOS will ask you to allow LaForge in Accessibility and in Screen Recording.'
        : 'Windows doesn’t let LaForge control apps running as administrator, or the User Account Control prompt: you do those steps yourself.'),
  });
  if (r.response !== 0) return _computerStatus();
  _setComputerEnabled(true);
  // macOS's own prompts, the first time.
  if (_isMac) {
    if (!systemPreferences.isTrustedAccessibilityClient(false)) systemPreferences.isTrustedAccessibilityClient(true);
    if (_screenAccess() === 'not-determined') { try { await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 16, height: 16 } }); } catch {} }
  }
  return _computerStatus();
});
handle('computer:open-privacy', (event, which) => {
  const url = PRIVACY_PANES[which];
  if (!url || process.platform !== 'darwin') return false;
  shell.openExternal(url);
  return true;
});
handle('computer:act', (event, action, input) => _computer(event).act(String(action || ''), input || {}));
handle('computer:end', (event) => { const c = computers.get(event.sender.id); if (c) c.host.end(); return true; });
// Code's own Stop, for an action in flight. As the bar's Stop, but only
// for the page that asks, and only while something of its own runs: a stop
// closes the helper every window shares and writes "Stopped by the user"
// in the log, which a page with nothing running must not be able to do.
handle('computer:stop', (event) => { const c = computers.get(event.sender.id); if (c && c.host.active) c.host.stop(); return true; });
handle('computer:resume', (event) => { const c = computers.get(event.sender.id); if (c) c.host.resume(); return true; });
handle('computer:log', (event) => { const c = computers.get(event.sender.id); return c ? c.host.log() : []; });

function createTray() {
  // macOS: a template image, black on transparent, which macOS tints to suit
  // the menu bar (the @2x file beside it is picked up on Retina screens).
  // Elsewhere a black mark would vanish on a dark taskbar, so the tray shows
  // the app's own coloured icon.
  let icon;
  if (process.platform === 'darwin') {
    icon = nativeImage.createFromPath(path.join(__dirname, 'icons', 'trayTemplate.png'));
    icon.setTemplateImage(true);
  } else {
    icon = nativeImage.createFromPath(path.join(__dirname, 'icons', 'app.png')).resize({ width: 32, height: 32 });
  }
  tray = new Tray(icon);

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Open LaForge', click: () => { if (mainWindow) mainWindow.show(); else createWindow(); } },
    { type: 'separator' },
    { label: 'New Chat', click: () => navigateTo('#/') },
    { label: 'Code', click: () => navigateTo('#/code') },
    { type: 'separator' },
    { label: 'Quit LaForge', click: () => app.quit() },
  ]);

  tray.setToolTip('LaForge');
  tray.setContextMenu(contextMenu);

  // On Windows a left click on the icon is only a click, and shows the
  // window. On a Mac the same click also opens the menu above: acted on, it
  // pulled LaForge in front of what the person was doing, or opened a new
  // window, before they had chosen anything. There the menu's Open LaForge
  // is the way to the window.
  if (process.platform !== 'darwin') {
    tray.on('click', () => {
      if (mainWindow) {
        mainWindow.isVisible() ? mainWindow.focus() : mainWindow.show();
      } else {
        createWindow();
      }
    });
  }
}

function navigateTo(hash) {
  if (!mainWindow) createWindow();
  mainWindow.show();
  // Sanitize hash to prevent JS injection via executeJavaScript
  const safeHash = hash.replace(/[^#/\w-]/g, '');
  mainWindow.webContents.executeJavaScript(`window.location.hash = ${JSON.stringify(safeHash)};`).catch(() => {});
}

// App lifecycle
// The menu bar (app-menu.js), on Mac and Windows alike. On the Mac the
// first menu carries the app's name: Electron's own would say
// nice-spaceship-desktop (app.getName() keeps that for the data folder).
function _page(js) {
  if (!mainWindow) createWindow();
  mainWindow.show();
  mainWindow.webContents.executeJavaScript(js).catch(() => {});
}

async function _checkForUpdates() {
  if (fromStore) {
    await _messageBox(mainWindow, {
      type: 'info', message: 'The Microsoft Store keeps LaForge up to date',
      detail: `This is version ${app.getVersion()}. To get a newer one now, open LaForge in the Microsoft Store and choose Update.`,
      buttons: ['OK'], defaultId: 0, cancelId: 0,
    });
    return;
  }
  if (autoUpdate) {
    const st = await autoUpdate.check();
    // A ready update is not asked about again until the restart
    // (auto-update.js says why). GitHub can still say whether a newer one
    // has come out since, so the dialog doesn't call an old one the latest.
    let newest = null;
    if (st.status === 'ready') {
      const answer = await updateCheck.check({ fresh: true });
      if (answer && isNewer(answer.latest, st.version)) newest = answer.latest;
    }
    const said = autoUpdateMessage(st, app.getVersion(), { newest });
    if (said) {
      const { response } = await _messageBox(mainWindow, {
        type: 'info', message: said.message, detail: said.detail,
        buttons: said.restart ? ['Restart', 'Later'] : said.download ? ['Download', 'Later'] : ['OK'],
        defaultId: 0, cancelId: said.restart || said.download ? 1 : 0,
      });
      // Restart with nothing to install any more: macOS refused the update
      // while this was open. Say what there is now.
      if (said.restart && response === 0 && await _installUpdate() === false) return _checkForUpdates();
      if (said.download && response === 0) shell.openExternal(DOWNLOAD_URL);
      return;
    }
  }
  // Asked by hand, so asked afresh: the answer kept for the page's banner
  // may be hours older than the newest release.
  const { message, detail, download } = updateMessage(await updateCheck.check({ fresh: true }));
  const { response } = await _messageBox(mainWindow, {
    type: 'info', message, detail,
    buttons: download ? ['Download', 'Later'] : ['OK'],
    defaultId: 0, cancelId: download ? 1 : 0,
  });
  if (download && response === 0) shell.openExternal(DOWNLOAD_URL);
}

function _about() {
  if (process.platform === 'darwin') { app.showAboutPanel(); return; }
  _messageBox(mainWindow, {
    type: 'info', title: 'About LaForge', message: 'LaForge',
    detail: `Version ${app.getVersion()}\nAI models working together, and Code for your own folders.\nhttps://laforgeos.com`,
    buttons: ['OK'],
  });
}

function setAppMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({
    platform: process.platform,
    packaged: app.isPackaged,
    act: {
      newChat: () => _page("typeof NICE !== 'undefined' && NICE.newChat ? NICE.newChat() : (location.hash = '#/')"),
      code: () => navigateTo('#/code'),
      settings: () => navigateTo('#/settings'),
      shortcuts: () => _page("typeof Keyboard !== 'undefined' && Keyboard.showHelp && Keyboard.showHelp()"),
      docs: () => navigateTo('#/docs'),
      open: (url) => shell.openExternal(url),
      report: () => shell.openExternal(reportLink({ platform: process.platform, version: app.getVersion(), system: process.getSystemVersion() })),
      checkUpdates: () => { _checkForUpdates().catch(() => {}); },
      about: _about,
      reload: () => { if (mainWindow) mainWindow.webContents.reload(); },
    },
  })));
}

app.whenReady().then(() => {
  _readyForWindows = true;
  setAppMenu();
  serveApp();
  createWindow();
  // The release build's start-up check (smoke.js); off unless CI asks.
  if (process.env.LAFORGE_SMOKE_OUT) require('./smoke')(mainWindow, process.env.LAFORGE_SMOKE_OUT);
  createTray();
  if (autoUpdate && !process.env.LAFORGE_SMOKE_OUT) autoUpdate.start();

  // A click on the Dock icon with the window closed shows it again (on a
  // Mac a closed window is only put away), or opens one when it is gone.
  // Not by counting windows: computer control's bar is one too.
  app.on('activate', () => {
    if (!mainWindow) createWindow();
    else if (!mainWindow.isVisible()) mainWindow.show();
  });
});

// From here on the Mac window's close is for good (see createWindow).
app.on('before-quit', (e) => {
  if (_asksFirst(e)) return;
  _quitting = true;
  for (const id of codexHosts.keys()) _closeCodex(id);
  macSignIn?.cancel();
  _killEverything();
});
app.on('will-quit', _killEverything);
app.on('will-quit', () => {
  for (const id of [...computers.keys()]) _closeComputer(id);
  if (_helper) _helper.close();
  if (_bar) _bar.destroy();
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // Keep running in tray on macOS
  if (process.platform !== 'darwin') app.quit();
});

// For the tests: how a kept size and place is fitted to the screens.
module.exports = { windowBounds };
