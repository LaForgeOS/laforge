/**
 * nice.js _followWinZoom(): the Mac desktop app's window buttons keep their
 * size when the page is zoomed (View > Zoom In / Out / Actual Size), so the
 * room app.css leaves for them is 80px divided by --win-zoom. The page sets
 * --win-zoom on <html> to its zoom factor and keeps it current.
 *
 * The function is private to nice.js, so it is run here as written: its
 * text is cut from the file and given a window and a document of its own.
 * Read from the code, not seen in the Mac app.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
const css = readFileSync(resolve(__dirname, '..', '..', 'css', 'app.css'), 'utf-8');
const m = src.match(/\n  function _followWinZoom\(\) \{\n[\s\S]*?\n  \}\n/);

// A window whose desktop app reports the page's zoom factor.
function start(zoom, { bridge = true } = {}) {
  const root = document.createElement('html');
  const listeners = {};
  let now = zoom;
  const win = {
    // What the old reading went by: kept here to show it is not used.
    outerWidth: 1200, innerWidth: 1200,
    NiceDesktop: bridge ? { zoom: () => { if (now === 'throw') throw new Error('gone'); return now; } } : {},
    addEventListener: (type, fn) => { (listeners[type] || (listeners[type] = [])).push(fn); },
  };
  new Function('window', 'document', `${m[0]} _followWinZoom();`)(win, { documentElement: root });
  return {
    zoom: () => root.style.getPropertyValue('--win-zoom'),
    resize(z, outer, inner) {
      if (z !== undefined) now = z;
      if (outer !== undefined) { win.outerWidth = outer; win.innerWidth = inner; }
      (listeners.resize || []).forEach(fn => fn());
    },
  };
}

describe('the Mac window buttons and the page zoom', () => {
  it('finds the function in nice.js', () => {
    expect(m).toBeTruthy();
  });

  it('reads 1 from a window that is not zoomed', () => {
    expect(start(1).zoom()).toBe('1');
  });

  it('reads the zoom the window starts with', () => {
    expect(start(0.7631).zoom()).toBe('0.76');
  });

  it('follows Zoom In, Zoom Out and Actual Size', () => {
    const w = start(1);
    w.resize(1.2);
    expect(w.zoom()).toBe('1.2');
    w.resize(0.8333);
    expect(w.zoom()).toBe('0.83');
    w.resize(1);
    expect(w.zoom()).toBe('1');
  });

  it('stays right while the window is maximized, restored or leaves full screen', () => {
    // The page's width is new while the window's is still the old one, so
    // one over the other read 1.44 at zoom 1 and left the sidebar's button
    // under the window's.
    const w = start(1);
    w.resize(undefined, 1200, 1728);
    expect(w.zoom()).toBe('1');
    w.resize(undefined, 1728, 1200);
    expect(w.zoom()).toBe('1');
    w.resize(1.2, 1728, 1000);
    expect(w.zoom()).toBe('1.2');
    w.resize(undefined, 1200, 1440);
    expect(w.zoom()).toBe('1.2');
  });

  it('keeps the last reading when there is none to take', () => {
    const w = start(1.2);
    for (const bad of [0, NaN, undefined, null, 'x', 9, 0.1, 'throw']) {
      w.resize(bad);
      expect(w.zoom()).toBe('1.2');
    }
  });

  it('sets nothing when the first reading is no zoom at all, or the app cannot say', () => {
    expect(start(0).zoom()).toBe('');
    expect(start(7).zoom()).toBe('');
    expect(start(1.2, { bridge: false }).zoom()).toBe('');
  });

  it('runs in the Mac desktop app only', () => {
    const init = src.slice(src.indexOf('\n  function init() {'));
    const mac = init.match(/if \(window\.NiceDesktop && window\.NiceDesktop\.isDesktop && window\.NiceDesktop\.platform === 'darwin'\) \{\n([\s\S]*?)\n    \}/);
    expect(mac[1]).toContain("classList.add('desktop-mac')");
    expect(mac[1]).toContain('_followWinZoom();');
    // Defined once and called once: nothing reads the zoom in a web browser.
    expect(src.match(/_followWinZoom\(/g)).toHaveLength(2);
  });

  it('sets the property the stylesheet divides by', () => {
    expect(css).toContain('--win-btns:calc(80px / var(--win-zoom, 1))');
    expect(m[0]).toContain("'--win-zoom'");
  });
});
