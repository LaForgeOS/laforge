/**
 * TerminalPanel (lib/terminal-panel.js): the terminal any view can show.
 * Pinned here: one shell per key kept while its screen is away, input and
 * output routed by the host's id, a new shell on Enter after one ends, and
 * the hand-back when the desktop app can't run a terminal.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { installFakeXterm, fakeTerminalHost } from './helpers/fake-terminal.js';

installViewMocks();
loadModule('lib/terminal-panel.js');

const tick = () => new Promise(r => setTimeout(r, 0));
const flush = async () => { for (let i = 0; i < 5; i++) await tick(); };
let xterm, host, box;

beforeEach(() => {
  TerminalPanel._reset();
  xterm = installFakeXterm();
  host = fakeTerminalHost();
  window.NiceDesktop = { terminal: host };
  document.body.innerHTML = '<div id="box"></div>';
  box = document.getElementById('box');
});
afterEach(() => { TerminalPanel._reset(); xterm.uninstall(); delete window.NiceDesktop; });

async function mounted(opts = {}) {
  const pane = TerminalPanel.mount(box, { key: 'k', label: 'Terminal in project', ...opts });
  await flush();
  return { pane, term: xterm.made[xterm.made.length - 1], panel: box.querySelector('.term-panel') };
}

describe('TerminalPanel', () => {
  it('is available only in the desktop app', () => {
    expect(TerminalPanel.available()).toBe(true);
    delete window.NiceDesktop;
    expect(TerminalPanel.available()).toBe(false);
  });

  it('draws the screen and starts a shell at its size, leaving focus where it was', async () => {
    const { term, panel } = await mounted();
    expect(panel.getAttribute('aria-label')).toBe('Terminal in project. Shift+Escape leaves the terminal.');
    expect(panel.querySelector('.term-holder .xterm')).not.toBeNull();
    expect(host.open).toHaveBeenCalledWith({ cols: 80, rows: 24 });
    expect(panel.dataset.state).toBe('open');
    expect(term.focus).not.toHaveBeenCalled();
    expect(term.options.scrollback).toBeGreaterThan(1000);
  });

  it('takes the keyboard only when asked to', async () => {
    const { term } = await mounted({ focus: true });
    expect(term.focus).toHaveBeenCalledTimes(1);
  });

  it('gives every key to the shell but Shift+Escape, which leaves the terminal', async () => {
    const onLeave = vi.fn();
    const { term, pane } = await mounted({ onLeave });
    expect(term.press({ key: 'Tab' })).toBe(true);
    expect(term.press({ key: 'Escape' })).toBe(true);
    expect(term.press({ key: 'Escape', shiftKey: true, ctrlKey: true })).toBe(true);
    expect(onLeave).not.toHaveBeenCalled();
    expect(term.press({ key: 'Escape', shiftKey: true })).toBe(false);
    expect(onLeave).toHaveBeenCalledTimes(1);
    // With nowhere named to go, focus just leaves.
    pane.unmount();
    expect(term.press({ key: 'Escape', shiftKey: true })).toBe(false);
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(term.blur).toHaveBeenCalledTimes(1);
  });

  it('sends a large paste in pieces, in order, with what is typed after it behind', async () => {
    const { term } = await mounted();
    const big = Array.from({ length: 1200000 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
    term.type(big);
    term.type('ls\r');
    await vi.waitFor(() => expect(host.write.mock.calls.at(-1)[1]).toBe('ls\r'));
    const sent = host.write.mock.calls.map(c => c[1]);
    expect(sent.length).toBeGreaterThan(2);
    expect(sent.every(p => p.length <= 65536)).toBe(true);
    expect(sent.slice(0, -1).join('')).toBe(big);
    // Once it has gone, a key is sent at once again.
    await flush();
    term.type('x');
    expect(host.write.mock.calls.at(-1)[1]).toBe('x');
  });

  it('stops a paste when its shell ends part-way', async () => {
    const { term, panel } = await mounted();
    host.write.mockImplementationOnce(async () => true).mockImplementationOnce(async () => { throw { code: 'ENOTERM' }; });
    term.type('y'.repeat(300000));
    await vi.waitFor(() => expect(panel.dataset.state).toBe('ended'));
    expect(host.write).toHaveBeenCalledTimes(2);
  });

  it('waits for the terminal font before it measures, but not for long', async () => {
    let loaded;
    const load = vi.fn(() => new Promise((r) => { loaded = r; }));
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load } });
    try {
      TerminalPanel.mount(box, { key: 'f', label: 'Terminal' });
      await flush();
      expect(load).toHaveBeenCalledTimes(1);
      expect(load.mock.calls[0][0]).toMatch(/^\d+(\.\d+)?px /);
      expect(xterm.made.length ? box.querySelector('.xterm') : null).toBeNull();
      loaded();
      await flush();
      expect(box.querySelector('.term-holder .xterm')).not.toBeNull();
      // A font that never comes does not hold the terminal back for good.
      TerminalPanel._reset();
      box.innerHTML = '';
      vi.useFakeTimers();
      load.mockImplementation(() => new Promise(() => {}));
      TerminalPanel.mount(box, { key: 'g', label: 'Terminal' });
      await vi.advanceTimersByTimeAsync(1600);
      expect(box.querySelector('.term-holder .xterm')).not.toBeNull();
    } finally { vi.useRealTimers(); delete document.fonts; }
  });

  it('fits once more when the first fit changed what fits', async () => {
    const { term } = await mounted();
    const fit = term._fit;
    const before = fit.fits || 0;
    // As when the font arrived between two measures: the rows no longer match.
    fit.proposeDimensions = () => ({ cols: 80, rows: 20 });
    const holder = box.querySelector('.term-holder');
    Object.defineProperty(holder, 'clientWidth', { configurable: true, value: 600 });
    Object.defineProperty(holder, 'clientHeight', { configurable: true, value: 400 });
    document.dispatchEvent(new Event('nice:theme-change'));
    expect(fit.fits).toBe(before + 2);
    fit.proposeDimensions = () => ({ cols: term.cols, rows: term.rows });
    const mid = fit.fits;
    document.dispatchEvent(new Event('nice:theme-change'));
    expect(fit.fits).toBe(mid + 1);
  });

  it('sends what is typed to its shell and draws that shell\'s output only', async () => {
    const { term } = await mounted();
    term.type('ls\r');
    expect(host.write).toHaveBeenCalledWith(1, 'ls\r');
    host.emitData(1, 'a.js\r\n');
    host.emitData(99, 'NOT MINE');
    expect(term.written).toEqual(['a.js\r\n']);
  });

  it('tells the shell when the screen changes size', async () => {
    const { term } = await mounted();
    host.resize.mockClear();
    term.size(120, 40);
    expect(host.resize).toHaveBeenCalledWith(1, 120, 40);
  });

  it('keeps the shell and its screen while the panel is away', async () => {
    const first = await mounted();
    host.emitData(1, 'before\r\n');
    first.pane.unmount();
    expect(box.querySelector('.term-holder')).toBeNull();
    host.emitData(1, 'while away\r\n');
    expect(host.kill).not.toHaveBeenCalled();
    const again = await mounted();
    expect(xterm.made.length).toBe(1);
    expect(host.open).toHaveBeenCalledTimes(1);
    expect(again.panel.querySelector('.term-holder .xterm')).not.toBeNull();
    expect(again.term.written).toEqual(['before\r\n', 'while away\r\n']);
  });

  it('keeps a terminal per key', async () => {
    await mounted({ key: 'a' });
    await mounted({ key: 'b' });
    expect(host.open).toHaveBeenCalledTimes(2);
    expect(TerminalPanel.has('a') && TerminalPanel.has('b')).toBe(true);
  });

  it('says when the shell ended and starts a new one on Enter', async () => {
    const { term, panel } = await mounted();
    host.emitExit(1, 0);
    expect(panel.dataset.state).toBe('ended');
    expect(term.written.join('')).toContain('The shell ended. Press Enter to start a new one.');
    term.type('x');
    expect(host.write).not.toHaveBeenCalled();
    expect(host.open).toHaveBeenCalledTimes(1);
    term.type('\r');
    await flush();
    expect(term.reset).toHaveBeenCalled();
    expect(host.open).toHaveBeenCalledTimes(2);
    expect(panel.dataset.state).toBe('open');
    term.type('ls\r');
    expect(host.write).toHaveBeenCalledWith(2, 'ls\r');
  });

  it('hands back to the view when this computer can\'t run a terminal', async () => {
    host.open.mockRejectedValueOnce({ code: 'ENOPTY', message: 'no build' });
    const onUnavailable = vi.fn();
    await mounted({ onUnavailable });
    expect(onUnavailable).toHaveBeenCalledWith('no build');
    expect(TerminalPanel.available()).toBe(false);
    expect(TerminalPanel.has('k')).toBe(false);
  });

  it('shows another failure in the screen and tries again on Enter', async () => {
    host.open.mockRejectedValueOnce({ code: 'ELIMIT', message: 'Only 4 terminals can be open at once.\x1b[31m' });
    const { term, panel } = await mounted();
    expect(panel.dataset.state).toBe('ended');
    expect(term.written.join('')).toContain('Only 4 terminals can be open at once.');
    expect(term.written.join('')).not.toContain('\x1b[31m');
    expect(TerminalPanel.available()).toBe(true);
    term.type('\r');
    await flush();
    expect(panel.dataset.state).toBe('open');
  });

  it('ends the shell and forgets the screen on close', async () => {
    const { term } = await mounted();
    TerminalPanel.close('k');
    expect(host.kill).toHaveBeenCalledWith(1);
    expect(term.dispose).toHaveBeenCalled();
    expect(TerminalPanel.has('k')).toBe(false);
    // A write that was on its way comes back refused: nothing is drawn.
    term.type('x');
    expect(box.querySelector('.term-holder')).toBeNull();
    host.emitData(1, 'late');
    expect(term.written).toEqual([]);
  });

  it('ends a shell that comes back after its terminal was closed', async () => {
    let open;
    host.open.mockImplementationOnce(() => new Promise(r => { open = r; }));
    TerminalPanel.mount(box, { key: 'k' });
    await flush();
    TerminalPanel.close('k');
    open({ id: 7, shell: 'zsh' });
    await flush();
    expect(host.kill).toHaveBeenCalledWith(7);
  });

  it('takes the theme\'s colors, again when the theme changes', async () => {
    const { term, panel } = await mounted();
    panel.style.color = 'rgb(1, 2, 3)';
    panel.style.fontSize = '12px';
    document.dispatchEvent(new CustomEvent('nice:theme-change'));
    expect(term.options.theme.foreground).toBe('rgb(1, 2, 3)');
    expect(term.options.fontSize).toBe(12);
    // The pixel font leaves no space between lines: the style asks for some.
    expect(term.options.lineHeight).toBe(1);
    panel.style.setProperty('--term-line', '1.5');
    document.dispatchEvent(new Event('nice:theme-change'));
    expect(term.options.lineHeight).toBe(1.5);
  });

  // xterm keeps the width of the letters it measured, those of a font that
  // stood in included, until it is given another one.
  it('measures its letters again when their font arrives', async () => {
    const fonts = Object.assign(new EventTarget(), { load: async () => [] });
    Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
    const look = document.head.appendChild(document.createElement('style'));
    look.textContent = '.term-panel { font-family:Pixel; }';
    try {
      const { term, pane } = await mounted();
      let now = term.options.fontFamily;
      const measured = [];
      Object.defineProperty(term.options, 'fontFamily', { get: () => now, set: (f) => { if (f !== now) measured.push(f); now = f; } });
      fonts.dispatchEvent(new Event('loadingdone'));
      expect(measured).toEqual(['monospace', 'Pixel']);
      // One that is not on the page is measured when it comes back.
      pane.unmount();
      fonts.dispatchEvent(new Event('loadingdone'));
      expect(measured).toEqual(['monospace', 'Pixel', 'monospace']);
      await mounted();
      expect(measured).toEqual(['monospace', 'Pixel', 'monospace', 'Pixel']);
    } finally { look.remove(); delete document.fonts; }
  });

  it('gives xterm a selection color it can read: the text color, see-through', async () => {
    box.style.color = 'rgb(10, 10, 10)';
    const { term } = await mounted();
    // xterm reads rgba() and hex only; anything else leaves selected text invisible.
    expect(term.options.theme.selectionBackground).toBe('rgba(10, 10, 10, 0.25)');
  });

  it('falls back to a selection color that shows when the text color is not rgb()', async () => {
    const real = window.getComputedStyle;
    window.getComputedStyle = (el) => { const cs = real(el); return el.classList.contains('term-panel') ? { color: 'oklch(0.2 0 0)', backgroundColor: cs.backgroundColor, fontFamily: 'monospace', fontSize: '13px', getPropertyValue: () => '' } : cs; };
    try {
      const { term } = await mounted();
      expect(term.options.theme.selectionBackground).toBe('rgba(128, 128, 128, 0.3)');
    } finally { window.getComputedStyle = real; }
  });

  it('refits once after a run of resizes, and not after it has left the page', async () => {
    const observers = [];
    globalThis.ResizeObserver = class { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} disconnect() { this.gone = true; } };
    try {
      const { pane, panel } = await mounted();
      const holder = panel.querySelector('.term-holder');
      Object.defineProperty(holder, 'clientWidth', { configurable: true, value: 400 });
      Object.defineProperty(holder, 'clientHeight', { configurable: true, value: 300 });
      const fit = xterm.made[0];
      const fits = () => fit._fit.fits || 0;
      const before = fits();
      vi.useFakeTimers();
      for (let i = 0; i < 20; i++) { observers[0].fn(); vi.advanceTimersByTime(10); }
      expect(fits()).toBe(before);
      vi.advanceTimersByTime(100);
      expect(fits()).toBe(before + 1);
      observers[0].fn();
      pane.unmount();
      vi.advanceTimersByTime(100);
      expect(fits()).toBe(before + 1);
      expect(observers[0].gone).toBe(true);
    } finally { vi.useRealTimers(); delete globalThis.ResizeObserver; }
  });

  it('shows a terminal the desktop app ended without a word as ended, on the next key', async () => {
    const { term, panel } = await mounted();
    host.write.mockRejectedValueOnce({ code: 'ENOTERM', message: 'That terminal has ended.' });
    term.type('l');
    await flush();
    expect(panel.dataset.state).toBe('ended');
    term.type('\r');
    await flush();
    expect(host.open).toHaveBeenCalledTimes(2);
    expect(panel.dataset.state).toBe('open');
  });

  it('subscribes to the host once however many terminals there are', async () => {
    await mounted({ key: 'a' });
    await mounted({ key: 'b' });
    expect(host.listeners()).toBe(2);
    TerminalPanel._reset();
    expect(host.listeners()).toBe(0);
  });
});
