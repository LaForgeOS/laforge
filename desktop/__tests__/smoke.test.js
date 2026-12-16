// @vitest-environment node
/**
 * The release build's start-up check (smoke.js), with the app, the key
 * store and each thing it starts replaced by stand-ins.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const Module = require('module');

function run({ encryption }) {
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
  let loaded;
  const win = { webContents: { once: (_e, fn) => { loaded = fn; }, executeJavaScript: async () => ({ title: 'La Forge', desktop: true, platform: process.platform, app: true }) } };
  // Its own requires (node-pty, computer-host) happen while it runs.
  Module._load = function (request, ...rest) { return Object.prototype.hasOwnProperty.call(fakes, request) ? fakes[request] : load.call(this, request, ...rest); };
  smoke(win, out);
  const finished = loaded();
  return { out, exit, finished, restore: () => { Module._load = load; } };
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
