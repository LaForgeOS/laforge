/**
 * Utils.holdFocus: what keeps the keyboard inside an open dialog. Focus
 * moves in, Tab wraps inside, Escape asks the dialog to close, and letting
 * go puts focus back where it was. The shortcut list, the command palette
 * and the sign-in dialog all lean on it.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
globalThis.Terminology = { pick: (a) => a };
loadModule('lib/keyboard.js');

const key = (k, opts = {}) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
  (document.activeElement || document.body).dispatchEvent(e);
  return e;
};

let opener, box, release;
beforeEach(() => {
  document.body.innerHTML = `
    <button id="opener">Open</button>
    <div id="box" role="dialog" aria-modal="true">
      <button id="one">One</button>
      <input id="two" />
      <div style="display:none"><button id="hidden-one">Hidden</button></div>
      <button id="off" disabled>Off</button>
      <a id="three" href="#/x">Three</a>
    </div>`;
  opener = document.getElementById('opener');
  box = document.getElementById('box');
  opener.focus();
  release = null;
});
afterEach(() => { if (release) release(); });

describe('Utils.holdFocus', () => {
  it('moves focus to the first stop, or to the one asked for', () => {
    release = Utils.holdFocus(box);
    expect(document.activeElement.id).toBe('one');
    release();
    opener.focus();
    release = Utils.holdFocus(box, { first: '#two' });
    expect(document.activeElement.id).toBe('two');
  });

  it('wraps Tab and Shift+Tab inside the box, skipping hidden and disabled stops', () => {
    release = Utils.holdFocus(box);
    document.getElementById('three').focus();
    expect(key('Tab').defaultPrevented).toBe(true);
    expect(document.activeElement.id).toBe('one');
    expect(key('Tab', { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement.id).toBe('three');
    // In the middle the browser moves focus itself.
    document.getElementById('two').focus();
    expect(key('Tab').defaultPrevented).toBe(false);
  });

  it('pulls focus back in when Tab is pressed from outside the box', () => {
    release = Utils.holdFocus(box);
    opener.focus();
    key('Tab');
    expect(document.activeElement.id).toBe('one');
  });

  it('leaves the Escape that drops a half-made Japanese word to the word', () => {
    const onEscape = vi.fn();
    release = Utils.holdFocus(box, { onEscape, first: '#two' });
    // Safari has ended the composing by then: only the code says so.
    for (const half of [{ isComposing: true }, { keyCode: 229 }]) expect(key('Escape', half).defaultPrevented).toBe(false);
    expect(onEscape).not.toHaveBeenCalled();
    key('Escape');
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('calls onEscape, and leaves Escape alone when there is none', () => {
    const onEscape = vi.fn();
    release = Utils.holdFocus(box, { onEscape });
    expect(key('Escape').defaultPrevented).toBe(true);
    expect(onEscape).toHaveBeenCalledTimes(1);
    release();
    release = Utils.holdFocus(box);
    expect(key('Escape').defaultPrevented).toBe(false);
  });

  it('leaves the keys to a box opened over this one', () => {
    const onEscape = vi.fn();
    release = Utils.holdFocus(box, { onEscape });
    document.body.insertAdjacentHTML('beforeend', '<div role="alertdialog" aria-modal="true"><button id="yes">Yes</button></div>');
    document.getElementById('yes').focus();
    key('Escape');
    expect(onEscape).not.toHaveBeenCalled();
  });

  it('puts focus back where it was, once', () => {
    release = Utils.holdFocus(box);
    release();
    expect(document.activeElement).toBe(opener);
    document.getElementById('two').focus();
    release();
    expect(document.activeElement.id).toBe('two');
    // And the keys are free again.
    expect(key('Tab').defaultPrevented).toBe(false);
  });

  it('focuses the box itself when it has nothing to tab to', () => {
    box.innerHTML = '<p>Nothing to press</p>';
    release = Utils.holdFocus(box);
    expect(document.activeElement).toBe(box);
    expect(box.getAttribute('tabindex')).toBe('-1');
  });
});

describe('Keyboard shortcut list as a dialog', () => {
  beforeEach(() => {
    document.body.innerHTML = '<button id="opener">Open</button>';
    opener = document.getElementById('opener');
    opener.focus();
    Keyboard.init();
  });

  it('is a named dialog that takes focus, closes on Escape and gives focus back', () => {
    Keyboard.showHelp();
    const el = document.getElementById('shortcut-help');
    const dialog = el.querySelector('[role="dialog"]');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent).toBe('Keyboard shortcuts');
    expect(el.contains(document.activeElement)).toBe(true);
    key('Escape');
    expect(el.classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it('closes from its button and from a click outside the box', () => {
    Keyboard.showHelp();
    const el = document.getElementById('shortcut-help');
    el.querySelector('.kb-close').click();
    expect(el.classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(opener);
    Keyboard.showHelp();
    el.click();
    expect(el.classList.contains('open')).toBe(false);
  });
});

describe('Utils.openWindow, for a window that is part of its page', () => {
  let win, shut;
  const here = location.hash;
  beforeEach(() => {
    document.body.insertAdjacentHTML('beforeend', `
      <div class="modal-overlay" id="win"><div class="modal-box" role="dialog" aria-modal="true">
        <button class="modal-close"><span id="x">x</span></button><input id="field" />
      </div></div>`);
    win = document.getElementById('win');
    shut = vi.fn();
  });
  afterEach(() => { Utils.shutWindow(win); history.replaceState(null, '', here || '#'); });
  const open = () => { opener.focus(); Utils.openWindow(win, { first: '#field', onShut: shut }); };
  const isOpen = () => win.classList.contains('open');

  it('has the keyboard while it is up, and gives it back', () => {
    window.matchMedia = Object.assign(() => ({ matches: true, addEventListener() {}, removeEventListener() {} }), { was: window.matchMedia });
    open();
    expect(isOpen()).toBe(true);
    expect(document.activeElement.id).toBe('field');
    const tab = key('Tab');
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement.className).toBe('modal-close');
    Utils.shutWindow(win);
    window.matchMedia = window.matchMedia.was;
    expect(isOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(shut).toHaveBeenCalledTimes(1);
  });

  it('starts on itself on a touch screen, so no keyboard comes up', () => {
    const was = window.matchMedia;
    window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    open();
    window.matchMedia = was;
    expect(document.activeElement).toBe(win.querySelector('.modal-box'));
  });

  it('shuts on Escape, its Close, a press beside it and another page, once each', () => {
    for (const [n, close] of [
      () => { expect(key('Escape').defaultPrevented).toBe(true); },
      () => win.querySelector('#x').click(),
      () => win.click(),
      () => { location.hash = '#/usage'; window.dispatchEvent(new HashChangeEvent('hashchange')); },
    ].entries()) {
      open();
      win.querySelector('.modal-box').click();   // a press inside changes nothing
      expect(isOpen()).toBe(true);
      close();
      expect(isOpen()).toBe(false);
      expect(shut).toHaveBeenCalledTimes(n + 1);
    }
    // Shut, it takes no key.
    expect(key('Escape').defaultPrevented).toBe(false);
  });

  it('stays while it says it is busy, until its page is left or it is shut from the code', () => {
    let busy = true;
    const start = () => { opener.focus(); Utils.openWindow(win, { first: '#field', onShut: shut, busy: () => busy }); };
    start();
    expect(key('Escape').defaultPrevented).toBe(true);
    win.querySelector('#x').click();
    win.click();
    expect(isOpen()).toBe(true);
    busy = false;
    key('Escape');
    expect(isOpen()).toBe(false);
    busy = true;
    start();
    location.hash = '#/usage'; window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(isOpen()).toBe(false);
    start();
    Utils.shutWindow(win);
    expect(isOpen()).toBe(false);
    expect(shut).toHaveBeenCalledTimes(3);
  });

  it('stays when the address it was opened at is told of late', () => {
    location.hash = '#/settings';
    open();
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(isOpen()).toBe(true);
  });
});
