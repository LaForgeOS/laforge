/**
 * Utils.enterSends: which press of Enter sends what was typed. An on-screen
 * keyboard draws the key as a new line, and has no Shift+Enter to make one.
 * Its key reads like a real one's, so the page's height tells them apart.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

const press = (over = {}) => ({ key: 'Enter', code: 'Enter', shiftKey: false, isComposing: false, ...over });
const real = { media: window.matchMedia, view: window.visualViewport, width: window.innerWidth };
const touch = (on) => { window.matchMedia = globalThis.matchMedia = (q) => ({ matches: on && q === '(pointer: coarse)' }); };

describe('Utils.enterSends', () => {
  let view, width = 300;
  const size = (w, h, scale = 1) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
    view.height = h; view.scale = scale;
    view.dispatchEvent(new Event('resize'));
  };
  beforeEach(() => {
    document.body.innerHTML = '<textarea></textarea>';
    view = Object.assign(new EventTarget(), { height: 900, scale: 1, offsetTop: 0 });
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: view });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: ++width });   // a width no test has met
    Utils.keepPageSettled();
  });
  afterEach(() => {
    document.body.innerHTML = '';
    window.matchMedia = globalThis.matchMedia = real.media;
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: real.view });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: real.width });
  });

  it('sends at a computer, whatever its window does, and not with Shift or while composing', () => {
    touch(false);
    expect(Utils.enterSends(press())).toBe(true);
    size(width, 400);
    expect(Utils.enterSends(press())).toBe(true);
    expect(Utils.enterSends(press({ shiftKey: true }))).toBe(false);
    expect(Utils.enterSends(press({ isComposing: true }))).toBe(false);
    // Safari has ended the composing by then: only the code says the key was
    // for the word.
    expect(Utils.enterSends(press({ keyCode: 229 }))).toBe(false);
    expect(Utils.enterSends(press({ key: 'a' }))).toBe(false);
  });

  it('makes a new line while the on-screen keyboard is up', () => {
    touch(true);
    document.querySelector('textarea').focus();
    size(width, 560);
    expect(Utils.enterSends(press())).toBe(false);
    expect(Utils.enterSends(press({ ctrlKey: true }))).toBe(true);
  });

  it('sends from a real keyboard beside a touch screen, zoomed in or not', () => {
    touch(true);
    document.querySelector('textarea').focus();
    expect(Utils.enterSends(press())).toBe(true);
    size(width, 840);   // the bar a tablet shows over its foot
    expect(Utils.enterSends(press())).toBe(true);
    size(width, 450, 2);
    expect(Utils.enterSends(press())).toBe(true);
    expect(Utils.enterSends(press({ shiftKey: true }))).toBe(false);
  });

  it('makes a new line when the phone was turned while typing, until it is seen without its keyboard', () => {
    touch(true);
    const box = document.querySelector('textarea');
    box.focus();
    size(width + 500, 150);
    expect(Utils.enterSends(press())).toBe(false);
    box.blur();
    size(width + 500, 400);
    box.focus();
    size(width + 500, 150);
    expect(Utils.enterSends(press())).toBe(false);
    size(width + 500, 400);
    expect(Utils.enterSends(press())).toBe(true);
  });
});
