/**
 * IdleTimeout (lib/idle-timeout.js): signing out after 30 idle minutes and
 * a 5-minute warning, counted across tabs. Pinned:
 *   - an idle tab warns, then signs out,
 *   - use in this tab, or in another tab, keeps the session,
 *   - use in another tab puts away a warning showing here,
 *   - this tab's use reaches the others.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/idle-timeout.js');

const MIN = 60 * 1000;
let calls;
const start = () => IdleTimeout.start({
  warn: () => calls.push('warn'),
  dismiss: () => calls.push('dismiss'),
  expire: () => calls.push('expire'),
});
// Another tab was used now: it writes the time, and this tab hears of it.
const otherTab = () => {
  localStorage.setItem(IdleTimeout.KEY, String(Date.now()));
  window.dispatchEvent(new StorageEvent('storage', { key: IdleTimeout.KEY }));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-09T12:00:00Z'));
  localStorage.clear();
  calls = [];
});
afterEach(() => { IdleTimeout.stop(); vi.useRealTimers(); });

describe('IdleTimeout', () => {
  it('warns after 30 idle minutes, then signs out 5 minutes later', () => {
    start();
    vi.advanceTimersByTime(30 * MIN - 1);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(['warn']);
    vi.advanceTimersByTime(5 * MIN);
    expect(calls).toEqual(['warn', 'dismiss', 'expire']);
  });

  it('starts the count over from a use in this tab, and a use puts the warning away', () => {
    start();
    vi.advanceTimersByTime(20 * MIN);
    document.dispatchEvent(new Event('keydown'));
    vi.advanceTimersByTime(29 * MIN);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1 * MIN);
    expect(calls).toEqual(['warn']);
    document.dispatchEvent(new Event('pointerdown'));
    expect(calls).toEqual(['warn', 'dismiss']);
    vi.advanceTimersByTime(29 * MIN);
    expect(calls).toEqual(['warn', 'dismiss']);
  });

  it('counts a click alone (a screen reader\'s) as a use, so "I\'m still here" keeps the session', () => {
    start();
    vi.advanceTimersByTime(31 * MIN);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(calls).toEqual(['warn', 'dismiss']);
    vi.advanceTimersByTime(10 * MIN);
    expect(calls).toEqual(['warn', 'dismiss']);
  });

  it('keeps the session while another tab is in use', () => {
    start();
    for (let i = 0; i < 6; i++) { vi.advanceTimersByTime(20 * MIN); otherTab(); }
    expect(calls).toEqual([]);
    // Two hours in, 30 minutes after the other tab's last use, it warns.
    vi.advanceTimersByTime(30 * MIN - 1);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(['warn']);
  });

  it('puts its warning away when another tab is used', () => {
    start();
    vi.advanceTimersByTime(31 * MIN);
    expect(calls).toEqual(['warn']);
    otherTab();
    expect(calls).toEqual(['warn', 'dismiss']);
    vi.advanceTimersByTime(10 * MIN);
    expect(calls).toEqual(['warn', 'dismiss']);
  });

  it('tells other tabs of a use: at once while a warning shows, otherwise every 15 seconds at most', () => {
    start();
    const opened = Date.now();
    expect(Number(localStorage.getItem(IdleTimeout.KEY))).toBe(opened);
    vi.advanceTimersByTime(5000);
    document.dispatchEvent(new Event('mousemove'));
    expect(Number(localStorage.getItem(IdleTimeout.KEY))).toBe(opened);
    vi.advanceTimersByTime(10000);
    document.dispatchEvent(new Event('mousemove'));
    expect(Number(localStorage.getItem(IdleTimeout.KEY))).toBe(Date.now());
    vi.advanceTimersByTime(30 * MIN);
    expect(calls).toEqual(['warn']);
    vi.advanceTimersByTime(1000);
    document.dispatchEvent(new Event('keydown'));
    expect(Number(localStorage.getItem(IdleTimeout.KEY))).toBe(Date.now());
  });

  it('counts a scroll inside the page, not only the page\'s own', () => {
    const pane = document.createElement('div');
    document.body.appendChild(pane);
    start();
    vi.advanceTimersByTime(25 * MIN);
    pane.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(10 * MIN);
    expect(calls).toEqual([]);
    pane.remove();
  });

  it('does not sign out while work the user set going runs, and counts 30 minutes from its end', () => {
    start();
    const release = IdleTimeout.hold();
    vi.advanceTimersByTime(3 * 60 * MIN);
    expect(calls).toEqual([]);
    // Other tabs hear of it too.
    expect(Date.now() - Number(localStorage.getItem(IdleTimeout.KEY))).toBeLessThanOrEqual(15 * 1000);
    release();
    vi.advanceTimersByTime(30 * MIN - 1);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(['warn']);
    vi.advanceTimersByTime(5 * MIN);
    expect(calls).toEqual(['warn', 'dismiss', 'expire']);
  });

  it('puts a showing warning away once work starts, and holds while any work runs', () => {
    start();
    vi.advanceTimersByTime(31 * MIN);
    expect(calls).toEqual(['warn']);
    const a = IdleTimeout.hold();
    expect(calls).toEqual(['warn', 'dismiss']);
    const b = IdleTimeout.hold();
    a();
    a();   // a second call of the same release does nothing
    vi.advanceTimersByTime(60 * MIN);
    expect(calls).toEqual(['warn', 'dismiss']);
    b();
    vi.advanceTimersByTime(36 * MIN);
    expect(calls).toEqual(['warn', 'dismiss', 'warn', 'dismiss', 'expire']);
  });

  it('counts a use from outside the page, such as a message from the paired phone', () => {
    start();
    vi.advanceTimersByTime(25 * MIN);
    IdleTimeout.use();
    vi.advanceTimersByTime(25 * MIN);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(5 * MIN);
    expect(calls).toEqual(['warn']);
  });

  it('does nothing with a use while stopped (signed out)', () => {
    IdleTimeout.use();
    expect(localStorage.getItem(IdleTimeout.KEY)).toBeNull();
  });
});
