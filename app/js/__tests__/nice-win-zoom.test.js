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

// A window `outer` points wide whose page is `inner` px wide.
function start(outer, inner) {
  const root = document.createElement('html');
  const listeners = {};
  const win = {
    outerWidth: outer, innerWidth: inner,
    addEventListener: (type, fn) => { (listeners[type] || (listeners[type] = [])).push(fn); },
  };
  new Function('window', 'document', `${m[0]} _followWinZoom();`)(win, { documentElement: root });
  return {
    zoom: () => root.style.getPropertyValue('--win-zoom'),
    resize(o, i) { win.outerWidth = o; win.innerWidth = i; (listeners.resize || []).forEach(fn => fn()); },
  };
}

describe('the Mac window buttons and the page zoom', () => {
  it('finds the function in nice.js', () => {
    expect(m).toBeTruthy();
  });

  it('reads 1 from a window that is not zoomed', () => {
    expect(start(1200, 1200).zoom()).toBe('1');
  });

  it('reads the zoom the window starts with', () => {
    // Zoom Out three times: 76%, so the page is wider than the window.
    expect(start(1000, 1316).zoom()).toBe('0.76');
  });

  it('follows Zoom In, Zoom Out and Actual Size', () => {
    const w = start(1000, 1000);
    w.resize(1000, 833);
    expect(w.zoom()).toBe('1.2');
    w.resize(1000, 1200);
    expect(w.zoom()).toBe('0.83');
    w.resize(1000, 1000);
    expect(w.zoom()).toBe('1');
  });

  it('stays the same while a zoomed window is dragged wider', () => {
    const w = start(1000, 833);
    for (let outer = 1001; outer < 1100; outer++) {
      w.resize(outer, Math.floor(outer / 1.2));
      expect(w.zoom()).toBe('1.2');
    }
  });

  it('keeps the last reading when the window has no width to read', () => {
    const w = start(1000, 833);
    w.resize(1000, 0);
    expect(w.zoom()).toBe('1.2');
    w.resize(0, 0);
    expect(w.zoom()).toBe('1.2');
    w.resize(undefined, undefined);
    expect(w.zoom()).toBe('1.2');
  });

  it('sets nothing when the first reading is no zoom at all', () => {
    expect(start(1000, 0).zoom()).toBe('');
    // Zoom runs from 25% to 500%.
    expect(start(1000, 100).zoom()).toBe('');
    expect(start(100, 1000).zoom()).toBe('');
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
