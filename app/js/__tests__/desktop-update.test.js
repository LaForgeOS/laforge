/**
 * DesktopUpdate (lib/desktop-update.js): the desktop app's banner for a
 * newer release.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/desktop-update.js');

const URL = 'https://laforgeos.com/download';
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

/* The desktop app as the page sees it. `release` is what latestRelease
   answers; `installs` what installUpdate does. */
function desktop({ release = null, installs = true } = {}) {
  const D = {
    release, installs,
    latestRelease: vi.fn(async () => D.release),
    installUpdate: vi.fn(async () => D.installs),
    onUpdateReady: (fn) => { D.ready = fn; },
    onUpdateRefused: (fn) => { D.refused = fn; },
  };
  return D;
}

function watch(D) {
  const stack = document.createElement('div');
  document.body.append(stack);
  const timers = [];
  const resized = vi.fn();
  DesktopUpdate.watch(D, {
    stack: () => stack,
    remove: (id) => { const b = document.getElementById(id); if (b) b.remove(); },
    resized,
    setTimer: (fn, ms) => timers.push({ fn, ms }),
    setRepeat: (fn, ms) => timers.push({ fn, ms, repeat: true }),
  });
  return { stack, timers, resized, ask: () => timers[0].fn(), banner: () => document.getElementById(DesktopUpdate.BANNER_ID) };
}

describe('the desktop app\'s update banner', () => {
  beforeEach(() => { document.body.innerHTML = ''; localStorage.clear(); });

  it('does nothing without a desktop app that can say what the newest release is', () => {
    expect(DesktopUpdate.watch(undefined, {})).toBe(false);
    expect(DesktopUpdate.watch({}, {})).toBe(false);
  });

  it('asks soon after starting and twice a day', () => {
    const w = watch(desktop());
    expect(w.timers.map(t => [t.ms, !!t.repeat])).toEqual([[5000, false], [12 * 3600 * 1000, true]]);
  });

  it('links to the download page when a newer release is out', async () => {
    const w = watch(desktop({ release: { current: '3.9.0', latest: '3.9.1', newer: true, url: URL } }));
    await w.ask();
    expect(w.banner().querySelector('span').textContent).toBe('La Forge 3.9.1 is out. You have 3.9.0.');
    const a = w.banner().querySelector('a');
    expect([a.textContent, a.getAttribute('href'), a.target, a.rel]).toEqual(['Download', URL, '_blank', 'noopener']);
    expect(w.resized).toHaveBeenCalled();
  });

  it('says nothing when up to date, when it cannot tell, or while the update downloads by itself', async () => {
    for (const release of [null, { current: '3.9.1', latest: '3.9.1', newer: false, url: URL }, { current: '3.9.0', latest: '3.9.1', newer: true, url: URL, auto: true, ready: false }]) {
      const w = watch(desktop({ release }));
      await w.ask();
      expect(w.banner()).toBeNull();
    }
    const D = desktop();
    D.latestRelease = vi.fn(async () => { throw new Error('gone'); });
    const w = watch(D);
    await w.ask();
    expect(w.banner()).toBeNull();
  });

  it('offers Restart once the update has downloaded, and installs on it', async () => {
    const D = desktop();
    const w = watch(D);
    D.ready({ current: '3.9.1', latest: '3.9.2' });
    expect(w.banner().querySelector('span').textContent).toBe('La Forge 3.9.2 is ready. Restart to finish updating.');
    w.banner().querySelector('button.btn').click();
    await flush();
    expect(D.installUpdate).toHaveBeenCalledTimes(1);
    // It is restarting: the banner stays as it is.
    expect(w.banner().dataset.kind).toBe('ready');
  });

  it('takes Restart back for the download link when the app says the update was refused', () => {
    const D = desktop();
    const w = watch(D);
    D.ready({ current: '3.9.1', latest: '3.9.2' });
    expect(w.banner().querySelector('button.btn').textContent).toBe('Restart');
    D.refused({ current: '3.9.1', latest: '3.9.2', newer: true, url: URL });
    expect(w.stack.querySelectorAll('.update-banner')).toHaveLength(1);
    expect(w.banner().querySelector('span').textContent).toBe('La Forge 3.9.2 is out. You have 3.9.1.');
    expect(w.banner().querySelector('a').getAttribute('href')).toBe(URL);
    expect(w.banner().querySelector('button.btn')).toBeNull();
  });

  it('asks again what there is when Restart had nothing to install', async () => {
    const D = desktop({ installs: false });
    const w = watch(D);
    D.ready({ current: '3.9.1', latest: '3.9.2' });
    // By now the app knows the update was refused.
    D.release = { current: '3.9.1', latest: '3.9.2', newer: true, url: URL };
    w.banner().querySelector('button.btn').click();
    await flush();
    expect(D.latestRelease).toHaveBeenCalledTimes(1);
    expect(w.banner().dataset.kind).toBe('out');
    expect(w.banner().querySelector('a').textContent).toBe('Download');
    // And with nothing to say, no dead Restart is left behind.
    const D2 = desktop({ installs: false });
    const w2 = watch(D2);
    document.getElementById(DesktopUpdate.BANNER_ID).remove();
    D2.ready({ current: '3.9.1', latest: '3.9.2' });
    w2.banner().querySelector('button.btn').click();
    await flush();
    expect(w2.banner()).toBeNull();
  });

  it('puts "ready" in place of an "is out" banner, and leaves the same notice alone', async () => {
    const D = desktop({ release: { current: '3.9.1', latest: '3.9.2', newer: true, url: URL } });
    const w = watch(D);
    await w.ask();
    const first = w.banner();
    await w.ask();
    expect(w.banner()).toBe(first);
    D.ready({ current: '3.9.1', latest: '3.9.2' });
    expect(w.stack.querySelectorAll('.update-banner')).toHaveLength(1);
    expect(w.banner().dataset.kind).toBe('ready');
  });

  it('hides a dismissed version for good, and shows the next one', async () => {
    const D = desktop({ release: { current: '3.9.0', latest: '3.9.1', newer: true, url: URL } });
    const w = watch(D);
    await w.ask();
    w.banner().querySelector('.update-banner-dismiss').click();
    expect(w.banner()).toBeNull();
    // Kept as the bare version, as before this could tell kinds apart.
    expect(localStorage.getItem(DesktopUpdate.DISMISSED_KEY)).toBe('3.9.1');
    await w.ask();
    D.refused({ current: '3.9.0', latest: '3.9.1', newer: true, url: URL });
    expect(w.banner()).toBeNull();
    D.release = { current: '3.9.0', latest: '3.9.2', newer: true, url: URL };
    await w.ask();
    expect(w.banner().dataset.version).toBe('3.9.2');
  });

  it('still says an update was refused to someone who dismissed "ready"', () => {
    const D = desktop();
    const w = watch(D);
    D.ready({ current: '3.9.1', latest: '3.9.2' });
    w.banner().querySelector('.update-banner-dismiss').click();
    expect(w.banner()).toBeNull();
    // "Ready" stays dismissed.
    D.ready({ current: '3.9.1', latest: '3.9.2' });
    expect(w.banner()).toBeNull();
    // They were told it installs on quit. It won't: that has to be said.
    D.refused({ current: '3.9.1', latest: '3.9.2', newer: true, url: URL });
    expect(w.banner().querySelector('span').textContent).toBe('La Forge 3.9.2 is out. You have 3.9.1.');
    // And that notice can be dismissed in its turn.
    w.banner().querySelector('.update-banner-dismiss').click();
    D.refused({ current: '3.9.1', latest: '3.9.2', newer: true, url: URL });
    expect(w.banner()).toBeNull();
  });
});
