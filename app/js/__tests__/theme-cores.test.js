/**
 * ThemeCores: the centerpiece each theme shows on the voice screen. Pinned here:
 *   - every theme but NICE, HAL and JARVIS has a core of its own here
 *     (HAL and JARVIS have their own modules; NICE gets the plain core),
 *   - a core is drawn the same way every time,
 *   - both Office themes share one core,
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
const OWN = ['lcars', 'grid', 'matrix', 'cyberpunk', 'rx-78-2', '16bit', 'office', 'office-dark'];
const ROOT = { lcars: 'tc-lcars', grid: 'tc-grid', matrix: 'tc-matrix', cyberpunk: 'tc-cyber', 'rx-78-2': 'tc-rx', '16bit': 'tc-16', office: 'tc-office', 'office-dark': 'tc-office' };

describe('ThemeCores', () => {
  it('has a core for every theme but NICE, HAL and JARVIS', () => {
    OWN.forEach(id => expect(ThemeCores.has(id), id).toBe(true));
    ['nice', 'nice-dark', 'hal-9000', 'jarvis', 'nope', undefined].forEach(id => {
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

  it('gives both Office themes the same core', () => {
    expect(ThemeCores.html('office-dark')).toBe(ThemeCores.html('office'));
  });

  it('styles every class a core uses', () => {
    const css = readFileSync(resolve(APP, 'css/app.css'), 'utf-8');
    const used = new Set();
    OWN.forEach(id => (ThemeCores.html(id).match(/class="[^"]+"/g) || []).forEach(m =>
      m.slice(7, -1).split(/\s+/).forEach(c => used.add(c))));
    const missing = [...used].filter(c => !css.includes('.' + c));
    expect(missing).toEqual([]);
  });

  it('is loaded by the page before the reactor that paints it', () => {
    const page = readFileSync(resolve(APP, 'index.html'), 'utf-8');
    const at = page.indexOf('js/lib/theme-cores.js');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(page.indexOf('js/lib/core-reactor.js'));
  });
});
