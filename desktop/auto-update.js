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
 * Windows, and a Mac build that isn't signed, keep update-check.js: a banner
 * and a link to the download page.
 */

const FIRST_CHECK_MS = 10 * 1000;
const EVERY_MS = 6 * 3600 * 1000;

/**
 * updater: electron-updater's autoUpdater (or a stand-in in tests).
 * onReady(version): called once a downloaded update is ready to install.
 * onRefused(version): called when macOS turned that update away after all.
 */
function createAutoUpdate({ updater, onReady = () => {}, onRefused = () => {}, log = () => {}, setTimer = setTimeout, setRepeat = setInterval } = {}) {
  // idle | checking | downloading | ready | refused | error
  let status = 'idle';
  let version = null;
  let error = null;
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
    status = 'downloading';
    version = (info && info.version) || version;
  });
  updater.on('update-not-available', () => { if (!settled()) status = 'idle'; });
  updater.on('update-downloaded', (info) => {
    if (status === 'refused') return;
    status = 'ready';
    version = (info && info.version) || version;
    error = null;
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
    status = 'error';
    error = said(e);
    log('update failed: ' + error);
  });

  /** Asks for a newer release (and starts its download). Never rejects. */
  function check() {
    if (settled()) return Promise.resolve(state());
    // One download at a time. An ask that came back after this download had
    // ended would start a second one, and handing macOS that copy makes it
    // drop the first: an update that is fine would look refused.
    if (status === 'downloading') return Promise.resolve(state());
    if (!checking) {
      checking = (async () => {
        let own = null;
        asking = true;
        try {
          await updater.checkForUpdates();
        } catch (e) {
          own = e;
          // A download that finished while this ask was failing is still
          // ready: the failure is the ask's, not the update's.
          if (!settled()) {
            status = 'error';
            error = said(e);
          }
          log('update check failed: ' + said(e));
        } finally {
          checking = null;
          asking = false;
          // electron-updater reports an ask's failure twice, as an event and
          // as this rejection, with the same error. Any other error that
          // came after "ready" was macOS refusing the update.
          const refusal = late.find(e => e !== own);
          late = [];
          if (refusal !== undefined && status === 'ready') refuse(refusal);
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

  /** { status, version, error }: version is the newer release, once known.
      `refused` keeps the version that could not be installed. */
  function state() {
    return { status, version, error };
  }

  /** Quits, installs the downloaded update and opens La Forge again. */
  function install() {
    if (status !== 'ready') return false;
    updater.quitAndInstall(false, true);
    return true;
  }

  return { start, check, state, install };
}

module.exports = { createAutoUpdate, FIRST_CHECK_MS, EVERY_MS };
