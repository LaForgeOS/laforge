/**
 * CSelect (lib/cselect.js): the styleable dropdown. Pinned here: the menu
 * opens below its trigger, and above it when there is no room below (a
 * prompt bar at the foot of the screen), on a screen too short for it
 * either way it takes the side with more room and scrolls there, and a
 * press outside it shuts it.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.CSS) globalThis.CSS = { escape: v => String(v) };
loadModule('lib/cselect.js');

function mountAt(top, tall = 120) {
  document.body.innerHTML = CSelect.html('cs', 'Model', [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], 'a');
  const root = document.getElementById('cs');
  const trigger = root.querySelector('.bp-cselect-trigger');
  const menu = root.querySelector('.bp-cselect-menu');
  trigger.getBoundingClientRect = () => ({ top, bottom: top + 30, left: 100, right: 200, width: 100, height: 30 });
  Object.defineProperty(menu, 'offsetHeight', { configurable: true, get: () => (menu.hidden ? 0 : Math.min(tall, parseFloat(menu.style.maxHeight) || Infinity)) });
  Object.defineProperty(menu, 'offsetWidth', { configurable: true, get: () => 160 });
  CSelect.mount('cs', () => {});
  trigger.click();
  return menu;
}

const screenHigh = (value) => Object.defineProperty(window, 'innerHeight', { configurable: true, value });

beforeEach(() => {
  screenHigh(800);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
});

describe('CSelect', () => {
  it('names its button by what it picks and the option shown, and follows a change', () => {
    document.body.innerHTML = CSelect.html('cs', 'Model', [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], 'a');
    const trigger = document.querySelector('#cs .bp-cselect-trigger');
    const name = () => trigger.getAttribute('aria-labelledby').split(' ').map(id => document.getElementById(id).textContent).join(' ');
    expect(trigger.hasAttribute('aria-label')).toBe(false);
    expect(name()).toBe('Model A');
    CSelect.set('cs', 'b');
    expect(name()).toBe('Model B');
  });

  it('takes Escape while it is open, so nothing behind it does too', () => {
    const menu = mountAt(100);
    const press = () => { const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); document.querySelector('#cs .bp-cselect-menu').dispatchEvent(e); return e.defaultPrevented; };
    expect(press()).toBe(true);
    expect(menu.hidden).toBe(true);
  });

  it('is shut by Tab, which goes on from its button, and Home and End go to its ends', () => {
    const press = (key, shiftKey = false) => { const e = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }); document.activeElement.dispatchEvent(e); return e.defaultPrevented; };
    const menu = mountAt(100);
    const trigger = document.querySelector('#cs .bp-cselect-trigger');
    expect(press('End')).toBe(true);
    expect(document.activeElement.dataset.value).toBe('b');
    expect(press('Home')).toBe(true);
    expect(document.activeElement.dataset.value).toBe('a');
    expect(press('Tab')).toBe(false);
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    // The buttons above the options are a stop of their own on the way back.
    document.body.innerHTML = CSelect.html('ch', 'Model', [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }], 'c',
      { head: { label: 'Show', value: 'all', items: [{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }] } });
    CSelect.mount('ch', () => {});
    const top = document.querySelector('#ch .bp-cselect-menu');
    document.querySelector('#ch .bp-cselect-trigger').click();
    expect(press('Tab', true)).toBe(true);
    expect(document.activeElement.dataset.head).toBe('open');
    expect(press('Tab')).toBe(false);
    expect(top.hidden).toBe(false);
    document.querySelector('#ch [data-head="all"]').focus();
    expect(press('Tab', true)).toBe(false);
    expect(top.hidden).toBe(true);
    expect(document.activeElement).toBe(document.querySelector('#ch .bp-cselect-trigger'));
  });

  // iOS sends no click for a tap on blank page: the press shuts it.
  it('shuts at a press outside it, and stays open at one inside', () => {
    const menu = mountAt(100);
    expect(menu.hidden).toBe(false);
    menu.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(false);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(true);
  });

  it('opens below a trigger with room under it', () => {
    const menu = mountAt(100);
    expect(menu.hidden).toBe(false);
    expect(menu.style.top).toBe('134px');
  });

  it('opens above a trigger at the foot of the screen', () => {
    const menu = mountAt(740);
    expect(menu.style.top).toBe(740 - 4 - 120 + 'px');
  });

  // A phone on its side, 390px high, the box at its foot: the list of models
  // needs 360, and hung below the screen where none could be picked.
  it('takes the side with more room, and no more than it, on a screen too short for it', () => {
    screenHigh(390);
    const menu = mountAt(331, 360);
    expect(menu.style.top).toBe('8px');
    expect(menu.style.maxHeight).toBe(331 - 4 - 8 + 'px');
    screenHigh(844);
    window.dispatchEvent(new Event('resize'));
    expect(menu.style.maxHeight).toBe('');
    expect(menu.style.top).toBe('365px');
  });

  it("stops under a phone's top bar, which is drawn over it", () => {
    screenHigh(331);
    const bar = document.createElement('div');
    bar.className = 'app-mobile-bar';
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 60, height: 60, left: 0, right: 667, width: 667 });
    document.documentElement.append(bar);
    const menu = mountAt(272, 360);
    expect(menu.style.top).toBe('68px');
    expect(menu.style.maxHeight).toBe(272 - 4 - 68 + 'px');
    bar.remove();
  });

  it('stays where it is while its own options scroll, and follows the page', () => {
    screenHigh(390);
    const menu = mountAt(331, 360);
    const trigger = document.querySelector('#cs .bp-cselect-trigger');
    trigger.getBoundingClientRect = () => ({ top: 311, bottom: 341, left: 100, right: 200, width: 100, height: 30 });
    menu.dispatchEvent(new Event('scroll'));
    expect(menu.style.maxHeight).toBe('319px');
    document.dispatchEvent(new Event('scroll'));
    expect(menu.style.maxHeight).toBe('299px');
  });

  it('runs a head row without closing, greys disabled options and swaps options in place', () => {
    document.body.innerHTML = CSelect.html('ch', 'Model', [
      { value: 'a', label: 'A', tag: 'Open' },
      { value: 'b', label: 'B', disabled: true, note: 'Hidden' },
    ], 'a', { head: { label: 'Show', value: 'all', items: [{ value: 'all', label: 'All' }, { value: 'open', label: 'Open' }] } });
    const heads = [];
    const picks = [];
    CSelect.mount('ch', (v) => picks.push(v), { onHead: (v) => heads.push(v) });
    const root = document.getElementById('ch');
    const menu = root.querySelector('.bp-cselect-menu');
    expect(menu.getAttribute('role')).toBeNull();
    expect(root.querySelector('.bp-cselect-list').getAttribute('role')).toBe('listbox');
    expect(root.querySelector('.bp-cselect-label').textContent).toBe('A');
    root.querySelector('.bp-cselect-trigger').click();
    root.querySelector('[data-head="open"]').click();
    expect(heads).toEqual(['open']);
    expect(menu.hidden).toBe(false);
    root.querySelector('.bp-cselect-option[data-value="b"]').click();
    expect(picks).toEqual([]);
    CSelect.setHead('ch', 'open');
    expect(root.querySelector('[data-head="open"]').getAttribute('aria-pressed')).toBe('true');
    CSelect.setOptions('ch', [{ value: 'c', label: 'C' }], 'c');
    expect(root.dataset.value).toBe('c');
    expect(root.querySelector('.bp-cselect-label').textContent).toBe('C');
    root.querySelector('.bp-cselect-trigger').click();
    root.querySelector('.bp-cselect-trigger').click();
    root.querySelector('.bp-cselect-option[data-value="c"]').click();
    expect(picks).toEqual([]);
  });
});

describe('CSelect on a narrow screen', () => {
  const wasWidth = window.innerWidth;
  afterEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: wasWidth }); });
  function mountWide(left, right, menuW, vw) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: vw });
    document.body.innerHTML = CSelect.html('cs', 'Model', [{ value: 'a', label: 'A' }], 'a');
    const root = document.getElementById('cs');
    const trigger = root.querySelector('.bp-cselect-trigger');
    const menu = root.querySelector('.bp-cselect-menu');
    trigger.getBoundingClientRect = () => ({ top: 100, bottom: 130, left, right, width: right - left, height: 30 });
    Object.defineProperty(menu, 'offsetHeight', { configurable: true, get: () => (menu.hidden ? 0 : 120) });
    Object.defineProperty(menu, 'offsetWidth', { configurable: true, get: () => menuW });
    CSelect.mount('cs', () => {});
    trigger.click();
    return menu;
  }

  it('lines up with the trigger when it fits', () => {
    const menu = mountWide(100, 200, 160, 1200);
    expect(menu.style.left).toBe('100px');
  });

  it("lines up with the trigger's right edge when the left one would run off the screen", () => {
    const menu = mountWide(1000, 1150, 300, 1200);
    expect(menu.style.left).toBe('850px');
  });

  it('slides in to stay on screen when it is wider than the room on either side (a phone)', () => {
    // A 300px menu from a trigger at 100–200 on a 375px screen: the right
    // edge would put it at -100, off the left edge; it is kept 8px in.
    const menu = mountWide(100, 200, 300, 375);
    expect(menu.style.left).toBe('8px');
    expect(menu.style.right).toBe('auto');
  });
});
