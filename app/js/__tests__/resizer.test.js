/**
 * Resizer: the dividers that resize the sidebar and the right-hand panels.
 * jsdom has no layout, so each test gives the panel and its container the
 * widths a browser would measure.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

localStorage.setItem(Utils.KEYS.codePanelWidth, '512');
loadModule('lib/resizer.js');

const root = () => document.documentElement.style;

function sized(el, width) {
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: width, bottom: 400, width, height: 400 });
}

// A chat with its Browser panel: the panel follows --nc-side-w, as the CSS does.
function chatPanel({ split = 1200, panel = 500 } = {}) {
  document.body.innerHTML = `<div class="nc-split"><div class="nc"></div><aside class="nc-side">${Resizer.handle('chat-side', 'Resize the browser panel')}</aside></div>`;
  const box = document.querySelector('.nc-split');
  const side = document.querySelector('.nc-side');
  Object.defineProperty(box, 'clientWidth', { value: split });
  side.getBoundingClientRect = () => {
    const w = parseFloat(root().getPropertyValue('--nc-side-w')) || panel;
    return { left: split - w, top: 0, right: split, bottom: 400, width: w, height: 400 };
  };
  return { h: side.querySelector('.pane-resizer'), side };
}

function pointer(el, type, x, id = 1, buttons = type === 'pointerup' ? 0 : 1) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0, buttons });
  Object.defineProperty(e, 'pointerId', { value: id });
  el.dispatchEvent(e);
}
const key = (el, k, shiftKey = false) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));

beforeEach(() => {
  ['--sidebar-w', '--nc-side-w', '--code-panel-w', '--nc-panes-w'].forEach(p => root().removeProperty(p));
  localStorage.clear();
});

describe('Resizer', () => {
  it('draws a focusable vertical separator', () => {
    const { h } = chatPanel();
    expect(h.getAttribute('role')).toBe('separator');
    expect(h.getAttribute('aria-orientation')).toBe('vertical');
    expect(h.tabIndex).toBe(0);
    expect(h.getAttribute('aria-label')).toBe('Resize the browser panel');
  });

  it('widens a right-hand panel as its edge is dragged left, and saves the width', () => {
    const { h } = chatPanel();
    pointer(h, 'pointerdown', 700);
    pointer(h, 'pointermove', 600);
    expect(document.documentElement.classList.contains('is-resizing')).toBe(true);
    expect(root().getPropertyValue('--nc-side-w')).toBe('600px');
    expect(h.getAttribute('aria-valuenow')).toBe('600');
    pointer(h, 'pointerup', 600);
    expect(document.documentElement.classList.contains('is-resizing')).toBe(false);
    expect(localStorage.getItem(Utils.KEYS.chatSideWidth)).toBe('600');
  });

  it('keeps 360px beside the panel and never goes under its minimum', () => {
    const { h } = chatPanel({ split: 1200 });
    pointer(h, 'pointerdown', 700); pointer(h, 'pointermove', -5000); pointer(h, 'pointerup', -5000);
    expect(root().getPropertyValue('--nc-side-w')).toBe('840px');
    pointer(h, 'pointerdown', 360); pointer(h, 'pointermove', 5000); pointer(h, 'pointerup', 5000);
    expect(root().getPropertyValue('--nc-side-w')).toBe('320px');
  });

  it('takes a press that barely moves for a click, not a drag', () => {
    const { h } = chatPanel();
    pointer(h, 'pointerdown', 700); pointer(h, 'pointermove', 698); pointer(h, 'pointerup', 698);
    expect(root().getPropertyValue('--nc-side-w')).toBe('');
    expect(localStorage.getItem(Utils.KEYS.chatSideWidth)).toBeNull();
  });

  it('ends a drag the page lost: the window blurred, or the button came up elsewhere', () => {
    const { h } = chatPanel();
    pointer(h, 'pointerdown', 700); pointer(h, 'pointermove', 650);
    window.dispatchEvent(new Event('blur'));
    expect(document.documentElement.classList.contains('is-resizing')).toBe(false);
    pointer(h, 'pointermove', 400);
    expect(root().getPropertyValue('--nc-side-w')).toBe('550px');

    pointer(h, 'pointerdown', 700); pointer(h, 'pointermove', 650);
    pointer(h, 'pointermove', 400, 1, 0);
    expect(document.documentElement.classList.contains('is-resizing')).toBe(false);
    expect(root().getPropertyValue('--nc-side-w')).toBe('600px');
  });

  it('says the width a key asked for, not the one still easing there', () => {
    const { h, side } = chatPanel();
    side.getBoundingClientRect = () => ({ left: 0, top: 0, right: 500, bottom: 400, width: 500, height: 400 });
    key(h, 'ArrowLeft');
    expect(h.getAttribute('aria-valuenow')).toBe('516');
  });

  it('ignores another pointer while one drags', () => {
    const { h } = chatPanel();
    pointer(h, 'pointerdown', 700, 1);
    pointer(h, 'pointermove', 100, 2);
    expect(root().getPropertyValue('--nc-side-w')).toBe('');
    pointer(h, 'pointerup', 700, 1);
  });

  it('moves the divider the way an arrow points, further with Shift, and to the ends with Home and End', () => {
    const { h } = chatPanel();
    key(h, 'ArrowLeft');
    expect(root().getPropertyValue('--nc-side-w')).toBe('516px');
    key(h, 'ArrowLeft');
    expect(root().getPropertyValue('--nc-side-w')).toBe('532px');
    key(h, 'ArrowRight', true);
    expect(root().getPropertyValue('--nc-side-w')).toBe('468px');
    key(h, 'Home');
    expect(root().getPropertyValue('--nc-side-w')).toBe('320px');
    key(h, 'End');
    expect(root().getPropertyValue('--nc-side-w')).toBe('840px');
    expect(localStorage.getItem(Utils.KEYS.chatSideWidth)).toBe('840');
  });

  it('puts the default back on a double-click', () => {
    const { h } = chatPanel();
    key(h, 'End');
    h.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(root().getPropertyValue('--nc-side-w')).toBe('');
    expect(localStorage.getItem(Utils.KEYS.chatSideWidth)).toBeNull();
  });

  it('sizes the chats beside NICE\'s conversation, from a divider beside their column, not in it', () => {
    document.body.innerHTML = `<div class="nc"><div class="nc-stage has-panes">${Resizer.handle('nice-panes', 'Resize the chats')}<div class="nc-panes"></div></div></div>`;
    Object.defineProperty(document.querySelector('.nc'), 'clientWidth', { value: 1100 });
    sized(document.querySelector('.nc-panes'), 440);
    const h = document.querySelector('.pane-resizer');
    pointer(h, 'pointerdown', 660); pointer(h, 'pointermove', 560); pointer(h, 'pointerup', 560);
    expect(root().getPropertyValue('--nc-panes-w')).toBe('540px');
    expect(localStorage.getItem(Utils.KEYS.nicePanesWidth)).toBe('540');
    // The conversation keeps 360px, the chats 300px.
    key(h, 'End');
    expect(root().getPropertyValue('--nc-panes-w')).toBe('740px');
    key(h, 'Home');
    expect(root().getPropertyValue('--nc-panes-w')).toBe('300px');
  });

  it('widens the sidebar as its edge is dragged right, leaving the page 480px', () => {
    document.body.innerHTML = `<aside class="app-sidebar" id="app-sidebar"><div class="side-header"><div></div></div></aside>${Resizer.handle('sidebar', 'Resize the sidebar')}`;
    const sb = document.getElementById('app-sidebar');
    sized(sb, 280);
    window.innerWidth = 1000;
    const h = document.querySelector('.pane-resizer');
    pointer(h, 'pointerdown', 280); pointer(h, 'pointermove', 330); pointer(h, 'pointerup', 330);
    expect(root().getPropertyValue('--sidebar-w')).toBe('330px');
    pointer(h, 'pointerdown', 280); pointer(h, 'pointermove', 2000); pointer(h, 'pointerup', 2000);
    expect(root().getPropertyValue('--sidebar-w')).toBe('480px');
    window.innerWidth = 800;
    pointer(h, 'pointerdown', 280); pointer(h, 'pointermove', 2000); pointer(h, 'pointerup', 2000);
    expect(root().getPropertyValue('--sidebar-w')).toBe('320px');
  });
});

describe('Resizer at load', () => {
  it('put a saved width back before anything was drawn', async () => {
    // Loaded with Code's panel saved at 512px (top of the file).
    expect(typeof Resizer.handle).toBe('function');
    const fresh = await import('./helpers/view-harness.js');
    localStorage.setItem(Utils.KEYS.codePanelWidth, '512');
    fresh.loadModule('lib/resizer.js');
    expect(root().getPropertyValue('--code-panel-w')).toBe('512px');
  });
});
