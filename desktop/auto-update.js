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
 * Windows, and a Mac build that isn't signed, keep update-check.js: a banner
 * and a link to the download page.
 */

const FIRST_CHECK_MS = 10 * 1000;
const EVERY_MS = 6 * 3600 * 1000;

/**
 * updater: electron-updater's autoUpdater (or a stand-in in tests).
 * onReady(version): called once a downloaded update is ready to install.
 */
function createAutoUpdate({ updater, onReady = () => {}, log = () => {}, setTimer = setTimeout, setRepeat = setInterval } = {}) {
  // idle | checking | downloading | ready | error
  let status = 'idle';
  let version = null;
  let error = null;
  let checking = null;

  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  // Each release's zip stands at the same address, so an older blockmap
  // can't be fetched to download only what changed: always the whole zip.
  updater.disableDifferentialDownload = true;
  updater.logger = null;

  updater.on('checking-for-update', () => { if (status !== 'ready') status = 'checking'; });
  updater.on('update-available', (info) => {
    if (status === 'ready') return;
    status = 'downloading';
    version = (info && info.version) || version;
  });
  updater.on('update-not-available', () => { if (status !== 'ready') status = 'idle'; });
  updater.on('update-downloaded', (info) => {
    status = 'ready';
    version = (info && info.version) || version;
    error = null;
    onReady(version);
  });
  updater.on('error', (e) => {
    if (status === 'ready') return;
    status = 'error';
    error = (e && e.message) || String(e);
    log('update failed: ' + error);
  });

  /** Asks for a newer release (and starts its download). Never rejects. */
  function check() {
    if (status === 'ready') return Promise.resolve(state());
    if (!checking) {
      checking = (async () => {
        try {
          await updater.checkForUpdates();
        } catch (e) {
          // A download that finished while this ask was failing is still
          // ready: the failure is the ask's, not the update's.
          if (status !== 'ready') {
            status = 'error';
            error = (e && e.message) || String(e);
          }
          log('update check failed: ' + ((e && e.message) || String(e)));
        } finally {
          checking = null;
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

  /** { status, version, error }: version is the newer release, once known. */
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
