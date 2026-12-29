// @vitest-environment node
/**
 * The release build's start-up check (smoke.js), with the app, the key
 * store and each thing it starts replaced by stand-ins.
 */
import { describe, it, expect, vi, afterEach, afterAll } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const Module = require('module');

// The check makes folders of its own in the computer's temp folder. Here
// that is one of the tests', gone when they are done.
const before = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-smoke-test-'));
for (const k of Object.keys(before)) process.env[k] = temp;
afterAll(() => {
  for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { fs.rmSync(temp, { recursive: true, force: true }); } catch { /* still in use on Windows */ }
});

const UP = { title: 'LaForge', desktop: true, platform: process.platform, app: true, scripts: true, view: true };

function run({ encryption = async () => true, page = async () => UP, offline = async () => 'ok' } = {}) {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nice-smoke-')), 'out.json');
  const exit = vi.fn();
  const fakes = {
    electron: {
      app: { exit, getVersion: () => '9.9.9', isPackaged: false, commandLine: { getSwitchValue: () => '' } },
      safeStorage: { isAsyncEncryptionAvailable: encryption },
    },
    'node-pty': { spawn: () => ({ onData: (fn) => fn('smoke-ok\r\n'), onExit: (fn) => fn({ exitCode: 0 }) }) },
    './code-host': { Workspace: { open: async () => ({ run: async () => ({ stdout: 'smoke-ok\n' }) }) } },
    './computer-host': { createHelper: () => ({ call: async () => ({ trusted: false, pid: 4242 }), close() {} }) },
    'electron-updater': {},
  };
  const load = Module._load;
  delete require.cache[require.resolve('../smoke.js')];
  Module._load = function (request, ...rest) { return Object.prototype.hasOwnProperty.call(fakes, request) ? fakes[request] : load.call(this, request, ...rest); };
  let smoke;
  try { smoke = require('../smoke.js'); } finally { Module._load = load; }
  let loaded, filter;
  const onBeforeRequest = vi.fn((_urls, fn) => { filter = fn; });
  const win = { webContents: {
    once: (_e, fn) => { loaded = fn; },
    session: { webRequest: { onBeforeRequest } },
    executeJavaScript: (code) => code === smoke.PAGE_PROBE ? page(code) : offline(code, filter),
  } };
  // Its own requires (node-pty, computer-host) happen while it runs.
  Module._load = function (request, ...rest) { return Object.prototype.hasOwnProperty.call(fakes, request) ? fakes[request] : load.call(this, request, ...rest); };
  smoke(win, out);
  let running = true;
  const finished = loaded().finally(() => { running = false; });
  // Put back too early, the check goes on to start a real shell, and one
  // that is still starting when the tests end is left behind for good.
  const restore = () => { Module._load = load; if (running) throw new Error('The check is still running'); };
  return { out, exit, finished, smoke, restore, onBeforeRequest };
}

afterEach(() => { vi.useRealTimers(); });

// The helper's file must exist for the computer check; only a Mac or
// Windows checkout that built it has one, so that check is not asserted.
describe('the start-up check', () => {
  it('names a key store that never answers, instead of waiting out the whole limit', async () => {
    vi.useFakeTimers();
    const t = run({ encryption: () => new Promise(() => {}) });
    try {
      await vi.advanceTimersByTimeAsync(3000 + 20000 + 1000);
      await t.finished;
      const found = JSON.parse(fs.readFileSync(t.out, 'utf8'));
      expect(found.encryption).toBe('encryption timed out');
      expect(found.terminal).toBe('ok');
      expect(found.code).toBe('ok');
      expect(found.ok).toBe(false);
      expect(found.timeout).toBeUndefined();
      expect(t.exit).toHaveBeenCalledWith(1);
    } finally { t.restore(); }
  });

  it('does not pass on a window whose app never came up, though the bridge is there', async () => {
    vi.useFakeTimers();
    // The preload answered, the page's own scripts never ran: an empty window.
    for (const page of [{ ...UP, scripts: false, view: false }, { ...UP, view: false }, { ...UP, scripts: false }, { ...UP, desktop: false }, { ...UP, platform: 'elsewhere' }]) {
      const t = run({ page: async () => page });
      try {
        await vi.advanceTimersByTimeAsync(30000 + 2000);
        await t.finished;
        const found = JSON.parse(fs.readFileSync(t.out, 'utf8'));
        expect(found.ok).toBe(false);
        expect(found.page).toEqual(page);
        // The rest is still checked, so the file says what else works.
        expect(found.terminal).toBe('ok');
        expect(t.exit).toHaveBeenCalledWith(1);
      } finally { t.restore(); }
    }
  });

  it('waits for a page that takes a while to draw its first screen', async () => {
    vi.useFakeTimers();
    let asked = 0;
    const t = run({ page: async () => (++asked < 6 ? { ...UP, scripts: false, view: false } : UP) });
    try {
      await vi.advanceTimersByTimeAsync(6 * 500 + 1000);
      await t.finished;
      const found = JSON.parse(fs.readFileSync(t.out, 'utf8'));
      expect(found.page).toEqual(UP);
      expect(asked).toBe(6);
    } finally { t.restore(); }
  });

  it('asks the page for its own globals and its first screen', async () => {
    vi.useFakeTimers();
    const t = run();
    await vi.advanceTimersByTimeAsync(3000 + 1000);
    await t.finished;
    t.restore();
    expect(t.smoke.PAGE_PROBE).toMatch(/typeof Router !== "undefined"/);
    expect(t.smoke.PAGE_PROBE).toMatch(/app-view/);
    const all = { page: UP, offlineApp: 'ok', encryption: true, terminal: 'ok', code: 'ok', computer: 'ok', updates: 'ok', locked: 'ok' };
    expect(t.smoke.passed(all)).toBe(true);
    for (const key of Object.keys(all)) expect(t.smoke.passed({ ...all, [key]: key === 'page' ? { ...UP, view: false } : 'failed' })).toBe(false);
    expect(t.smoke.passed(null)).toBe(false);
  });

  it('blocks web requests during the offline probe and rejects even a working public frame', async () => {
    vi.useFakeTimers();
    const reply = vi.fn();
    const t = run({ offline: async (_code, filter) => {
      filter({ resourceType: 'subFrame' }, reply);
      return 'ok';
    } });
    try {
      await t.finished;
      expect(t.onBeforeRequest).toHaveBeenCalledWith({ urls: ['http://*/*', 'https://*/*'] }, expect.any(Function));
      expect(reply).toHaveBeenCalledWith({ cancel: true });
      expect(t.onBeforeRequest).toHaveBeenLastCalledWith(null);
      expect(JSON.parse(fs.readFileSync(t.out, 'utf8'))).toMatchObject({ offlineApp: 'external frame requested', ok: false });
    } finally { t.restore(); }
  });

  it('reports a stalled offline verifier, removes the network filter and continues the other checks', async () => {
    vi.useFakeTimers();
    const t = run({ offline: () => new Promise(() => {}) });
    try {
      await vi.advanceTimersByTimeAsync(31000);
      await t.finished;
      expect(t.onBeforeRequest).toHaveBeenLastCalledWith(null);
      expect(JSON.parse(fs.readFileSync(t.out, 'utf8'))).toMatchObject({ offlineApp: 'offline app timed out', terminal: 'ok', ok: false });
    } finally { t.restore(); }
  });

  it('does not pass on a key store that says anything but yes', async () => {
    vi.useFakeTimers();
    // With a yes it passes wherever the computer helper is there to answer.
    const yes = run({ encryption: async () => true });
    try {
      await vi.advanceTimersByTimeAsync(3000 + 1000);
      await yes.finished;
      const found = JSON.parse(fs.readFileSync(yes.out, 'utf8'));
      expect(found.ok).toBe(found.computer === 'ok');
    } finally { yes.restore(); }
    for (const answer of [false, 'maybe', undefined]) {
      const t = run({ encryption: async () => answer });
      try {
        await vi.advanceTimersByTimeAsync(3000 + 1000);
        await t.finished;
        expect(JSON.parse(fs.readFileSync(t.out, 'utf8')).ok).toBe(false);
        expect(t.exit).toHaveBeenCalledWith(1);
      } finally { t.restore(); }
    }
  });
});
