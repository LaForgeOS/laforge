// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';
import { EventEmitter } from 'events';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { createAutoUpdate, createPendingInstall, FIRST_CHECK_MS, EVERY_MS, CHECK_TIMEOUT_MS, MAKE_WAY_MS, WAIT_THEN_OPEN } = require('../auto-update.js');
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
    expect(await au.check()).toEqual({ status: 'idle', version: null, error: null, failures: 0 });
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
    expect(au.state()).toEqual({ status: 'refused', version: '3.10.0', error: 'Cannot update while running on a read-only volume.', failures: 0 });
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

  it('answers within its time limit when the update server says nothing, and lets the ask go on', async () => {
    const u = fakeUpdater(null);
    let end;
    // As electron-updater does: one ask at a time, handed to every caller.
    let inFlight = null;
    u.checkForUpdates = vi.fn(() => {
      if (!inFlight) { u.emit('checking-for-update'); inFlight = new Promise((resolve) => { end = resolve; }); }
      return inFlight;
    });
    const timers = [];
    const setTimer = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
    const clearTimer = vi.fn();
    const log = vi.fn();
    const au = createAutoUpdate({ updater: u, log, setTimer, clearTimer });
    const first = au.check();
    expect(timers.at(-1).ms).toBe(CHECK_TIMEOUT_MS);
    expect(CHECK_TIMEOUT_MS).toBeLessThanOrEqual(20 * 1000);
    timers.at(-1).fn();
    expect(await first).toMatchObject({ status: 'error', error: 'The update server did not answer.' });
    expect(log).toHaveBeenCalled();
    // Asked again: it joins the ask still on its way and is not left waiting either.
    const second = au.check();
    timers.at(-1).fn();
    expect(await second).toMatchObject({ status: 'error' });
    // The ask answers at last: nothing newer.
    u.emit('update-not-available', {});
    end(null);
    await inFlight;
    await Promise.resolve();
    expect(au.state()).toMatchObject({ status: 'idle' });
    // And an ask that answers in time clears its timer.
    inFlight = null;
    const third = au.check();
    u.emit('update-not-available', {});
    end(null);
    expect(await third).toMatchObject({ status: 'idle' });
    expect(clearTimer).toHaveBeenCalledWith(timers.length);
  });

  it('is an error state too when the updater throws at once', async () => {
    const u = fakeUpdater(null);
    u.checkForUpdates = vi.fn(() => { throw new Error('not set up'); });
    const au = createAutoUpdate({ updater: u, log: () => {} });
    expect(await au.check()).toMatchObject({ status: 'error', error: 'not set up' });
  });

  it('counts the downloads of a version that failed, until one finishes or another version comes', async () => {
    const u = fakeUpdater('3.10.0');
    const au = createAutoUpdate({ updater: u, log: () => {} });
    expect(await au.check()).toMatchObject({ status: 'downloading', failures: 0 });
    u.emit('error', new Error('checksum mismatch'));
    expect(au.state()).toMatchObject({ status: 'error', failures: 1 });
    // Check for Updates tries again, and can say it is a second try.
    expect(await au.check()).toMatchObject({ status: 'downloading', version: '3.10.0', failures: 1 });
    expect(autoUpdateMessage(au.state(), '3.9.0')).toMatchObject({ message: 'Trying again to download La Forge 3.10.0', download: true, restart: false });
    u.emit('error', new Error('checksum mismatch'));
    expect(au.state().failures).toBe(2);
    // An ask of its own failing is not a failed download.
    u.found = new Error('offline');
    expect(await au.check()).toMatchObject({ status: 'error', failures: 2 });
    // Another version starts from nothing.
    u.found = '3.11.0';
    expect(await au.check()).toMatchObject({ status: 'downloading', version: '3.11.0', failures: 0 });
    u.emit('error', new Error('cut off'));
    expect(await au.check()).toMatchObject({ failures: 1 });
    u.finishDownload();
    expect(au.state()).toMatchObject({ status: 'ready', failures: 0 });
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

// The installer gives an update up when La Forge is open before it is done.
// Quit and opened at once, La Forge stayed on the old version (25 December
// 2026, twice in a row, going from 3.11.0 to 3.11.1).
describe('opened while the installer puts in an update', () => {
  const dirs = [];
  const tempDir = () => { dirs.push(fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-update-test-'))); return dirs.at(-1); };
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

  /* One copy of La Forge that starts. `ids`: the installer's process ids, as
     pgrep lists them. */
  function copy({ version = '3.11.0', ids = ['4242'], ...rest } = {}) {
    const file = path.join(tempDir(), 'update-ready.json');
    const child = { pid: 99, on: vi.fn(), unref: vi.fn() };
    const find = vi.fn(() => ({ stdout: ids.map(id => id + '\n').join('') }));
    const start = vi.fn(() => child);
    const p = createPendingInstall({ file, version, appPath: '/Applications/La Forge.app', bundleId: 'com.laforgeos.desktop', find, start, now: () => 1000, ...rest });
    return { ...p, file, find, start, child };
  }

  it('leaves, and is opened again once the installer has ended', () => {
    const c = copy({ ids: ['4242', '4243'] });
    c.note('3.11.1');
    expect(c.standAside()).toBe(true);
    expect(c.find.mock.calls[0].slice(0, 2)).toEqual(['/usr/bin/pgrep', ['-f', '/ShipIt com.laforgeos.desktop.ShipIt ']]);
    const [shell, args, options] = c.start.mock.calls[0];
    expect(shell).toBe('/bin/sh');
    expect(args).toEqual(['-c', WAIT_THEN_OPEN, 'laforge-update', '/usr/bin/open', '225', '4242', '4243']);
    // It has to outlive the copy that started it, and La Forge is opened
    // with the environment it had, its PATH for one.
    expect(options).toMatchObject({ detached: true, stdio: 'ignore' });
    expect(options.env).toEqual({ ...process.env, LAFORGE_APP: '/Applications/La Forge.app' });
    expect(c.child.unref).toHaveBeenCalled();
  });

  it('just starts when no update is ready, and looks for nothing', () => {
    const c = copy();
    expect(c.standAside()).toBe(false);
    expect(c.find).not.toHaveBeenCalled();
  });

  it('just starts as the new version, though the installer that opened it is still there', () => {
    const c = copy({ version: '3.11.1' });
    c.note('3.11.1');
    expect(c.standAside()).toBe(false);
    expect(c.start).not.toHaveBeenCalled();
    expect(fs.existsSync(c.file)).toBe(false);
  });

  it('just starts when the installer is gone', () => {
    const c = copy({ ids: [] });
    c.note('3.11.1');
    expect(c.standAside()).toBe(false);
    expect(c.start).not.toHaveBeenCalled();
    expect(fs.existsSync(c.file)).toBe(false);
  });

  it('just starts when macOS refused the update', () => {
    const c = copy();
    c.note('3.11.1');
    c.forget();
    expect(c.standAside()).toBe(false);
    expect(c.find).not.toHaveBeenCalled();
  });

  it('makes way for 45 seconds at the most, however often it is opened', () => {
    let at = 5000;
    const c = copy({ now: () => at });
    c.note('3.11.1');
    expect(c.standAside()).toBe(true);
    at += 18000;
    expect(c.standAside()).toBe(true);
    at += MAKE_WAY_MS - 18001;
    expect(c.standAside()).toBe(true);
    at += 1;
    expect(c.standAside()).toBe(false);
    // Each waits only for what is left: a later one would open La Forge
    // again after it had been closed.
    expect(c.start.mock.calls.map(([, args]) => args[4])).toEqual(['225', '135', '1']);
    // A clock set back in between doesn't make it longer.
    c.note('3.11.1');
    expect(c.standAside()).toBe(true);
    at -= 3600 * 1000;
    expect(c.standAside()).toBe(false);
  });

  it('just starts whenever something fails', () => {
    for (const failing of [
      { find: () => { throw new Error('no pgrep'); } },
      { find: () => ({ error: new Error('ETIMEDOUT'), stdout: null }) },
      { start: () => { throw new Error('no shell'); } },
      { start: () => ({ pid: undefined, on() {}, unref() {} }) },
    ]) {
      const c = copy(failing);
      c.note('3.11.1');
      expect(c.standAside()).toBe(false);
    }
    for (const text of ['', '{', 'null', '[]', '{"version":7}']) {
      const c = copy();
      fs.writeFileSync(c.file, text);
      expect(c.standAside(), text).toBe(false);
      expect(fs.existsSync(c.file), text).toBe(false);
    }
    // A disk that takes no more: without the time in the note it could go on for ever.
    const c = copy({ fs: { ...fs, writeFileSync() { throw new Error('ENOSPC'); } } });
    fs.writeFileSync(c.file, '{"version":"3.11.1"}');
    expect(c.standAside()).toBe(false);
    expect(c.start).not.toHaveBeenCalled();
    expect(() => c.note('3.11.2')).not.toThrow();
  });

  it.skipIf(process.platform === 'win32')('is opened by the shell when the installer has ended, not before', async () => {
    const dir = tempDir(), app = path.join(dir, 'La Forge.app'), open = path.join(dir, 'open');
    const installer = spawn('sleep', ['30'], { stdio: 'ignore' });
    const wait = (looks, ...ids) => new Promise(done => spawn('/bin/sh', ['-c', WAIT_THEN_OPEN, 'laforge-update', open, looks, ...ids], { stdio: 'ignore', env: { ...process.env, LAFORGE_APP: app } }).on('exit', done));
    try {
      // Stands in for `open`: says at the app's place whether it came too early.
      fs.writeFileSync(open, `#!/bin/sh\nif ps -p ${installer.pid} >/dev/null 2>&1; then echo early $LAFORGE_APP > "$1"; else echo after $LAFORGE_APP > "$1"; fi\n`, { mode: 0o755 });
      // One that never ends keeps it waiting only so long.
      await wait('2', String(installer.pid));
      expect(fs.readFileSync(app, 'utf8').trim()).toBe('early');
      const opened = wait('225', '99999999', String(installer.pid));
      setTimeout(() => installer.kill(), 500);
      await opened;
      expect(fs.readFileSync(app, 'utf8').trim()).toBe('after');
    } finally {
      installer.kill();
    }
  });
});

describe('what Check for Updates says on a Mac that updates itself', () => {
  it('offers Restart once ready', () => {
    expect(autoUpdateMessage({ status: 'ready', version: '3.10.0' }, '3.9.0')).toMatchObject({ message: 'La Forge 3.10.0 is ready', restart: true });
  });
  it('says when a still newer release has come out since', () => {
    const said = autoUpdateMessage({ status: 'ready', version: '3.10.0' }, '3.9.0', { newest: '3.11.0' });
    expect(said).toMatchObject({ message: 'La Forge 3.10.0 is ready', restart: true });
    expect(said.detail).toContain('La Forge 3.11.0 has come out since; it downloads by itself after the restart.');
    expect(autoUpdateMessage({ status: 'ready', version: '3.10.0' }, '3.9.0').detail).not.toContain('has come out since');
  });
  it('says it is downloading', () => {
    expect(autoUpdateMessage({ status: 'downloading', version: '3.10.0', failures: 0 }, '3.9.0')).toMatchObject({ message: 'Downloading La Forge 3.10.0', restart: false });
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
