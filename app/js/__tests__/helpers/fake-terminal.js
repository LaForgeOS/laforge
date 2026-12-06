/**
 * Stand-ins for the terminal's two outside parts, for tests:
 *   installFakeXterm()  — xterm.js's Terminal and FitAddon globals
 *   fakeTerminalHost()  — window.NiceDesktop.terminal (desktop/preload.js)
 */
import { vi } from 'vitest';

export function installFakeXterm() {
  const made = [];
  class Terminal {
    constructor(options) {
      this.options = { ...options };
      this.cols = 80; this.rows = 24;
      this.written = [];
      this.focus = vi.fn(); this.blur = vi.fn(); this.reset = vi.fn(); this.dispose = vi.fn();
      made.push(this);
    }
    loadAddon(a) { a.term = this; this._fit = a; }
    open(el) { this.element = el; el.insertAdjacentHTML('beforeend', '<div class="xterm"></div>'); }
    write(d) { this.written.push(d); }
    onData(fn) { this._data = fn; }
    onResize(fn) { this._resize = fn; }
    attachCustomKeyEventHandler(fn) { this._keys = fn; }
    /** As if this key was pressed in the terminal: true when the shell gets it. */
    press(init) { const e = new KeyboardEvent('keydown', { cancelable: true, ...init }); return this._keys ? this._keys(e) : true; }
    /** As if the user typed this. */
    type(d) { this._data(d); }
    /** As if the panel was resized. */
    size(cols, rows) { this.cols = cols; this.rows = rows; this._resize({ cols, rows }); }
  }
  globalThis.Terminal = Terminal;
  globalThis.FitAddon = { FitAddon: class { fit() { this.fits = (this.fits || 0) + 1; } } };
  return { made, uninstall() { delete globalThis.Terminal; delete globalThis.FitAddon; } };
}

export function fakeTerminalHost({ fail } = {}) {
  const data = new Set(), exit = new Set();
  let seq = 0;
  const host = {
    open: vi.fn(async () => { if (fail) throw fail; return { id: ++seq, shell: 'zsh' }; }),
    write: vi.fn(async () => true),
    resize: vi.fn(async () => true),
    kill: vi.fn(async () => true),
    onData: vi.fn((fn) => { data.add(fn); return () => data.delete(fn); }),
    onExit: vi.fn((fn) => { exit.add(fn); return () => exit.delete(fn); }),
    emitData: (id, text) => data.forEach(fn => fn({ id, data: text })),
    emitExit: (id, exitCode = 0) => exit.forEach(fn => fn({ id, exitCode })),
    listeners: () => data.size + exit.size,
  };
  return host;
}
