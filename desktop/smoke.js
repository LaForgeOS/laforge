/* A start-up check for the release build, run in CI on each platform.
   With LAFORGE_SMOKE_OUT set to a file path, the packaged app opens its
   window as usual, then checks that:
     - the page loaded inside the desktop app, on this platform;
     - keys can be stored encrypted (safeStorage);
     - Code's terminal can start a shell (node-pty);
     - Code can run a command in a folder (code-host, cmd.exe on Windows);
     - on a Mac and on Windows, computer control's helper ships and answers
       (it needs no permission to say whether it has Accessibility), and on
       Windows the screen can be captured;
     - on a Mac, the updater ships and knows where to look;
   writes what it found to that file as JSON, and quits: 0 when all pass. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, safeStorage } = require('electron');
const { Workspace } = require('./code-host');

function withTimeout(promise, ms, label) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(label + ' timed out'), ms))]);
}

function ptyCheck() {
  return new Promise((resolve) => {
    let pty;
    try { pty = require('node-pty'); } catch (e) { resolve('load failed: ' + e.message); return; }
    const [file, args] = process.platform === 'win32'
      ? ['powershell.exe', ['-NoProfile', '-Command', 'Write-Output smoke-ok']]
      : ['/bin/sh', ['-c', 'echo smoke-ok']];
    let text = '';
    try {
      const p = pty.spawn(file, args, { cols: 80, rows: 24, cwd: os.tmpdir(), env: process.env });
      p.onData((d) => { text += d; });
      p.onExit(() => resolve(/smoke-ok/.test(text) ? 'ok' : 'no output: ' + text.slice(0, 200)));
    } catch (e) { resolve('spawn failed: ' + e.message); }
  });
}

// Mac and Windows: the helper in Resources starts and answers.
async function computerCheck() {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return 'ok';
  const { spawn } = require('child_process');
  const { createHelper } = require('./computer-host');
  const name = process.platform === 'win32' ? 'laforge-computer.exe' : 'laforge-computer';
  const file = app.isPackaged ? path.join(process.resourcesPath, name) : path.join(__dirname, 'native', 'bin', name);
  if (!fs.existsSync(file)) return 'missing: ' + file;
  const helper = createHelper({ file, spawn });
  try {
    const r = await helper.call('info');
    if (!(r && typeof r.trusted === 'boolean' && r.pid > 0)) return 'unexpected: ' + JSON.stringify(r);
  } finally { helper.close(); }
  // Windows asks no permission to see the screen, so the screenshot itself
  // can be checked (macOS would need Screen Recording granted).
  if (process.platform === 'win32') {
    const { screen, desktopCapturer } = require('electron');
    const { geometry } = require('./computer-host');
    if (typeof screen.dipToScreenPoint !== 'function') return 'no dipToScreenPoint';
    const display = screen.getPrimaryDisplay();
    const g = geometry(display);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: g.imageWidth, height: g.imageHeight } });
    const src = sources.find(x => String(x.display_id) === String(display.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) return 'no screenshot';
  }
  return 'ok';
}

// A Mac app updates itself (auto-update.js): the updater ships, and the
// app knows where to look (app-update.yml, from electron-builder's publish).
function updatesCheck() {
  if (process.platform !== 'darwin') return 'ok';
  try { require('electron-updater'); } catch (e) { return 'load failed: ' + e.message; }
  if (!app.isPackaged) return 'ok';
  const yml = path.join(process.resourcesPath, 'app-update.yml');
  if (!fs.existsSync(yml)) return 'missing: ' + yml;
  return /releases\/latest\/download/.test(fs.readFileSync(yml, 'utf8')) ? 'ok' : 'unexpected app-update.yml';
}

async function codeCheck() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-smoke-'));
  fs.writeFileSync(path.join(dir, 'hello.txt'), 'smoke-ok\n');
  const ws = await Workspace.open(dir);
  const command = process.platform === 'win32' ? 'type hello.txt' : 'cat hello.txt';
  const r = await ws.run(command, { timeoutMs: 30000 });
  return /smoke-ok/.test(JSON.stringify(r)) ? 'ok' : 'unexpected: ' + JSON.stringify(r).slice(0, 300);
}

module.exports = function smoke(win, outFile) {
  const found = { platform: process.platform, arch: process.arch, version: app.getVersion() };
  let done = false;
  // What it has found so far, so a hang shows where it stopped.
  const note = () => { try { fs.writeFileSync(outFile, JSON.stringify(found, null, 2)); } catch { /* best effort */ } };
  const finish = (ok) => {
    if (done) return;
    done = true;
    found.ok = ok;
    try { fs.writeFileSync(outFile, JSON.stringify(found, null, 2)); } catch { /* the exit code still says it */ }
    app.exit(ok ? 0 : 1);
  };
  setTimeout(() => { found.timeout = true; finish(false); }, 180000);
  win.webContents.once('did-finish-load', async () => {
    try {
      // Give the page's own scripts a moment to run.
      await new Promise((r) => setTimeout(r, 3000));
      found.page = await win.webContents.executeJavaScript(
        '({ title: document.title, desktop: !!(window.NiceDesktop && window.NiceDesktop.isDesktop), platform: window.NiceDesktop && window.NiceDesktop.platform, app: !!document.querySelector("#app, .app-main, main") })');
      found.encryption = typeof safeStorage.isAsyncEncryptionAvailable === 'function'
        ? await safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable();
      note();
      found.terminal = await withTimeout(ptyCheck(), 20000, 'terminal');
      note();
      found.code = await withTimeout(codeCheck().catch((e) => 'failed: ' + e.message), 90000, 'code');
      note();
      found.computer = await withTimeout(computerCheck().catch((e) => 'failed: ' + e.message), 20000, 'computer');
      found.updates = updatesCheck();
      finish(!!(found.page && found.page.desktop && found.page.platform === process.platform
        && found.encryption && found.terminal === 'ok' && found.code === 'ok' && found.computer === 'ok' && found.updates === 'ok'));
    } catch (e) {
      found.error = e.message;
      finish(false);
    }
  });
};
