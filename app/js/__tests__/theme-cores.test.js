/**
 * ThemeCores: the centerpiece each theme shows on the voice screen. Pinned here:
 *   - every theme but HAL and JARVIS has a core of its own here
 *     (those two have their own modules),
 *   - a core is drawn the same way every time,
 *   - the light and dark twins of NICE and of The Office share one core,
 *   - every class a core uses is styled, and the page loads the module,
 *   - a core is decoration: hidden from screen readers, nothing to click.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/theme-cores.js');

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '../..');
const OWN = ['nice', 'nice-dark', 'lcars', 'grid', 'matrix', 'cyberpunk', 'rx-78-2', '16bit', 'office', 'office-dark'];
const ROOT = { nice: 'tc-nice', 'nice-dark': 'tc-nice', lcars: 'tc-lcars', grid: 'tc-grid', matrix: 'tc-matrix', cyberpunk: 'tc-cyber', 'rx-78-2': 'tc-rx', '16bit': 'tc-16', office: 'tc-office', 'office-dark': 'tc-office' };

describe('ThemeCores', () => {
  it('has a core for every theme but HAL and JARVIS', () => {
    OWN.forEach(id => expect(ThemeCores.has(id), id).toBe(true));
    ['hal-9000', 'jarvis', 'nope', undefined].forEach(id => {
      expect(ThemeCores.has(id), String(id)).toBe(false);
      expect(ThemeCores.html(id)).toBe('');
    });
  });

  it('draws each core as one decorative element with its own class', () => {
    OWN.forEach(id => {
      const box = document.createElement('div');
      box.innerHTML = ThemeCores.html(id);
      expect(box.children.length, id).toBe(1);
      const core = box.firstElementChild;
      expect(core.classList.contains('tc'), id).toBe(true);
      expect(core.classList.contains(ROOT[id]), id).toBe(true);
      expect(core.getAttribute('aria-hidden'), id).toBe('true');
      expect(box.querySelector('script, a, button, [onclick], [href^="http"]'), id).toBeNull();
    });
  });

  it('draws a core the same way every time', () => {
    OWN.forEach(id => expect(ThemeCores.html(id), id).toBe(ThemeCores.html(id)));
  });

  it('gives light and dark twins the same core', () => {
    expect(ThemeCores.html('office-dark')).toBe(ThemeCores.html('office'));
    expect(ThemeCores.html('nice-dark')).toBe(ThemeCores.html('nice'));
  });

  it('styles every class a core uses', () => {
    const css = readFileSync(resolve(APP, 'css/app.css'), 'utf-8');
    const used = new Set();
    OWN.forEach(id => (ThemeCores.html(id).match(/class="[^"]+"/g) || []).forEach(m =>
      m.slice(7, -1).split(/\s+/).forEach(c => used.add(c))));
    const missing = [...used].filter(c => !css.includes('.' + c));
    expect(missing).toEqual([]);
  });

  it('holds the whole unit still while it listens, thinks or speaks', () => {
    const css = readFileSync(resolve(APP, 'css/app.css'), 'utf-8');
    const theme = readFileSync(resolve(APP, '../public/css/theme.css'), 'utf-8');
    // No theme lets the whole reactor breathe while it thinks.
    expect(css).toContain('[data-jv-state="streaming"] .jv-pp-reactor:has(> .tc) { animation:none; }');
    ['hal-9000', 'jarvis'].forEach(id =>
      expect(theme).toContain('[data-theme="' + id + '"][data-jv-state="streaming"] .jv-pp-reactor { animation:none; }'));
    // The voice never moves or resizes a unit's outer shape.
    const outer = /\.(?:tc|tc-16-frame|tc-cy-all|jv-pp-reactor|voice-orb)\s*\{[^}]*(?:transform|scale|translate)\s*:[^;}]*var\(--(?:v|jv-vol)/;
    expect(outer.test(css)).toBe(false);
    expect(outer.test(theme)).toBe(false);
    // Nor does thinking, in the plain core a theme the user made gets.
    expect(css).not.toMatch(/@keyframes voice-think \{[^}]*scale/);
    expect(css).toContain(':is([data-jv-state="listening"], [data-jv-state="streaming"], [data-jv-state="speaking"]) .tc-cy-all { animation:none; }');
  });

  it('keeps a reactor at full strength while it talks', () => {
    const theme = readFileSync(resolve(APP, '../public/css/theme.css'), 'utf-8');
    // It used to fall to 70% between words, which grayed JARVIS and HAL.
    expect(theme).toContain('[data-jv-state="speaking"] .jv-pp-reactor { opacity:1; }');
    expect(theme).not.toMatch(/\.jv-pp-reactor\s*\{[^}]*opacity\s*:[^;}]*--jv-vol/);
  });

  it('is loaded by the page before the reactor that paints it', () => {
    const page = readFileSync(resolve(APP, 'index.html'), 'utf-8');
    const at = page.indexOf('js/lib/theme-cores.js');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(page.indexOf('js/lib/core-reactor.js'));
  });
});

describe('NICE\'s core', () => {
  it('is a canvas, painted by the module, which is safe where canvas is missing', () => {
    const box = document.createElement('div');
    box.innerHTML = ThemeCores.html('nice');
    document.body.appendChild(box);
    expect(box.firstElementChild.tagName).toBe('CANVAS');
    expect(typeof ThemeCores.wake).toBe('function');
    // Where there's no 2D context (as in jsdom) the canvas stays blank and nothing throws.
    const had = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = () => null;
    try { expect(() => ThemeCores.wake()).not.toThrow(); } finally { HTMLCanvasElement.prototype.getContext = had; }
    box.remove();
  });
});

describe('JARVIS\'s arc reactor', () => {
  loadModule('lib/jarvis-hud.js');
  const theme = readFileSync(resolve(APP, '../public/css/theme.css'), 'utf-8');

  it('styles every part it draws', () => {
    const html = JarvisHUD.arcReactor() + JarvisHUD.hud();
    const used = new Set((html.match(/class="[^"]+"/g) || []).flatMap(m => m.slice(7, -1).split(/\s+/)));
    expect([...used].filter(c => !theme.includes('.' + c))).toEqual([]);
  });

  it('turns the clamps with the coils they hold, and stills both on request', () => {
    const box = document.createElement('div');
    box.innerHTML = JarvisHUD.arcReactor();
    expect(box.querySelectorAll('.jv-arc-clamp').length).toBe(box.querySelectorAll('.jv-arc-seg').length);
    const turn = (cls) => theme.match(new RegExp('\\.' + cls + ' \\{[^}]*animation:(jv-arc-ring-rotate [^;]+);'))[1];
    expect(turn('jv-arc-clamps')).toBe(turn('jv-arc-ring'));
    expect(theme).toContain(':is(.jv-arc-ring, .jv-arc-clamps) { animation:none; }');
  });

  it('animates its coils by opacity alone, which costs a slow computer nothing', () => {
    const frames = theme.match(/@keyframes jv-coil-life \{([\s\S]*?)\n\}/)[1];
    expect(frames).toContain('opacity');
    expect(frames).not.toMatch(/filter|shadow|transform/);
  });
});
