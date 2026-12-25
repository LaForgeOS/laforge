/**
 * Theme and Font together (nice.js). A font picked on Themes is the user's
 * until they pick another: changing theme, or Match system flipping light
 * and dark, must not put the theme's own font back while Themes still shows
 * the picked one pressed and its type scale ([data-font]) stays on.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
loadModule('lib/font.js');
loadModule('nice.js');

const root = document.documentElement;
const font = (k) => root.style.getPropertyValue(k);

describe('a picked font and a change of theme', () => {
  beforeEach(() => {
    root.removeAttribute('data-font');
    root.removeAttribute('data-theme');
    root.removeAttribute('style');
  });

  it('keeps the picked font when another theme is used', () => {
    Theme.set('nice');
    Font.set('pixel');
    expect(font('--font-b')).toContain('Press Start 2P');
    // Matrix sets fonts of its own.
    Theme.set('matrix');
    expect(root.getAttribute('data-theme')).toBe('matrix');
    expect(root.getAttribute('data-font')).toBe('pixel');
    expect(Font.current()).toBe("'Press Start 2P', monospace");
    ['--font-h', '--font-d', '--font-b'].forEach(k => expect(font(k), k).toContain('Press Start 2P'));
    // A theme that is not built in takes the other path through Theme.set.
    Theme.set('office-dark');
    ['--font-h', '--font-d', '--font-b'].forEach(k => expect(font(k), k).toContain('Press Start 2P'));
  });

  it('uses the theme\'s own font while the choice is the theme\'s', () => {
    Font.set('auto');
    Theme.set('matrix');
    const own = Theme.THEMES.find(t => t.id === 'matrix').data.fonts['--font-b'];
    expect(font('--font-b')).toBe(own);
    expect(root.hasAttribute('data-font')).toBe(false);
    Theme.set('office');
    expect(font('--font-b')).toContain('Inter');
  });

  it('has a font and a theme on, though the device has no room to keep them', () => {
    Font.set('auto');
    Theme.set('nice');
    localStorage.removeItem('ns-font');
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    try {
      Font.set('serif');
      expect(Font.current()).toBe("'Playfair Display', serif");
      Theme.set('matrix');
      expect(font('--font-b')).toContain('Playfair Display');
      expect(Theme.current()).toBe('matrix');
    } finally { localStorage.setItem = real; }
    // As the next start has it: the one that was kept.
    Font.init();
    expect(Font.current()).toBe('auto');
  });
});
