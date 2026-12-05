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

  it('draws the screen, starts a shell at its size and takes focus', async () => {
    const { term, panel } = await mounted();
    expect(panel.getAttribute('aria-label')).toBe('Terminal in project');
    expect(panel.querySelector('.term-holder .xterm')).not.toBeNull();
    expect(host.open).toHaveBeenCalledWith({ cols: 80, rows: 24 });
    expect(panel.dataset.state).toBe('open');
    expect(term.focus).toHaveBeenCalled();
    expect(term.options.scrollback).toBeGreaterThan(1000);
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
  });

  it('gives xterm a selection color it can read: the text color, see-through', async () => {
    box.style.color = 'rgb(10, 10, 10)';
    const { term } = await mounted();
    // xterm reads rgba() and hex only; anything else leaves selected text invisible.
    expect(term.options.theme.selectionBackground).toBe('rgba(10, 10, 10, 0.25)');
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
