/**
 * What moves behind Matrix, RX-78-2 and 16-BIT is drawn on a canvas, frame
 * by frame (nice.js). A system that asks for less motion gets a picture that
 * stands still, as everything animated by the styles does.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
const calm = { matches: false, heard: [], addEventListener(_t, fn) { this.heard.push(fn); }, removeEventListener() {} };
window.matchMedia = (q) => (q.includes('prefers-reduced-motion: reduce') ? calm : { matches: false, addEventListener() {}, removeEventListener() {} });
// Every canvas of the page draws here: how many marks were made is what is looked at.
let marks = 0;
const pen = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => { if (k === 'fillRect' || k === 'fillText') marks++; }), set: (t, k, v) => { t[k] = v; return true; } });
HTMLCanvasElement.prototype.getContext = () => pen;
let frames = [], now = 1000;
vi.stubGlobal('requestAnimationFrame', (fn) => frames.push(fn));
vi.stubGlobal('cancelAnimationFrame', (id) => { if (id) frames[id - 1] = null; });
/** Lets `n` frames of a tenth of a second pass; returns how many marks they made. */
function pass(n) {
  const was = marks;
  for (let i = 0; i < n; i++) { const due = frames.map((fn, k) => [fn, k]); now += 100; due.forEach(([fn, k]) => { if (fn) { frames[k] = null; fn(now); } }); }
  return marks - was;
}
const ask = (less) => { calm.matches = less; calm.heard.forEach(fn => fn({ matches: less })); };

document.body.innerHTML = ['matrix', 'gundam', 'snes'].map(n => `<canvas id="${n}-canvas"></canvas>`).join('');
loadModule('nice.js');
frames = [];

afterEach(() => { Theme.set('nice-dark'); frames = []; calm.matches = false; });

describe.each(['matrix', 'rx-78-2', '16bit'])('what moves behind %s', (theme) => {
  it('stands still, and is drawn all the same, when the system asks for less motion', () => {
    calm.matches = true;
    marks = 0;
    Theme.set(theme);
    expect(marks).toBeGreaterThan(0);
    expect(pass(5)).toBe(0);
    // A window of another size has it drawn again.
    marks = 0;
    window.dispatchEvent(new Event('resize'));
    expect(marks).toBeGreaterThan(0);
    expect(pass(5)).toBe(0);
  });

  it('moves otherwise, and follows the setting while it is on', () => {
    Theme.set(theme);
    expect(pass(5)).toBeGreaterThan(0);
    ask(true);
    expect(pass(5)).toBe(0);
    ask(false);
    expect(pass(5)).toBeGreaterThan(0);
    // Another theme's own: nothing is drawn behind it, whatever is asked.
    Theme.set('nice-dark');
    ask(true);
    ask(false);
    expect(pass(5)).toBe(0);
  });
});
