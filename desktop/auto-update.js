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
 * Windows, and a Mac build that isn't signed, keep update-check.js: a banner
 * and a link to the download page.
 */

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

module.exports = { createAutoUpdate, FIRST_CHECK_MS, EVERY_MS, CHECK_TIMEOUT_MS };
