/**
 * The number on a theme's card (`no` in Theme.THEMES) is the theme's own for
 * good, whatever is added or taken out around it. Add a new theme's line
 * below with the next number; never change a line that is here.
 */

import { describe, it, expect } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
loadModule('lib/font.js');
loadModule('nice.js');

const GIVEN = {
  'nice': 1, 'nice-dark': 2, 'office': 3, 'office-dark': 4, 'hal-9000': 5, 'grid': 6,
  'matrix': 7, 'lcars': 8, 'jarvis': 9, 'cyberpunk': 10, 'rx-78-2': 11, '16bit': 12,
};

describe('theme numbers', () => {
  it('every theme has the number it was given', () => {
    for (const t of Theme.THEMES) expect([t.id, t.no]).toEqual([t.id, GIVEN[t.id]]);
  });

  it('no number is given twice', () => {
    const all = Object.values(GIVEN);
    expect(new Set(all).size).toBe(all.length);
  });
});
