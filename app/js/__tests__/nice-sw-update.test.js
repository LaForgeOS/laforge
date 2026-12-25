/**
 * nice.js _registerSW(): when a new service worker is an update to offer,
 * and when it is only the first one a new visitor gets.
 *
 * Safari can hand the page a first install's states all at once, after the
 * worker has already claimed it: by the time 'installed' is heard the page
 * has a controller. Read then, that looked like an update, and a page only
 * just opened took it "quietly" by reloading itself (the flaky preview and
 * code-runner browser tests on WebKit, iPhone and iPad).
 *
 * The function is private to nice.js, so it is run here as written: its
 * text is cut from the file and given stand-ins for what it reaches.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
const m = src.match(/\n  function _registerSW\(\) \{\n[\s\S]*?\n  \}\n/);

function fakeWorker(state) {
  const listeners = [];
  return {
    state,
    addEventListener: (t, fn) => { if (t === 'statechange') listeners.push(fn); },
    to(s) { this.state = s; listeners.forEach(fn => fn()); },
  };
}

// A registration and container the test moves through a worker's life.
function setup({ active = null, controller = null, extra = {} } = {}) {
  const regListeners = {};
  const reg = {
    active, waiting: null, installing: null,
    update: vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    addEventListener: (t, fn) => { regListeners[t] = fn; },
    ...extra,
  };
  const container = {
    controller,
    addEventListener: vi.fn(),
    register: vi.fn(() => Promise.resolve(reg)),
  };
  const had = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  const prompt = vi.fn();
  const run = new Function('_promptSWUpdate', '_watchDesktopRelease', `${m[0]}\n_registerSW();`);
  run(prompt, () => {});
  const restore = () => {
    if (had) Object.defineProperty(navigator, 'serviceWorker', had); else delete navigator.serviceWorker;
  };
  return { reg, container, prompt, found: () => regListeners.updatefound(), restore };
}

describe('a new service worker', () => {
  let t;
  afterEach(() => { t && t.restore(); t = null; });

  it('finds the function in nice.js', () => {
    expect(m).toBeTruthy();
  });

  it('is offered as an update when it replaces one already running', async () => {
    const old = fakeWorker('activated');
    t = setup({ active: old, controller: old });
    await Promise.resolve();
    const next = fakeWorker('installing');
    t.reg.installing = next;
    t.found();
    t.reg.installing = null; t.reg.waiting = next;
    next.to('installed');
    expect(t.prompt).toHaveBeenCalledWith(next);
  });

  // Chrome's twelve-hour wake-up was asked for first, and nothing used it: a
  // page waiting for that answer missed an update found meanwhile.
  it('is offered though another of the browser\'s services does not answer', async () => {
    const old = fakeWorker('activated');
    const asked = vi.fn(() => new Promise(() => {}));
    t = setup({ active: old, controller: old, extra: { periodicSync: { register: asked } } });
    await Promise.resolve();
    const next = fakeWorker('installing');
    t.reg.installing = next;
    t.found();
    next.to('installed');
    expect(t.prompt).toHaveBeenCalledWith(next);
    expect(asked).not.toHaveBeenCalled();
  });

  it('is not an update on a first visit, in the order the spec gives', async () => {
    t = setup();
    await Promise.resolve();
    const first = fakeWorker('installing');
    t.reg.installing = first;
    t.found();
    first.to('installed');
    t.reg.installing = null; t.reg.active = first;
    first.to('activating');
    t.container.controller = first;
    first.to('activated');
    expect(t.prompt).not.toHaveBeenCalled();
  });

  it('is not an update on a first visit when Safari hands over its states after the claim', async () => {
    t = setup();
    await Promise.resolve();
    const first = fakeWorker('installing');
    t.reg.installing = first;
    t.found();
    // Already active and controlling the page before 'installed' is heard.
    t.reg.installing = null; t.reg.active = first;
    t.container.controller = first;
    first.to('installed');
    first.to('activating');
    first.to('activated');
    expect(t.prompt).not.toHaveBeenCalled();
  });

  it('is not an update when found only after it has taken over', async () => {
    t = setup();
    await Promise.resolve();
    const first = fakeWorker('installing');
    t.reg.installing = first; t.reg.active = first;
    t.container.controller = first;
    t.found();
    first.to('installed');
    expect(t.prompt).not.toHaveBeenCalled();
  });
});

// The browser looks for a new version when a page loads, and at no other
// time: a window left open for days never heard of one.
describe('a window left open', () => {
  let t;
  afterEach(() => { t && t.restore(); t = null; vi.useRealTimers(); });

  it('looks for a new version when the person comes back to it, once an hour at most', async () => {
    vi.useFakeTimers();
    const back = () => document.dispatchEvent(new Event('visibilitychange'));
    const old = fakeWorker('activated');
    t = setup({ active: old, controller: old });
    await vi.advanceTimersByTimeAsync(1000);
    back();
    expect(t.reg.update).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3600000);
    // Offline, the look fails, and says nothing (setup's update rejects).
    back(); back();
    expect(t.reg.update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3600000);
    back();
    expect(t.reg.update).toHaveBeenCalledTimes(2);
  });
});

// A page that has only just opened takes an update without asking, unless
// the person has done something. A file dragged in from the desktop makes no
// press and no key: it went into the chat, and the page reloaded over it.
describe('an update found while the page is still new', () => {
  const quiet = src.match(/\n  const _QUIET_UPDATE_MS = [\s\S]*?(?=\n  function _promptSWUpdate)/);
  const alone = { postMessage: (msg, [port]) => port.postMessage({ alone: true }) };
  const start = () => new Function(quiet[0] + '\nreturn _quietUpdate;')();

  it('is taken at once only when nothing has been done yet', async () => {
    expect(await start()(alone)).toBe(true);
    for (const type of ['pointerdown', 'keydown', 'drop', 'paste', 'input']) {
      const quietUpdate = start();
      window.dispatchEvent(new Event(type));
      expect([type, await quietUpdate(alone)]).toEqual([type, false]);
    }
  });
});
