'use strict';
/**
 * Code's terminal: the user's own shell on a pseudo-terminal (node-pty), one
 * or more per window, started in the open folder. Unlike Workspace.run,
 * which runs one command and collects its output for the agent, a terminal
 * here is interactive: the page sends keystrokes and gets the raw output,
 * which it draws with a terminal emulator.
 *
 * node-pty is the desktop app's one native module. It loads on first use;
 * when it can't (no build for this platform), open() fails with ENOPTY and
 * the page falls back to running single commands.
 *
 * Each terminal belongs to the page that opened it (`owner`, a webContents
 * id): only that page can write to it, resize it or end it.
 */

const path = require('path');

const MAX_PER_OWNER = 4;
const MAX_WRITE_CHARS = 1024 * 1024;
const MIN_COLS = 2, MAX_COLS = 500, MIN_ROWS = 1, MAX_ROWS = 300;
// Output is sent in batches: a busy command writes thousands of small
// chunks a second, and each one sent alone would swamp the page.
const FLUSH_MS = 8;
const FLUSH_CHARS = 64 * 1024;
// A brake on a program that floods the terminal (`yes`, a runaway log): the
// most output passed on in one RATE_MS. Past it the shell's side is held
// until the next one, so the page keeps up and Ctrl+C still gets through.
// It is far more than anyone reads, and a held program loses nothing.
const RATE_MS = 250;
const RATE_CHARS = 1024 * 1024;
// A closed terminal's shell gets a hang-up, as from a closed window. One
// that ignores it is killed after this long.
const KILL_GRACE_MS = 2000;
const POSIX_SHELLS = new Set(['sh', 'bash', 'zsh', 'fish', 'dash', 'ksh']);
const MAC_LOCALE = 'en_US.UTF-8';

class PtyHostError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const _clamp = (n, lo, hi, fallback) => (Number.isInteger(n) ? Math.min(hi, Math.max(lo, n)) : fallback);

/* The user's shell as a login shell, so it reads their profile and gets the
   PATH their own terminal has. */
function shellFor(platform, env) {
  if (platform === 'win32') return { file: 'powershell.exe', args: [] };
  const user = env.SHELL || '';
  const known = path.isAbsolute(user) && POSIX_SHELLS.has(path.basename(user));
  return { file: known ? user : (platform === 'darwin' ? '/bin/zsh' : '/bin/sh'), args: ['-l'] };
}

/* The user's environment minus what only matters to the app itself, as for
   commands (code-host.js), plus what tells programs they are in a terminal
   that draws colour. An app opened from the Dock or Finder has no LANG at
   all, and without a locale `ls` prints accented names as question marks
   and the shell garbles typed ones, so a Mac terminal gets a UTF-8 one
   unless the user set a locale. Only on a Mac: every Mac has this locale,
   and a Linux system that lacks it would warn on every command. */
function terminalEnv(env, platform = process.platform) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith('ELECTRON_') || k === 'NODE_OPTIONS' || k.startsWith('npm_')) continue;
    out[k] = v;
  }
  if (platform === 'darwin' && !out.LC_ALL && !out.LC_CTYPE && !out.LANG) out.LANG = MAC_LOCALE;
  out.TERM = 'xterm-256color';
  out.COLORTERM = 'truecolor';
  out.TERM_PROGRAM = 'LaForge';
  return out;
}

function createPtyHost({ loadPty = () => require('node-pty'), platform = process.platform, env = process.env, killGroup = (pid, signal) => process.kill(pid, signal) } = {}) {
  let pty = null;
  let seq = 0;
  const sessions = new Map(); // id → { owner, proc, buf, timer, onData }

  function _load() {
    if (pty) return pty;
    try { pty = loadPty(); }
    catch (e) { throw new PtyHostError('ENOPTY', 'The terminal could not start on this computer: ' + ((e && e.message) || e)); }
    return pty;
  }

  function _mine(owner, id) {
    const s = sessions.get(id);
    if (!s || s.owner !== owner) throw new PtyHostError('ENOTERM', 'That terminal has ended.');
    return s;
  }

  function _flush(s) {
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (!s.buf) return;
    const data = s.buf;
    s.buf = '';
    s.onData(data);
  }

  /** Starts a shell in `cwd`. Resolves to { id, shell }. onData(id, text) gets its output, onExit(id, { exitCode }) its end. */
  function open(owner, { cwd, cols, rows } = {}, { onData, onExit } = {}) {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new PtyHostError('EINVAL', 'A terminal needs a folder to start in.');
    let mine = 0;
    for (const s of sessions.values()) if (s.owner === owner) mine++;
    if (mine >= MAX_PER_OWNER) throw new PtyHostError('ELIMIT', 'Only ' + MAX_PER_OWNER + ' terminals can be open at once. Close one first.');
    const lib = _load();
    const sh = shellFor(platform, env);
    let proc;
    try {
      proc = lib.spawn(sh.file, sh.args, {
        name: 'xterm-256color',
        cols: _clamp(cols, MIN_COLS, MAX_COLS, 80),
        rows: _clamp(rows, MIN_ROWS, MAX_ROWS, 24),
        cwd,
        env: terminalEnv(env, platform),
      });
    } catch (e) {
      throw new PtyHostError('ENOPTY', 'The terminal could not start: ' + ((e && e.message) || e));
    }
    const id = ++seq;
    const s = { owner, proc, buf: '', timer: null, exited: false, rate: 0, held: null, onData: (data) => { if (onData) onData(id, data); } };
    sessions.set(id, s);
    proc.onData((data) => {
      // A killed terminal's shell can still be writing: none of that goes on.
      if (sessions.get(id) !== s) return;
      s.buf += data;
      if (s.buf.length >= FLUSH_CHARS) _flush(s);
      else if (!s.timer) s.timer = setTimeout(() => { s.timer = null; _flush(s); }, FLUSH_MS);
      // Too much at once: hold the shell's side until the next stretch.
      s.rate += data.length;
      if (!s.rateTimer) s.rateTimer = setTimeout(() => { s.rateTimer = null; s.rate = 0; _release(s); }, RATE_MS);
      if (s.rate >= RATE_CHARS && !s.held && typeof proc.pause === 'function') {
        s.held = true;
        try { proc.pause(); } catch { s.held = null; }
      }
    });
    proc.onExit((e) => {
      s.exited = true;
      if (s.killTimer) { clearTimeout(s.killTimer); s.killTimer = null; }
      if (s.rateTimer) { clearTimeout(s.rateTimer); s.rateTimer = null; }
      if (sessions.get(id) !== s) return;
      _flush(s);
      sessions.delete(id);
      if (onExit) onExit(id, { exitCode: e && Number.isInteger(e.exitCode) ? e.exitCode : null });
    });
    return { id, shell: path.basename(sh.file) };
  }

  /** What the user typed or pasted. */
  function write(owner, id, data) {
    const s = _mine(owner, id);
    if (typeof data !== 'string' || data.length > MAX_WRITE_CHARS) throw new PtyHostError('EINVAL', 'That is too much to send to the terminal at once.');
    s.proc.write(data);
    return true;
  }

  function resize(owner, id, cols, rows) {
    const s = _mine(owner, id);
    if (!Number.isInteger(cols) || !Number.isInteger(rows)) throw new PtyHostError('EINVAL', 'A terminal size is two whole numbers.');
    try { s.proc.resize(_clamp(cols, MIN_COLS, MAX_COLS, 80), _clamp(rows, MIN_ROWS, MAX_ROWS, 24)); } catch { /* it ended in between */ }
    return true;
  }

  // Lets a held shell write again.
  function _release(s) {
    if (!s.held) return;
    s.held = null;
    try { s.proc.resume(); } catch { /* it ended in between */ }
  }

  function _end(id, s) {
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (s.rateTimer) { clearTimeout(s.rateTimer); s.rateTimer = null; }
    s.buf = '';
    sessions.delete(id);
    // A held shell must be let go to take the signal's effect.
    _release(s);
    try { s.proc.kill(); } catch { /* already gone */ }
    if (s.exited) return;
    // The hang-up is a request. A program that ignores it would run on with
    // no terminal and nobody able to reach it, so it is killed after a
    // moment: the shell and its own process group. Windows' kill is
    // already final.
    s.killTimer = setTimeout(() => {
      s.killTimer = null;
      if (s.exited) return;
      if (platform !== 'win32' && Number.isInteger(s.proc.pid) && s.proc.pid > 1) {
        try { killGroup(-s.proc.pid, 'SIGKILL'); } catch { /* no such group */ }
      }
      try { s.proc.kill(platform === 'win32' ? undefined : 'SIGKILL'); } catch { /* already gone */ }
    }, KILL_GRACE_MS);
    if (typeof s.killTimer.unref === 'function') s.killTimer.unref();
  }

  /** Ends a terminal: its shell gets the hang-up a closed terminal window sends, and is killed if it ignores that. No onExit follows. */
  function kill(owner, id) {
    _end(id, _mine(owner, id));
    return true;
  }

  /** Ends every terminal of a page (its folder changed, it reloaded or closed), or all of them. */
  function killAll(owner) {
    for (const [id, s] of [...sessions]) if (owner === undefined || s.owner === owner) _end(id, s);
  }

  return { open, write, resize, kill, killAll, count: (owner) => [...sessions.values()].filter(s => owner === undefined || s.owner === owner).length };
}

module.exports = { createPtyHost, PtyHostError, shellFor, terminalEnv, limits: { MAX_PER_OWNER, MAX_WRITE_CHARS, MAX_COLS, MAX_ROWS, FLUSH_MS, FLUSH_CHARS, RATE_MS, RATE_CHARS, KILL_GRACE_MS } };
