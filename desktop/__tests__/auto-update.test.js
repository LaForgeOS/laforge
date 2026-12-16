// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';

const require = createRequire(import.meta.url);
const { createAutoUpdate, FIRST_CHECK_MS, EVERY_MS } = require('../auto-update.js');
const { autoUpdateMessage } = require('../app-menu.js');

// electron-updater's autoUpdater, as far as auto-update.js uses it. `found`
// says what checkForUpdates finds: null for nothing newer, a version to
// "download" it, or an Error to fail.
function fakeUpdater(found) {
  const u = new EventEmitter();
  u.found = found;
  u.quitAndInstall = vi.fn();
  u.checkForUpdates = vi.fn(async () => {
    u.emit('checking-for-update');
    if (u.found instanceof Error) throw u.found;
    if (!u.found) { u.emit('update-not-available', {}); return null; }
    u.emit('update-available', { version: u.found });
    return { updateInfo: { version: u.found } };
  });
  u.finishDownload = () => u.emit('update-downloaded', { version: u.found });
  return u;
}

describe('automatic updates', () => {
  it('downloads by itself, installs on quit, and always fetches the whole zip', () => {
    const u = fakeUpdater(null);
    createAutoUpdate({ updater: u });
    expect(u.autoDownload).toBe(true);
    expect(u.autoInstallOnAppQuit).toBe(true);
    expect(u.disableDifferentialDownload).toBe(true);
  });

  it('checks soon after starting and every six hours', () => {
    const u = fakeUpdater(null);
    const setTimer = vi.fn(), setRepeat = vi.fn();
    createAutoUpdate({ updater: u, setTimer, setRepeat }).start();
    expect(setTimer).toHaveBeenCalledWith(expect.any(Function), FIRST_CHECK_MS);
    expect(setRepeat).toHaveBeenCalledWith(expect.any(Function), EVERY_MS);
    expect(EVERY_MS).toBe(6 * 3600 * 1000);
    setTimer.mock.calls[0][0]();
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('says up to date when nothing is newer', async () => {
    const au = createAutoUpdate({ updater: fakeUpdater(null) });
    expect(await au.check()).toEqual({ status: 'idle', version: null, error: null });
  });

  it('downloads a newer release, then says it is ready, once', async () => {
    const u = fakeUpdater('3.10.0');
    const onReady = vi.fn();
    const au = createAutoUpdate({ updater: u, onReady });
    expect(await au.check()).toMatchObject({ status: 'downloading', version: '3.10.0' });
    expect(au.install()).toBe(false);
    expect(u.quitAndInstall).not.toHaveBeenCalled();
    u.finishDownload();
    expect(onReady).toHaveBeenCalledWith('3.10.0');
    expect(au.state()).toMatchObject({ status: 'ready', version: '3.10.0' });
    // Ready stays ready: no second check or download over it.
    expect(await au.check()).toMatchObject({ status: 'ready' });
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(au.install()).toBe(true);
    // Not silently: and La Forge opens again after.
    expect(u.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it('takes "ready" back when macOS turns the downloaded update away', async () => {
    const u = fakeUpdater('3.10.0');
    const onReady = vi.fn(), onRefused = vi.fn();
    const au = createAutoUpdate({ updater: u, onReady, onRefused, log: () => {} });
    await au.check();
    u.finishDownload();
    expect(au.state().status).toBe('ready');
    // electron-updater hands the file to macOS only now. macOS refuses, and
    // the updater says so twice: its relay of the error and the download's.
    const e = new Error('Cannot update while running on a read-only volume.');
    u.emit('error', e);
    u.emit('error', e);
    expect(au.state()).toEqual({ status: 'refused', version: '3.10.0', error: 'Cannot update while running on a read-only volume.' });
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onRefused).toHaveBeenCalledWith('3.10.0');
    // Restart would only wait for an install that isn't coming.
    expect(au.install()).toBe(false);
    expect(u.quitAndInstall).not.toHaveBeenCalled();
  });

  it('stays refused for this run: no asking again, and no second "ready"', async () => {
    const u = fakeUpdater('3.10.0');
    const onReady = vi.fn(), onRefused = vi.fn();
    const au = createAutoUpdate({ updater: u, onReady, onRefused, log: () => {} });
    await au.check();
    u.finishDownload();
    u.emit('error', new Error('refused'));
    expect(await au.check()).toMatchObject({ status: 'refused', version: '3.10.0' });
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
    // Whatever the updater still says changes nothing.
    u.emit('checking-for-update');
    u.emit('update-available', { version: '3.11.0' });
    u.emit('update-not-available', {});
    u.finishDownload();
    u.emit('error', new Error('again'));
    expect(au.state()).toMatchObject({ status: 'refused', version: '3.10.0', error: 'refused' });
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onRefused).toHaveBeenCalledTimes(1);
  });

  // An ask that is still on its way when its own download ends (the zip was
  // already on disk, say). `end` settles it.
  function slowAsk(u) {
    let end;
    u.checkForUpdates = vi.fn(() => {
      u.emit('checking-for-update');
      u.emit('update-available', { version: u.found });
      return new Promise((resolve, reject) => { end = { resolve, reject }; });
    });
    return () => end;
  }

  it('tells a refusal from an ask of its own failing, when both come after "ready"', async () => {
    // macOS refuses the update while the ask is still on its way; the ask
    // then succeeds, or fails with an error of its own.
    for (const askFails of [false, true]) {
      const u = fakeUpdater('3.10.0');
      const onRefused = vi.fn();
      const au = createAutoUpdate({ updater: u, onRefused, log: () => {} });
      const end = slowAsk(u);
      const asking = au.check();
      u.finishDownload();
      u.emit('error', new Error('refused by macOS'));
      // Not decided while the ask may still be the one failing.
      expect(au.state().status).toBe('ready');
      if (askFails) { const e = new Error('offline'); u.emit('error', e); end().reject(e); } else end().resolve(null);
      expect(await asking).toMatchObject({ status: 'refused', version: '3.10.0', error: 'refused by macOS' });
      expect(onRefused).toHaveBeenCalledTimes(1);
      expect(au.install()).toBe(false);
    }
  });

  it('stays ready when the download finishes while the ask is failing', async () => {
    const u = fakeUpdater('3.10.0');
    const onRefused = vi.fn();
    const au = createAutoUpdate({ updater: u, onRefused, log: () => {} });
    const end = slowAsk(u);
    const asking = au.check();
    u.finishDownload();
    // The ask fails. electron-updater says so twice, an event and a throw,
    // with the one error.
    const e = new Error('offline');
    u.emit('error', e);
    end().reject(e);
    expect(await asking).toMatchObject({ status: 'ready', version: '3.10.0', error: null });
    expect(onRefused).not.toHaveBeenCalled();
    expect(au.install()).toBe(true);
    expect(u.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it('does not ask again while an update downloads: a second download would undo the first', async () => {
    const u = fakeUpdater('3.10.0');
    const au = createAutoUpdate({ updater: u, log: () => {} });
    expect(await au.check()).toMatchObject({ status: 'downloading', version: '3.10.0' });
    // Check for Updates again, and the six-hour timer.
    expect(await au.check()).toMatchObject({ status: 'downloading', version: '3.10.0' });
    expect(await au.check()).toMatchObject({ status: 'downloading' });
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
    // A download that failed is asked for again.
    u.emit('error', new Error('checksum mismatch'));
    expect(await au.check()).toMatchObject({ status: 'downloading' });
    expect(u.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('never rejects: a failed check is an error state', async () => {
    const log = vi.fn();
    const au = createAutoUpdate({ updater: fakeUpdater(new Error('latest-mac.yml not found')), log });
    expect(await au.check()).toMatchObject({ status: 'error', error: 'latest-mac.yml not found' });
    expect(log).toHaveBeenCalled();
  });

  it('asks once at a time', async () => {
    const u = fakeUpdater(null);
    const au = createAutoUpdate({ updater: u });
    await Promise.all([au.check(), au.check(), au.check()]);
    expect(u.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('notes a failed download', () => {
    const u = fakeUpdater('3.10.0');
    const au = createAutoUpdate({ updater: u, log: () => {} });
    u.emit('update-available', { version: '3.10.0' });
    u.emit('error', new Error('checksum mismatch'));
    expect(au.state()).toMatchObject({ status: 'error', error: 'checksum mismatch' });
  });
});

describe('what Check for Updates says on a Mac that updates itself', () => {
  it('offers Restart once ready', () => {
    expect(autoUpdateMessage({ status: 'ready', version: '3.10.0' }, '3.9.0')).toMatchObject({ message: 'La Forge 3.10.0 is ready', restart: true });
  });
  it('says it is downloading', () => {
    expect(autoUpdateMessage({ status: 'downloading', version: '3.10.0' }, '3.9.0')).toMatchObject({ message: 'Downloading La Forge 3.10.0', restart: false });
  });
  it('says up to date', () => {
    expect(autoUpdateMessage({ status: 'idle', version: null }, '3.10.0')).toMatchObject({ message: 'La Forge is up to date', restart: false });
  });
  it('sends a refused update to the download page', () => {
    const said = autoUpdateMessage({ status: 'refused', version: '3.10.0', error: 'x' }, '3.9.0');
    expect(said).toMatchObject({ message: 'La Forge 3.10.0 is out', restart: false, download: true });
    expect(said.detail).toContain('could not install it by itself');
    expect(said.detail).toContain('You have 3.9.0.');
  });
  it('leaves an error to the download link', () => {
    expect(autoUpdateMessage({ status: 'error', error: 'x' }, '3.10.0')).toBeNull();
    expect(autoUpdateMessage(null, '3.10.0')).toBeNull();
  });
});
