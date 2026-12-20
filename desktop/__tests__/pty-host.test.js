// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { createPtyHost, shellFor, terminalEnv, limits } = require('../pty-host.js');
const { fix } = require('../scripts/pty-helper.js');

/* A fake node-pty: spawn() hands back a process the test drives. */
function fakePty() {
  const procs = [];
  return {
    procs,
    spawn: vi.fn((file, args, opts) => {
      const p = {
        file, args, opts, written: [], sizes: [], killed: false, kills: [], paused: false, pauses: 0, pid: 4000 + procs.length,
        onData(fn) { p._data = fn; }, onExit(fn) { p._exit = fn; },
        write: (d) => p.written.push(d),
        resize: (c, r) => p.sizes.push([c, r]),
        kill: (signal) => { p.killed = true; p.kills.push(signal); },
        pause: () => { p.paused = true; p.pauses++; },
        resume: () => { p.paused = false; },
      };
      procs.push(p);
      return p;
    }),
  };
}
const CWD = path.resolve('/tmp/project');
const make = (over = {}) => {
  const pty = fakePty();
  const host = createPtyHost({ loadPty: () => pty, platform: 'darwin', env: { SHELL: '/bin/zsh', HOME: '/Users/me', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--x', npm_config_x: 'y' }, ...over });
  return { pty, host };
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the terminal host', () => {
  it('starts the user\'s login shell in the folder, sized as asked', () => {
    const { pty, host } = make();
    const r = host.open(1, { cwd: CWD, cols: 100, rows: 30 }, {});
    expect(r).toEqual({ id: 1, shell: 'zsh' });
    const p = pty.procs[0];
    expect(p.file).toBe('/bin/zsh');
    expect(p.args).toEqual(['-l']);
    expect(p.opts).toMatchObject({ cwd: CWD, cols: 100, rows: 30, name: 'xterm-256color' });
  });

  it('gives the shell the user\'s environment without the app\'s own switches', () => {
    const { pty, host } = make();
    host.open(1, { cwd: CWD }, {});
    const env = pty.procs[0].opts.env;
    expect(env).toMatchObject({ HOME: '/Users/me', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.NODE_OPTIONS).toBeUndefined();
    expect(env.npm_config_x).toBeUndefined();
  });

  it('falls back to a default size, and keeps a size within bounds', () => {
    const { pty, host } = make();
    host.open(1, { cwd: CWD, cols: 'wide', rows: -4 }, {});
    expect(pty.procs[0].opts).toMatchObject({ cols: 80, rows: 1 });
    host.open(1, { cwd: CWD, cols: 99999, rows: 99999 }, {});
    expect(pty.procs[1].opts).toMatchObject({ cols: limits.MAX_COLS, rows: limits.MAX_ROWS });
  });

  it('refuses a terminal with no folder, or a relative one', () => {
    const { host } = make();
    expect(() => host.open(1, {}, {})).toThrow(expect.objectContaining({ code: 'EINVAL' }));
    expect(() => host.open(1, { cwd: 'project' }, {})).toThrow(expect.objectContaining({ code: 'EINVAL' }));
  });

  it('says ENOPTY when node-pty can\'t load or the shell can\'t start', () => {
    const none = createPtyHost({ loadPty: () => { throw new Error('no build'); } });
    expect(() => none.open(1, { cwd: CWD }, {})).toThrow(expect.objectContaining({ code: 'ENOPTY' }));
    const broken = createPtyHost({ loadPty: () => ({ spawn: () => { throw new Error('posix_spawnp failed.'); } }), platform: 'darwin', env: {} });
    expect(() => broken.open(1, { cwd: CWD }, {})).toThrow(expect.objectContaining({ code: 'ENOPTY', message: expect.stringContaining('posix_spawnp') }));
    expect(broken.count()).toBe(0);
  });

  it('sends output in batches, and a large burst at once', () => {
    const { pty, host } = make();
    const onData = vi.fn();
    host.open(1, { cwd: CWD }, { onData });
    const p = pty.procs[0];
    p._data('a'); p._data('b');
    expect(onData).not.toHaveBeenCalled();
    vi.advanceTimersByTime(limits.FLUSH_MS);
    expect(onData).toHaveBeenCalledTimes(1);
    expect(onData).toHaveBeenCalledWith(1, 'ab');
    p._data('x'.repeat(limits.FLUSH_CHARS));
    expect(onData).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(100);
    expect(onData).toHaveBeenCalledTimes(2);
  });

  it('sends what is left, then the exit, when the shell ends', () => {
    const { pty, host } = make();
    const calls = [];
    host.open(1, { cwd: CWD }, { onData: (id, d) => calls.push(['data', id, d]), onExit: (id, e) => calls.push(['exit', id, e]) });
    pty.procs[0]._data('bye');
    pty.procs[0]._exit({ exitCode: 3, signal: 0 });
    expect(calls).toEqual([['data', 1, 'bye'], ['exit', 1, { exitCode: 3 }]]);
    expect(host.count(1)).toBe(0);
    expect(() => host.write(1, 1, 'x')).toThrow(expect.objectContaining({ code: 'ENOTERM' }));
  });

  it('writes and resizes only for the page that opened the terminal', () => {
    const { pty, host } = make();
    const { id } = host.open(1, { cwd: CWD }, {});
    host.write(1, id, 'ls\r');
    host.resize(1, id, 120, 40);
    expect(pty.procs[0].written).toEqual(['ls\r']);
    expect(pty.procs[0].sizes).toEqual([[120, 40]]);
    expect(() => host.write(2, id, 'rm -rf ~\r')).toThrow(expect.objectContaining({ code: 'ENOTERM' }));
    expect(() => host.resize(2, id, 10, 10)).toThrow(expect.objectContaining({ code: 'ENOTERM' }));
    expect(() => host.kill(2, id)).toThrow(expect.objectContaining({ code: 'ENOTERM' }));
    expect(pty.procs[0].written).toEqual(['ls\r']);
    expect(pty.procs[0].killed).toBe(false);
  });

  it('refuses input that is not text, or too long', () => {
    const { pty, host } = make();
    const { id } = host.open(1, { cwd: CWD }, {});
    expect(() => host.write(1, id, { toString: () => 'x' })).toThrow(expect.objectContaining({ code: 'EINVAL' }));
    expect(() => host.write(1, id, 'x'.repeat(limits.MAX_WRITE_CHARS + 1))).toThrow(expect.objectContaining({ code: 'EINVAL' }));
    expect(() => host.resize(1, id, '80', 24)).toThrow(expect.objectContaining({ code: 'EINVAL' }));
    expect(pty.procs[0].written).toEqual([]);
  });

  it('ends a terminal on kill, with no exit or late output sent after', () => {
    const { pty, host } = make();
    const onData = vi.fn(), onExit = vi.fn();
    const { id } = host.open(1, { cwd: CWD }, { onData, onExit });
    pty.procs[0]._data('half');
    host.kill(1, id);
    expect(pty.procs[0].killed).toBe(true);
    pty.procs[0]._data('still writing');
    pty.procs[0]._data('x'.repeat(limits.FLUSH_CHARS));
    pty.procs[0]._exit({ exitCode: 0 });
    vi.advanceTimersByTime(100);
    expect(onData).not.toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
  });

  it('kills a shell that ignores the hang-up, with its process group', () => {
    const killGroup = vi.fn();
    const { pty, host } = make({ killGroup });
    host.open(1, { cwd: CWD }, {});
    host.open(1, { cwd: CWD }, {});
    const [stubborn, polite] = pty.procs;
    host.kill(1, 1);
    host.kill(1, 2);
    expect(stubborn.kills).toEqual([undefined]);
    // The polite one ends on the hang-up: nothing more is sent to it.
    polite._exit({ exitCode: 0 });
    vi.advanceTimersByTime(limits.KILL_GRACE_MS - 1);
    expect(killGroup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(killGroup).toHaveBeenCalledTimes(1);
    expect(killGroup).toHaveBeenCalledWith(-stubborn.pid, 'SIGKILL');
    expect(stubborn.kills).toEqual([undefined, 'SIGKILL']);
    expect(polite.kills).toEqual([undefined]);
  });

  it('kills once more on Windows too, where there are no signals or groups', () => {
    const killGroup = vi.fn();
    const { pty, host } = make({ killGroup, platform: 'win32' });
    host.open(1, { cwd: CWD }, {});
    host.kill(1, 1);
    vi.advanceTimersByTime(limits.KILL_GRACE_MS);
    expect(killGroup).not.toHaveBeenCalled();
    expect(pty.procs[0].kills).toEqual([undefined, undefined]);
  });

  it('holds a program that floods the terminal, and lets it go on in the next stretch', () => {
    const { pty, host } = make();
    const onData = vi.fn();
    host.open(1, { cwd: CWD }, { onData });
    const p = pty.procs[0];
    const chunk = 'y\n'.repeat(32 * 1024);
    for (let sent = 0; sent < limits.RATE_CHARS - chunk.length; sent += chunk.length) p._data(chunk);
    expect(p.paused).toBe(false);
    p._data(chunk);
    expect(p.paused).toBe(true);
    // All of it still reaches the page: held, not dropped.
    vi.advanceTimersByTime(limits.FLUSH_MS);
    expect(onData.mock.calls.map(c => c[1].length).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(limits.RATE_CHARS);
    vi.advanceTimersByTime(limits.RATE_MS);
    expect(p.paused).toBe(false);
    // An ordinary command is never held.
    p._data('hello\n');
    expect(p.paused).toBe(false);
    expect(p.pauses).toBe(1);
  });

  it('lets a held shell go before it ends it', () => {
    const { pty, host } = make();
    host.open(1, { cwd: CWD }, {});
    const p = pty.procs[0];
    p._data('x'.repeat(limits.RATE_CHARS));
    expect(p.paused).toBe(true);
    host.kill(1, 1);
    expect(p.paused).toBe(false);
    expect(p.killed).toBe(true);
  });

  it('ends every terminal of one page, or all of them', () => {
    const { pty, host } = make();
    host.open(1, { cwd: CWD }, {});
    host.open(1, { cwd: CWD }, {});
    host.open(2, { cwd: CWD }, {});
    host.killAll(1);
    expect(pty.procs.map(p => p.killed)).toEqual([true, true, false]);
    expect(host.count()).toBe(1);
    host.killAll();
    expect(pty.procs[2].killed).toBe(true);
    expect(host.count()).toBe(0);
  });

  it('caps the terminals one page can hold open', () => {
    const { host } = make();
    for (let i = 0; i < limits.MAX_PER_OWNER; i++) host.open(1, { cwd: CWD }, {});
    expect(() => host.open(1, { cwd: CWD }, {})).toThrow(expect.objectContaining({ code: 'ELIMIT' }));
    expect(() => host.open(2, { cwd: CWD }, {})).not.toThrow();
  });

  it('gives each terminal its own id', () => {
    const { host } = make();
    const a = host.open(1, { cwd: CWD }, {}).id;
    host.kill(1, a);
    expect(host.open(1, { cwd: CWD }, {}).id).not.toBe(a);
  });
});

describe('shellFor', () => {
  it('uses the user\'s shell when it is one it knows, as a login shell', () => {
    expect(shellFor('darwin', { SHELL: '/opt/homebrew/bin/fish' })).toEqual({ file: '/opt/homebrew/bin/fish', args: ['-l'] });
    expect(shellFor('linux', { SHELL: '/usr/bin/bash' })).toEqual({ file: '/usr/bin/bash', args: ['-l'] });
  });
  it('falls back for a missing, relative or unknown shell', () => {
    expect(shellFor('darwin', {})).toEqual({ file: '/bin/zsh', args: ['-l'] });
    expect(shellFor('linux', { SHELL: 'zsh' })).toEqual({ file: '/bin/sh', args: ['-l'] });
    expect(shellFor('linux', { SHELL: '/usr/bin/python3' })).toEqual({ file: '/bin/sh', args: ['-l'] });
  });
  it('starts PowerShell on Windows', () => {
    expect(shellFor('win32', { SHELL: '/bin/zsh' })).toEqual({ file: 'powershell.exe', args: [] });
  });
});

describe('terminalEnv', () => {
  it('leaves the given environment as it was', () => {
    const env = { A: '1', NODE_OPTIONS: 'x' };
    terminalEnv(env);
    expect(env).toEqual({ A: '1', NODE_OPTIONS: 'x' });
  });

  // An app opened from the Dock or Finder has no LANG at all.
  it('gives a Mac terminal a UTF-8 locale when the app was started with none', () => {
    expect(terminalEnv({ PATH: '/usr/bin' }, 'darwin').LANG).toBe('en_US.UTF-8');
    // Set but empty is no locale either.
    expect(terminalEnv({ LANG: '', LC_ALL: '', LC_CTYPE: '' }, 'darwin').LANG).toBe('en_US.UTF-8');
  });

  it('leaves a locale the user set as it is', () => {
    expect(terminalEnv({ LANG: 'de_DE.UTF-8' }, 'darwin').LANG).toBe('de_DE.UTF-8');
    expect(terminalEnv({ LC_ALL: 'C' }, 'darwin').LANG).toBeUndefined();
    expect(terminalEnv({ LC_CTYPE: 'ja_JP.eucJP' }, 'darwin').LANG).toBeUndefined();
  });

  it('adds none on Windows, nor on Linux, where that locale may not be installed', () => {
    expect(terminalEnv({ PATH: 'x' }, 'win32').LANG).toBeUndefined();
    expect(terminalEnv({ PATH: 'x' }, 'linux').LANG).toBeUndefined();
  });

  it('is what a terminal on a Mac starts with', () => {
    const lib = fakePty();
    const host = createPtyHost({ loadPty: () => lib, platform: 'darwin', env: { PATH: '/usr/bin', SHELL: '/bin/zsh' } });
    host.open(1, { cwd: CWD }, {});
    expect(lib.procs[0].opts.env).toMatchObject({ LANG: 'en_US.UTF-8', TERM: 'xterm-256color' });
    host.killAll();
  });
});

describe('the node-pty helper fix', () => {
  let dir;
  beforeEach(() => { vi.useRealTimers(); dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pty-helper-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  it.skipIf(process.platform === 'win32')('makes a prebuilt spawn-helper executable, once', () => {
    const helper = path.join(dir, 'prebuilds', 'darwin-arm64', 'spawn-helper');
    fs.mkdirSync(path.dirname(helper), { recursive: true });
    fs.writeFileSync(helper, 'x', { mode: 0o644 });
    fs.mkdirSync(path.join(dir, 'prebuilds', 'win32-x64'));
    expect(fix(dir)).toEqual([helper]);
    expect(fs.statSync(helper).mode & 0o111).toBe(0o111);
    expect(fix(dir)).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('leaves a helper it may not change, without failing the install', () => {
    const helper = path.join(dir, 'build', 'Release', 'spawn-helper');
    fs.mkdirSync(path.dirname(helper), { recursive: true });
    fs.writeFileSync(helper, 'x', { mode: 0o644 });
    const chmod = vi.spyOn(fs, 'chmodSync').mockImplementation(() => { throw new Error('EPERM'); });
    expect(fix(dir)).toEqual([]);
    chmod.mockRestore();
  });

  it('does nothing where node-pty is not installed', () => {
    expect(fix(path.join(dir, 'nope'))).toEqual([]);
  });
});
