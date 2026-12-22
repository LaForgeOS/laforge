/**
 * LazyViews: the router's stand-in for a screen laforgeos.com loads when
 * first opened. It hands over at once where the screen's script has run
 * (the repository's page, the desktop and phone apps); otherwise it runs
 * the script the page lists as a prefetch, then draws the screen, unless
 * the page has moved on meanwhile.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const SRC = readFileSync(resolve(__dirname, '../lib/lazy-views.js'), 'utf-8').replace(/^const LazyViews\s*=/m, 'globalThis.LazyViews =');
// A fresh copy each test: the loader remembers what it has loaded.
const fresh = () => { eval(SRC); return globalThis.LazyViews; };

let L, real, drawn, scripts;
function listed(name) {
  const link = document.createElement('link');
  link.rel = 'prefetch'; link.dataset.view = name; link.href = `/app/js/lazy/${name}.js?v=7`;
  document.head.appendChild(link);
}
// The script runs (or fails) when the test says so.
const finish = (ok = true) => { const s = scripts.shift(); if (ok) globalThis.DemoView = real; s.dispatchEvent(new Event(ok ? 'load' : 'error')); };
const tick = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => {
  L = fresh();
  real = { title: 'Demo', render: vi.fn(), destroy: vi.fn() };
  drawn = null;
  globalThis.Router = { drawn: () => drawn };
  scripts = [];
  vi.spyOn(document.head, 'appendChild').mockImplementation(function (n) {
    if (n.tagName === 'SCRIPT') { scripts.push(n); return n; }
    return HTMLElement.prototype.appendChild.call(this, n);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.head.querySelectorAll('link').forEach(l => l.remove());
  delete globalThis.DemoView; delete globalThis.Router;
});
const get = () => (typeof globalThis.DemoView !== 'undefined' ? globalThis.DemoView : null);

describe('LazyViews.view', () => {
  it('carries the title, and hands over at once when the screen is there', () => {
    globalThis.DemoView = real;
    const v = L.view('DemoView', 'Demo', get);
    expect(v.title).toBe('Demo');
    const el = document.createElement('div');
    v.render(el, { id: 1 });
    expect(real.render).toHaveBeenCalledWith(el, { id: 1 });
    expect(scripts).toEqual([]);
    v.destroy();
    expect(real.destroy).toHaveBeenCalledTimes(1);
  });

  it('runs the script the page lists, then draws the screen', async () => {
    listed('DemoView');
    const v = L.view('DemoView', 'Demo', get);
    drawn = v;
    const el = document.createElement('div');
    const out = v.render(el, {});
    expect(scripts).toHaveLength(1);
    expect(scripts[0].src).toContain('/app/js/lazy/DemoView.js?v=7');
    expect(real.render).not.toHaveBeenCalled();
    finish();
    await out;
    expect(real.render).toHaveBeenCalledWith(el, {});
    // Opened again: no second script.
    v.render(el, {});
    expect(scripts).toHaveLength(0);
    expect(real.render).toHaveBeenCalledTimes(2);
  });

  it('draws nothing if the page moved on while the script was on its way', async () => {
    listed('DemoView');
    const v = L.view('DemoView', 'Demo', get);
    drawn = v;
    const out = v.render(document.createElement('div'), {});
    drawn = { title: 'Elsewhere' };
    v.destroy();
    finish();
    await out;
    expect(real.render).not.toHaveBeenCalled();
    expect(real.destroy).not.toHaveBeenCalled();
  });

  it('draws once, for the latest opening, when opened twice before it loads', async () => {
    listed('DemoView');
    const v = L.view('DemoView', 'Demo', get);
    drawn = v;
    const a = v.render(document.createElement('div'), {});
    const el = document.createElement('div');
    const b = v.render(el, { again: true });
    expect(scripts).toHaveLength(1);
    finish();
    await Promise.all([a, b]);
    expect(real.render).toHaveBeenCalledTimes(1);
    expect(real.render).toHaveBeenCalledWith(el, { again: true });
  });

  it('fails so the router shows its error page, and tries again next time', async () => {
    listed('DemoView');
    const v = L.view('DemoView', 'Demo', get);
    drawn = v;
    const out = v.render(document.createElement('div'), {});
    finish(false);
    await expect(out).rejects.toThrow('could not be loaded');
    const again = v.render(document.createElement('div'), {});
    await tick();
    expect(scripts).toHaveLength(1);
    finish();
    await again;
    expect(real.render).toHaveBeenCalledTimes(1);
  });

  it('fails when the page lists no script for it, or the script made no screen', async () => {
    const v = L.view('DemoView', 'Demo', get);
    drawn = v;
    await expect(v.render(document.createElement('div'), {})).rejects.toThrow('No script for DemoView');
    listed('DemoView');
    const out = v.render(document.createElement('div'), {});
    scripts.shift().dispatchEvent(new Event('load'));
    await expect(out).rejects.toThrow('DemoView did not load');
  });
});
