/**
 * BrowserPanel's Select button names its shortcut in the keys this
 * keyboard has: the Mac's signs on a Mac, iPhone or iPad, Ctrl+Shift+S
 * elsewhere (a Windows keyboard has no ⌘ or ⇧ on it), as the Keyboard
 * Shortcuts list does.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/browser-panel.js');

describe('the Select button\'s tooltip', () => {
  const had = Object.getOwnPropertyDescriptor(navigator, 'platform');
  let platform = 'MacIntel';
  let raf;
  beforeEach(() => {
    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => platform });
    raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = () => 0;
    BrowserPanel._reset();
    window.NiceDesktop = { browser: { state: async () => null, place: async () => true, onState: () => () => {}, pick: async () => null } };
    document.body.innerHTML = '<div id="panel"></div>';
  });
  afterEach(() => {
    BrowserPanel._reset();
    delete window.NiceDesktop;
    globalThis.requestAnimationFrame = raf;
    if (had) Object.defineProperty(navigator, 'platform', had); else delete navigator.platform;
  });
  const tip = (p) => {
    platform = p;
    const body = document.getElementById('panel');
    const pane = BrowserPanel.mount(body, { prefix: 'bp', emptyText: 'Nothing is open.', isShown: () => true, onPick: () => {}, focus: false });
    const title = body.querySelector('[data-pick]').getAttribute('title');
    pane.unmount();
    return title;
  };

  it('names Ctrl+Shift+S on Windows and Linux', () => {
    for (const p of ['Win32', 'Linux x86_64']) {
      expect(tip(p)).toBe('Select an element or annotate (Ctrl+Shift+S): sends a screenshot plus the element\'s HTML, styles and selector');
      expect(tip(p)).not.toMatch(/[⌘⇧]/);
    }
  });

  it('keeps the Mac\'s signs on a Mac, iPhone and iPad', () => {
    for (const p of ['MacIntel', 'iPhone', 'iPad']) {
      expect(tip(p)).toBe('Select an element or annotate (⇧⌘S): sends a screenshot plus the element\'s HTML, styles and selector');
    }
  });
});
