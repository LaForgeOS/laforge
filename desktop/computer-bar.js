/**
 * NICE Desktop — the "La Forge is controlling your computer" bar
 *
 * A small window at the bottom of the main display, above every other
 * window and on every Space, shown while Code's agent uses the computer
 * (computer-host.js). Its Stop button, and the hotkey from any app (⌘⇧Esc
 * on a Mac, Ctrl+Shift+F12 on Windows), stop it. The window never takes the keyboard, so what the agent types
 * still goes to the app it is working in. It runs no script: Stop is a link
 * the bar's own navigation handler catches.
 */

const HOTKEY = process.platform === 'darwin' ? 'Command+Shift+Escape' : 'Control+Shift+F12';
const HOTKEY_LABEL = process.platform === 'darwin' ? '⌘⇧Esc' : 'Ctrl+Shift+F12';
const STOP_URL = 'https://laforge.invalid/stop';
const SIZE = { width: 460, height: 44 };
const MARGIN = 12;

function barHtml() {
  const css = `
    html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-user-select:none;cursor:default}
    .bar{box-sizing:border-box;height:100%;display:flex;align-items:center;gap:10px;padding:0 6px 0 14px;border-radius:12px;background:rgba(20,20,20,.94);color:#fff;border:1px solid rgba(255,255,255,.16)}
    .dot{width:9px;height:9px;border-radius:50%;background:#ff5a4f;box-shadow:0 0 0 3px rgba(255,90,79,.25);flex:none}
    .msg{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    a{flex:none;color:#fff;text-decoration:none;background:#d63a30;border-radius:8px;padding:6px 12px;font-weight:600}
    a:hover{background:#e8453a}
    kbd{font:inherit;opacity:.75;font-weight:400;margin-left:4px}`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>${css}</style></head>
<body><div class="bar" role="status"><span class="dot" aria-hidden="true"></span><span class="msg">La Forge is controlling your computer</span><a href="${STOP_URL}">Stop<kbd>${HOTKEY_LABEL}</kbd></a></div></body></html>`;
}

/** deps: { BrowserWindow, screen, globalShortcut, onStop } */
function createBar({ BrowserWindow, screen, globalShortcut, onStop }) {
  let win = null;
  let hotkey = false;

  function _place() {
    const area = screen.getPrimaryDisplay().workArea;
    win.setBounds({
      x: Math.round(area.x + (area.width - SIZE.width) / 2),
      y: Math.round(area.y + area.height - SIZE.height - MARGIN),
      ...SIZE,
    });
  }

  function _make() {
    win = new BrowserWindow({
      ...SIZE,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      hasShadow: true,
      alwaysOnTop: true,
      // A panel on the Mac: it takes clicks without making La Forge the app in front.
      ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    // skipTransformProcessType: without it Electron makes the whole app a
    // background one for this call, and La Forge loses its Dock icon and its
    // place in the app switcher until it is quit. A panel needs no such
    // change to sit over a full-screen app.
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (url === STOP_URL) onStop();
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('closed', () => { win = null; });
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(barHtml()));
  }

  function show() {
    if (!win) _make();
    _place();
    win.showInactive();
    if (!hotkey) {
      try { hotkey = globalShortcut.register(HOTKEY, onStop); } catch { hotkey = false; }
    }
  }

  function hide() {
    if (win) win.hide();
    if (hotkey) { try { globalShortcut.unregister(HOTKEY); } catch {} hotkey = false; }
  }

  function destroy() {
    hide();
    if (win) { win.destroy(); win = null; }
  }

  return { show, hide, destroy, get hotkey() { return hotkey ? HOTKEY_LABEL : null; } };
}

module.exports = { createBar, barHtml, HOTKEY, HOTKEY_LABEL, STOP_URL };
