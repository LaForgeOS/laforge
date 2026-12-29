/* A start-up check for the release build, run in CI on each platform.
   With LAFORGE_SMOKE_OUT set to a file path, the packaged app opens its
   window as usual, then checks that:
     - the page loaded inside the desktop app, on this platform;
     - full-app verification and Open app work offline with SQLite;
     - keys can be stored encrypted (safeStorage);
     - Code's terminal can start a shell (node-pty);
     - Code can run a command in a folder (code-host, cmd.exe on Windows);
     - on a Mac and on Windows, computer control's helper ships and answers
       (it needs no permission to say whether it has Accessibility), and on
       Windows the screen can be captured;
     - on a Mac, the updater ships and knows where to look;
     - it can't be started as plain Node (ELECTRON_RUN_AS_NODE) to run
       someone else's script as LaForge;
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

// The built app can't be started as plain Node (electron-builder.config.js,
// electronFuses): started that way it must come up as the app, find this
// one running and leave, not run the script it was handed. A test build
// is left open on purpose.
function lockedCheck() {
  if (!app.isPackaged || require('./package.json').testBuild === true) return Promise.resolve('ok');
  const { spawn } = require('child_process');
  return new Promise((resolve) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-smoke-'));
    const script = path.join(dir, 'mark.js');
    fs.writeFileSync(script, 'process.stdout.write("ran-as-node");\n');
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
    delete env.LAFORGE_SMOKE_OUT;
    // The same data folder as this app, so it meets this one and leaves.
    const data = app.commandLine.getSwitchValue('user-data-dir');
    let out = '';
    let child;
    try { child = spawn(process.execPath, [script, ...(data ? ['--user-data-dir=' + data] : [])], { env, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { resolve('spawn failed: ' + e.message); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, 15000);
    child.stdout.on('data', (d) => { out += d; });
    child.on('error', (e) => { clearTimeout(timer); resolve('spawn failed: ' + e.message); });
    child.on('close', () => { clearTimeout(timer); resolve(/ran-as-node/.test(out) ? 'runs as plain Node' : 'ok'); });
  });
}

async function codeCheck() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-smoke-'));
  fs.writeFileSync(path.join(dir, 'hello.txt'), 'smoke-ok\n');
  const ws = await Workspace.open(dir);
  const command = process.platform === 'win32' ? 'type hello.txt' : 'cat hello.txt';
  const r = await ws.run(command, { timeoutMs: 30000 });
  return /smoke-ok/.test(JSON.stringify(r)) ? 'ok' : 'unexpected: ' + JSON.stringify(r).slice(0, 300);
}

/* What the page is asked: the preload's bridge, and that the app itself
   came up. A window with the bridge but no app in it (a page file left out
   of the build, a script that threw at load, a content rule that blocked
   them) is a release nobody can use, and the bridge alone does not show
   it: the preload runs before any page script. `scripts` is the page's own
   globals, the last of them from the last script tag; `view` is the first
   screen drawn into #app-view. */
const PAGE_PROBE = `({
  title: document.title,
  desktop: !!(window.NiceDesktop && window.NiceDesktop.isDesktop),
  platform: window.NiceDesktop && window.NiceDesktop.platform,
  app: !!document.querySelector("#app, .app-main, main"),
  scripts: typeof State !== "undefined" && typeof Router !== "undefined" && typeof NICE !== "undefined",
  view: !!(document.getElementById("app-view") && document.getElementById("app-view").childElementCount > 0),
})`;
const PAGE_WAIT_MS = 30000;

const pageUp = (page) => !!(page && page.desktop && page.platform === process.platform && page.scripts === true && page.view === true);

// Runs in the packaged page. Use both frames: the verifier audits the UI,
// then Open app mounts a new, independent copy. No model or saved app data.
async function offlineAppProbe() {
  const files = {
    'schema.sql': 'CREATE TABLE notes(title TEXT);',
    'server.js': `export async function handle(action, fields, db) {
      if (action === 'add') await db.run('INSERT INTO notes VALUES (?)', [fields.title]);
      return db.all('SELECT title FROM notes');
    }`,
    'view.js': `import _ from 'lodash';
      export function render(notes) {
        return '<h1>Notes</h1>' + (notes.length ? '<p>' + _.escape(notes[0].title) + '</p>' :
          '<form data-action="add"><label for="title">Title</label><input id="title" name="title"><button>Add</button></form>');
      }`,
  };
  const sql = 'SELECT title FROM notes';
  const title = 'Maple & <A>';
  await AppCheck.recheck(files, [{ action: 'add', fields: { title }, text: title, sql, rows: [{ title }] }], {}, {
    active: () => true, signal: new AbortController().signal,
  });
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  let preview;
  try {
    preview = await AppRunner.open(files, { mount });
    if (!mount.querySelector('iframe[sandbox="allow-scripts"]')) return 'missing isolated preview';
    if ((await preview.query(sql)).length) return 'preview reused verification data';
    const view = await preview.act('add', { title: 'Birch' });
    const rows = await preview.query(sql);
    return view.text.includes('Birch') && rows.length === 1 && rows[0].title === 'Birch' ? 'ok' : 'preview save failed';
  } finally { preview?.close(); mount.remove(); }
}

async function offlineAppCheck(contents) {
  // Only the smoke-test session, and only during the probe. Even a cached
  // response from the website must not count as a bundled frame.
  const { webRequest } = contents.session;
  let externalFrame = false;
  webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, reply) => {
    if (details.resourceType === 'subFrame') externalFrame = true;
    reply({ cancel: true });
  });
  try {
    const result = await withTimeout(contents.executeJavaScript('(' + offlineAppProbe.toString() + ')()'), 30000, 'offline app');
    return externalFrame ? 'external frame requested' : result;
  } finally { webRequest.onBeforeRequest(null); }
}

/** Whether everything the check found is as a working release has it. */
function passed(found) {
  return !!(found && pageUp(found.page) && found.offlineApp === 'ok'
    && found.encryption === true && found.terminal === 'ok' && found.code === 'ok' && found.computer === 'ok' && found.updates === 'ok' && found.locked === 'ok');
}

/* The page as it stands once its app is up, asked again until then: its
   scripts are deferred and the first screen is drawn after they run. */
async function pageCheck(win) {
  const until = Date.now() + PAGE_WAIT_MS;
  for (;;) {
    const page = await win.webContents.executeJavaScript(PAGE_PROBE);
    if (pageUp(page) || Date.now() >= until) return page;
    await new Promise((r) => setTimeout(r, 500));
  }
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
      found.page = await pageCheck(win);
      note();
      found.offlineApp = pageUp(found.page)
        ? await offlineAppCheck(win.webContents).catch((e) => 'failed: ' + e.message)
        : 'page unavailable';
      note();
      // The key store can stop to ask (a Keychain prompt nobody is there to
      // answer): that is a failure with a name, not a wait for the limit.
      found.encryption = await withTimeout(Promise.resolve(typeof safeStorage.isAsyncEncryptionAvailable === 'function'
        ? safeStorage.isAsyncEncryptionAvailable() : safeStorage.isEncryptionAvailable()), 20000, 'encryption');
      note();
      found.terminal = await withTimeout(ptyCheck(), 20000, 'terminal');
      note();
      found.code = await withTimeout(codeCheck().catch((e) => 'failed: ' + e.message), 90000, 'code');
      note();
      found.computer = await withTimeout(computerCheck().catch((e) => 'failed: ' + e.message), 20000, 'computer');
      found.updates = updatesCheck();
      note();
      found.locked = await withTimeout(lockedCheck(), 20000, 'locked');
      finish(passed(found));
    } catch (e) {
      found.error = e.message;
      finish(false);
    }
  });
};
module.exports.passed = passed;
module.exports.PAGE_PROBE = PAGE_PROBE;
