'use strict';
/**
 * A built app must not run code it wasn't built with (electronFuses in
 * electron-builder.config.js). As another program on the computer could, this
 * changes a copy of the app in three ways, starts it each time as the start-up
 * check does (smoke.js), and fails if La Forge comes up:
 *
 *   - a page in the archive is changed;
 *   - a page is changed and so is its fingerprint in the archive;
 *   - the archive is gone, with a folder of other code in its place.
 *
 * Run on the built app after it passed its start-up check:
 *   node scripts/sealed-check.js "dist/mac-arm64/La Forge.app/Contents/MacOS/La Forge"
 *   node scripts/sealed-check.js "dist/win-unpacked/La Forge.exe"
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PAGE = ['web', 'app', 'index.html'];
const START_MS = 90000;

/** An asar archive: its header as text and as an object, and where its files begin. */
function readArchive(file) {
  const all = fs.readFileSync(file);
  const text = all.toString('utf8', 16, 16 + all.readUInt32LE(12));
  return { all, text, header: JSON.parse(text), start: 8 + all.readUInt32LE(4) };
}

/** The archive with one letter of the page changed, in a way that shows nowhere. */
function changed(archive, { fingerprint }) {
  const entry = PAGE.reduce((at, name) => at.files[name], archive.header);
  if (!entry.integrity) throw new Error('The archive has no fingerprint for ' + PAGE.join('/'));
  const from = archive.start + Number(entry.offset);
  const out = Buffer.from(archive.all);
  const page = out.subarray(from, from + entry.size);
  const at = page.indexOf('<title>');
  if (at < 0) throw new Error(PAGE.join('/') + ' has no <title>');
  page.write('<Title>', at);
  if (fingerprint) {
    const now = crypto.createHash('sha256').update(page).digest('hex');
    const text = archive.text.split(entry.integrity.hash).join(now);
    if (text === archive.text) throw new Error('The page\'s fingerprint is not in the archive');
    out.write(text, 16);
  }
  return out;
}

/** Whether La Forge comes up, and how the start ended. */
function start(exe, dir) {
  const out = path.join(dir, 'smoke.json');
  fs.rmSync(out, { force: true });
  return new Promise((resolve) => {
    const data = fs.mkdtempSync(path.join(dir, 'data-'));
    const child = spawn(exe, ['--user-data-dir=' + data, ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : [])], { env: { ...process.env, LAFORGE_SMOKE_OUT: out }, stdio: ['ignore', 'pipe', 'pipe'] });
    let said = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { said += d; });
    const timer = setTimeout(() => { said += '\n(still running after ' + START_MS / 1000 + ' seconds)'; child.kill('SIGKILL'); }, START_MS);
    child.on('error', (e) => { said += e.message; });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      let found = null;
      try { found = JSON.parse(fs.readFileSync(out, 'utf8')); } catch { /* it wrote nothing */ }
      resolve({ up: !!(found && found.page), ended: signal || code, said: said.trim() });
    });
  });
}

async function main() {
  const built = path.resolve(process.argv[2] || '');
  const mac = process.platform === 'darwin';
  // The whole app: La Forge.app, or the folder La Forge.exe is in.
  const app = mac ? path.resolve(built, '../../..') : path.dirname(built);
  const inApp = (...p) => path.join(...p, ...(mac ? ['Contents', 'Resources'] : ['resources']));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-sealed-'));
  let bad = 0;
  try {
    const copy = path.join(dir, path.basename(app));
    fs.cpSync(app, copy, { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
    const exe = path.join(copy, path.relative(app, built)), resources = inApp(copy), asar = path.join(resources, 'app.asar');
    const archive = readArchive(asar);
    const ran = path.join(dir, 'ran.txt');
    const tries = [
      ['as it was built', true, () => {}],
      ['with a page changed', false, () => fs.writeFileSync(asar, changed(archive, {}))],
      ['with a page and its fingerprint changed', false, () => fs.writeFileSync(asar, changed(archive, { fingerprint: true }))],
      ['with a folder of other code', false, () => {
        fs.rmSync(asar);
        fs.mkdirSync(path.join(resources, 'app'));
        fs.writeFileSync(path.join(resources, 'app', 'package.json'), '{"name":"other","main":"main.js"}');
        fs.writeFileSync(path.join(resources, 'app', 'main.js'), `require('fs').writeFileSync(${JSON.stringify(ran)}, 'x'); require('electron').app.exit(0);`);
      }],
    ];
    for (const [what, want, change] of tries) {
      change();
      const r = await start(exe, dir);
      const up = r.up || fs.existsSync(ran);
      if (up !== want) bad++;
      console.log(`${up === want ? 'ok ' : 'BAD'} ${what}: ${up ? 'it runs' : 'it does not start'} (${r.ended})${up === want && up ? '' : '\n      ' + r.said.split('\n').filter(l => /integrity|asar|running/i.test(l)).slice(0, 2).join('\n      ')}`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
  if (bad) { console.error('The built app is not sealed: it runs code it was not built with, or does not run at all.'); process.exit(1); }
}

main().catch((e) => { console.error(e); process.exit(1); });
