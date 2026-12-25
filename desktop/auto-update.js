'use strict';
/**
 * Automatic updates for the Mac app. A release signed with the Developer ID
 * (electron-builder.config.js sets `autoUpdate` in the packaged
 * package.json when it signs) updates itself: soon after it starts and every
 * six hours it asks for a newer release, downloads it in the background,
 * and installs it when La Forge quits, or at once if the person chooses
 * Restart. macOS checks the new copy carries the same signature first.
 *
 * Releases come from https://github.com/LaForgeOS/laforge/releases/latest/
 * download/ (electron-builder's `publish`): latest-mac.yml names the zips
 * (LaForge-mac-arm64.zip, LaForge-mac-x64.zip) that the release workflow
 * publishes beside the disk images.
 *
 * macOS can still refuse the copy that was downloaded: La Forge opened
 * straight from its disk image or from Downloads can't be replaced where it
 * is, and a copy whose signature doesn't match is turned away. The updater
 * hands the file to macOS only after it has said the download is done, so
 * the refusal comes as an error after "ready". Then the update is not
 * ready, whatever was said: the status becomes `refused`, Restart is taken
 * back, and the person is sent to the download page instead. It stays so
 * until La Forge is started again; asking again would only be refused again.
 *
 * Once an update is ready, no newer one is asked for until La Forge has
 * restarted: a second download handed to macOS would undo the first. Check
 * for Updates asks GitHub instead (main.js) and says when a still newer
 * release is out; it downloads by itself after the restart.
 *
 * A La Forge that is opened while the installer is still at work makes way
 * for it (createPendingInstall, below).
 *
 * Windows, and a Mac build that isn't signed, keep update-check.js: a banner
 * and a link to the download page.
 */

const { spawn, spawnSync } = require('child_process');
const { isNewer } = require('./update-check');

const FIRST_CHECK_MS = 10 * 1000;
const EVERY_MS = 6 * 3600 * 1000;
// How long check() waits for an answer. The updater's own limit never takes
// hold under Electron, so on a network that connects and then says nothing
// an ask can hang for minutes, and Check for Updates showed no dialog at all.
const CHECK_TIMEOUT_MS = 15 * 1000;

/**
 * updater: electron-updater's autoUpdater (or a stand-in in tests).
 * onReady(version): called once a downloaded update is ready to install.
 * onRefused(version): called when macOS turned that update away after all.
 */
function createAutoUpdate({ updater, onReady = () => {}, onRefused = () => {}, log = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, setRepeat = setInterval } = {}) {
  // idle | checking | downloading | ready | refused | error
  let status = 'idle';
  let version = null;
  let error = null;
  // Downloads of `version` that failed in this run. Each ask tries again;
  // Check for Updates says so instead of "Downloading" as if nothing happened.
  let failures = 0;
  let checking = null;
  // True from the moment an ask is made until it ends.
  let asking = false;
  // Errors that came after "ready" while an ask was on its way. The ask's
  // own failure is one of them or none is; check() tells which when it ends.
  let late = [];

  const said = (e) => (e && e.message) || String(e);
  // Nothing more to ask for in this run: an update waits, or was refused.
  const settled = () => status === 'ready' || status === 'refused';

  function refuse(e) {
    status = 'refused';
    error = said(e);
    log('update not installed: ' + error);
    onRefused(version);
  }

  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  // Each release's zip stands at the same address, so an older blockmap
  // can't be fetched to download only what changed: always the whole zip.
  updater.disableDifferentialDownload = true;
  updater.logger = null;

  updater.on('checking-for-update', () => { if (!settled()) status = 'checking'; });
  updater.on('update-available', (info) => {
    if (settled()) return;
    const found = (info && info.version) || version;
    if (found !== version) failures = 0;
    status = 'downloading';
    version = found;
  });
  updater.on('update-not-available', () => { if (!settled()) status = 'idle'; });
  updater.on('update-downloaded', (info) => {
    if (status === 'refused') return;
    status = 'ready';
    version = (info && info.version) || version;
    error = null;
    failures = 0;
    onReady(version);
  });
  updater.on('error', (e) => {
    if (status === 'refused') return;
    if (status === 'ready') {
      // After "ready" nothing is asked for any more, so an error is macOS
      // turning the update away. Unless an ask that began before is still
      // on its way: then this may be that ask failing, which changes nothing.
      if (asking) late.push(e); else refuse(e);
      return;
    }
    // Nothing is asked while a download runs, so this is the download's.
    if (status === 'downloading') failures++;
    status = 'error';
    error = said(e);
    log('update failed: ' + error);
  });

  // An ask has ended, with its own error or null.
  function ended(own) {
    asking = false;
    if (own) {
      // A download that finished while this ask was failing is still
      // ready: the failure is the ask's, not the update's.
      if (!settled()) {
        status = 'error';
        error = said(own);
      }
      log('update check failed: ' + said(own));
    }
    // electron-updater reports an ask's failure twice, as an event and as
    // its rejection, with the same error. Any other error that came after
    // "ready" was macOS refusing the update.
    const refusal = late.find(e => e !== own);
    late = [];
    if (refusal !== undefined && status === 'ready') refuse(refusal);
  }

  /** Asks for a newer release (and starts its download). Never rejects, and
      answers within CHECK_TIMEOUT_MS: an ask that has said nothing by then
      is an error for now, and goes on by itself. */
  function check() {
    if (settled()) return Promise.resolve(state());
    // One download at a time. An ask that came back after this download had
    // ended would start a second one, and handing macOS that copy makes it
    // drop the first: an update that is fine would look refused.
    if (status === 'downloading') return Promise.resolve(state());
    if (!checking) {
      checking = (async () => {
        asking = true;
        // The updater hands back the ask already on its way, if there is one.
        let ask;
        try { ask = Promise.resolve(updater.checkForUpdates()); } catch (e) { ask = Promise.reject(e); }
        const done = ask.then(() => null, (e) => e || new Error('The update check failed.')).then(ended);
        let timer;
        const waited = new Promise((resolve) => { timer = setTimer(() => resolve(true), CHECK_TIMEOUT_MS); });
        const silent = await Promise.race([done.then(() => false), waited]);
        clearTimer(timer);
        checking = null;
        if (silent && status === 'checking') {
          status = 'error';
          error = 'The update server did not answer.';
          log('update check: no answer after ' + CHECK_TIMEOUT_MS / 1000 + ' s');
        }
        return state();
      })();
    }
    return checking;
  }

  function start() {
    setTimer(() => { check(); }, FIRST_CHECK_MS);
    setRepeat(() => { check(); }, EVERY_MS);
  }

  /** { status, version, error, failures }: version is the newer release,
      once known; `refused` keeps the version that could not be installed.
      failures counts the downloads of that version that did not finish. */
  function state() {
    return { status, version, error, failures };
  }

  /** Quits, installs the downloaded update and opens La Forge again. */
  function install() {
    if (status !== 'ready') return false;
    updater.quitAndInstall(false, true);
    return true;
  }

  return { start, check, state, install };
}

// How long La Forge makes way for one installer, counted from the first
// time: a hung one must not keep it closed.
const MAKE_WAY_MS = 45 * 1000;
// $1 opens the app in LAFORGE_APP when the installer's processes, $3 and
// on, have ended. It looks for them every 0.2 seconds, $2 times at the most.
// What it opens gets its environment: the one this copy was opened with.
const LOOK_EVERY_MS = 200;
const WAIT_THEN_OPEN = `
open=$1 n=$2 app=$LAFORGE_APP; shift 2; unset LAFORGE_APP
while [ "$n" -gt 0 ]; do
  left=
  for p; do if /bin/ps -p "$p" >/dev/null 2>&1; then left=1; fi; done
  [ -n "$left" ] || break
  /bin/sleep 0.2; n=$((n - 1))
done
exec "$open" "$app"`;

/**
 * An update that is ready, and the installer that puts it in.
 *
 * Once La Forge has quit, the installer (Squirrel's ShipIt) checks the new
 * copy and swaps it in. That shows nothing and can take ten seconds, and
 * the installer gives up if La Forge is open again by then. So someone who
 * quit La Forge and opened it at once stayed on the old version, and
 * nothing said why.
 *
 * A La Forge that starts while the installer is at work therefore leaves
 * at once, before it has opened anything. A small shell script waits for
 * the installer to end and opens La Forge again, now the new one.
 *
 * The version that is ready is noted in a file: without that note, a start
 * costs no more than looking for it. And La Forge just starts whenever
 * anything here fails, or when the installer is still there MAKE_WAY_MS
 * after La Forge first made way.
 *
 * file: where the note is kept. version, appPath: this copy's own.
 * find, start: child_process's spawnSync and spawn (or stand-ins in tests).
 */
function createPendingInstall({ file, version, appPath, bundleId, fs = require('fs'), find = spawnSync, start = spawn, now = Date.now, log = () => {} }) {
  /** An update is ready: the installer waits for La Forge to quit. */
  function note(ready) {
    try { fs.writeFileSync(file, JSON.stringify({ version: ready })); } catch (e) { log('update not noted: ' + e.message); }
  }

  /** There is none any more: it is in, or macOS refused it. */
  function forget() {
    try { fs.rmSync(file, { force: true }); } catch { /* read again at the next start */ }
  }

  // The installer's process ids. Its first argument is its own name.
  function installers() {
    const r = find('/usr/bin/pgrep', ['-f', '/ShipIt ' + bundleId + '.ShipIt '], { encoding: 'utf8', timeout: 2000 });
    return String((r && r.stdout) || '').split('\n').filter((id) => /^\d+$/.test(id));
  }

  /** Called first thing at every start. True when this copy has to leave
      now: it is opened again once the installer has ended. */
  function standAside() {
    let noted;
    try { noted = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
      if (e.code !== 'ENOENT') forget();
      return false;
    }
    try {
      const since = typeof noted.since === 'number' ? noted.since : now();
      const waited = now() - since;
      const ids = isNewer(noted.version, version) && waited >= 0 && waited < MAKE_WAY_MS ? installers() : [];
      if (!ids.length) { forget(); return false; }
      // First of all, so that an installer that never ends can't keep
      // La Forge from starting.
      fs.writeFileSync(file, JSON.stringify({ version: noted.version, since }));
      // Opened several times, all of them stop waiting at the same moment.
      const looks = Math.ceil((MAKE_WAY_MS - waited) / LOOK_EVERY_MS);
      const sh = start('/bin/sh', ['-c', WAIT_THEN_OPEN, 'laforge-update', '/usr/bin/open', String(looks), ...ids], {
        detached: true, stdio: 'ignore', cwd: '/', env: { ...process.env, LAFORGE_APP: appPath },
      });
      sh.on('error', () => {});
      if (!sh.pid) return false;
      sh.unref();
      return true;
    } catch (e) {
      log('did not wait for the installer: ' + e.message);
      forget();
      return false;
    }
  }

  return { note, forget, standAside };
}

module.exports = { createAutoUpdate, createPendingInstall, FIRST_CHECK_MS, EVERY_MS, CHECK_TIMEOUT_MS, MAKE_WAY_MS, WAIT_THEN_OPEN };
