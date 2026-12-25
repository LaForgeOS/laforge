/**
 * Utils.settlePage and keepPageSettled. Pinned here: a page that a phone's
 * keyboard left scrolled is put back at the top once nothing is being typed
 * in, and is left alone while a field has focus, when it is a page the
 * reader scrolls, or when it is not scrolled.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks } from './helpers/view-harness.js';

installViewMocks();

let field;
const scrolled = (y, x = 0) => { Object.defineProperty(window, 'scrollY', { value: y, configurable: true }); Object.defineProperty(window, 'scrollX', { value: x, configurable: true }); };

beforeEach(() => {
  window.scrollTo = vi.fn();
  scrolled(0); document.body.style.overflowY = 'hidden'; document.documentElement.style.overflowY = '';
  field = document.createElement('input'); field.type = 'password';
  document.body.appendChild(field);
});
afterEach(() => { field.remove(); document.body.style.overflowY = ''; document.documentElement.style.overflowY = ''; vi.useRealTimers(); });

describe('Utils.settlePage', () => {
  it('puts back a page the keyboard left scrolled', () => {
    scrolled(133);
    expect(Utils.settlePage()).toBe(true);
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it('leaves the page alone while a field is being typed in', () => {
    scrolled(133); field.focus();
    expect(Utils.settlePage()).toBe(false);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it('does not count a checkbox or a button as typing', () => {
    scrolled(133); field.type = 'checkbox'; field.focus();
    expect(Utils.settlePage()).toBe(true);
    const b = document.createElement('button'); document.body.appendChild(b); b.focus();
    expect(Utils.settlePage()).toBe(true);
    b.remove();
  });

  it('leaves a page the reader scrolls where they put it', () => {
    scrolled(133); document.body.style.overflowY = '';
    expect(Utils.settlePage()).toBe(false);
    document.body.style.overflowY = 'hidden'; document.documentElement.style.overflowY = 'auto';
    expect(Utils.settlePage()).toBe(false);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });

  it('counts a root that hides its own overflow', () => {
    scrolled(133); document.body.style.overflowY = ''; document.documentElement.style.overflowY = 'hidden';
    expect(Utils.settlePage()).toBe(true);
  });

  it('does nothing when the page is not scrolled', () => {
    expect(Utils.settlePage()).toBe(false);
    expect(window.scrollTo).not.toHaveBeenCalled();
  });
});

describe('Utils.keepPageSettled', () => {
  it('settles after a field loses focus and after the screen changes, not while moving between fields', () => {
    vi.useFakeTimers();
    Utils.keepPageSettled();
    const other = document.createElement('textarea'); document.body.appendChild(other);
    scrolled(133); field.focus();
    // Focus moves from one field to the next: still typing, so nothing moves.
    other.focus();
    vi.advanceTimersByTime(200);
    expect(window.scrollTo).not.toHaveBeenCalled();
    // The form goes away with the keyboard up, as it does after signing in.
    other.blur();
    vi.advanceTimersByTime(200);
    expect(window.scrollTo).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event('hashchange'));
    vi.advanceTimersByTime(200);
    expect(window.scrollTo).toHaveBeenCalledTimes(2);
    other.remove();
  });

  it('marks a page the keyboard has pushed up, until it is back', () => {
    const seen = Object.assign(new EventTarget(), { scale: 1, offsetTop: 0 });
    vi.stubGlobal('visualViewport', seen);
    Utils.keepPageSettled();
    const lifted = () => document.documentElement.classList.contains('is-lifted');
    seen.offsetTop = 328; seen.dispatchEvent(new Event('scroll'));
    expect(lifted()).toBe(true);
    seen.offsetTop = 0; seen.dispatchEvent(new Event('resize'));
    expect(lifted()).toBe(false);
    // Zoomed in with two fingers is not that.
    seen.scale = 2; seen.offsetTop = 100; seen.dispatchEvent(new Event('scroll'));
    expect(lifted()).toBe(false);
    vi.unstubAllGlobals();
  });
});
