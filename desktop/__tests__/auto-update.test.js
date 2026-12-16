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

  it('keeps ready when a later error comes', async () => {
    const u = fakeUpdater('3.10.0');
    const au = createAutoUpdate({ updater: u });
    await au.check();
    u.finishDownload();
    u.emit('error', new Error('offline'));
    expect(au.state().status).toBe('ready');
  });

  it('stays ready when the download finishes while a second ask is failing', async () => {
    const u = fakeUpdater('3.10.0');
    const au = createAutoUpdate({ updater: u, log: () => {} });
    expect(await au.check()).toMatchObject({ status: 'downloading' });
    // Check for Updates again while it downloads: the download ends, then
    // this ask fails. electron-updater says so twice, an event and a throw.
    u.checkForUpdates = vi.fn(async () => {
      u.emit('checking-for-update');
      u.finishDownload();
      const e = new Error('offline');
      u.emit('error', e);
      throw e;
    });
    expect(await au.check()).toMatchObject({ status: 'ready', version: '3.10.0', error: null });
    expect(au.install()).toBe(true);
    expect(u.quitAndInstall).toHaveBeenCalledWith(false, true);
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
  it('leaves an error to the download link', () => {
    expect(autoUpdateMessage({ status: 'error', error: 'x' }, '3.10.0')).toBeNull();
    expect(autoUpdateMessage(null, '3.10.0')).toBeNull();
  });
});
