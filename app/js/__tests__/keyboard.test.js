/**
 * The keys that work on every page (lib/keyboard.js): G and a letter goes to
 * a page, ? opens the list of shortcuts, and Cmd or Ctrl with a key starts a
 * chat, opens Settings or the list. What is typed in a field stays typing.
 * The list itself is in keyboard-help.test.js.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
globalThis.Terminology = { pick: (a) => a };
// The real module, in place of setup.js's stand-in.
loadModule('lib/keyboard.js');

let went;
const press = (key, held = {}, at = document.body) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...held });
  at.dispatchEvent(e);
  return e;
};
const type = (keys, at) => { for (const k of keys) press(k, {}, at); };
const listOpen = () => document.getElementById('shortcut-help').classList.contains('open');

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  history.replaceState(null, '', '#/');
  went = [];
  globalThis.Router = { navigate: (h) => went.push(h) };
  globalThis.NICE = { newChat: vi.fn() };
  Keyboard.init();
});
afterEach(() => {
  Keyboard.hideHelp();
  vi.runAllTimers();   // no first letter left waiting for the next test
  vi.useRealTimers();
});

describe('G and a letter', () => {
  it('goes to the page of that letter, capital or not', () => {
    for (const keys of ['gh', 'gc', 'gv', 'gp', 'gt', 'GH']) type(keys);
    expect(went).toEqual(['#/', '#/alerts', '#/models', '#/profile', '#/settings', '#/']);
  });

  it('goes nowhere with another letter, and starts again at the next G', () => {
    type('gzh');
    expect(went).toEqual([]);
    type('ggh');
    expect(went).toEqual(['#/']);
  });

  it('waits half a second for the letter', () => {
    type('g');
    vi.advanceTimersByTime(600);
    type('h');
    expect(went).toEqual([]);
    type('g');
    vi.advanceTimersByTime(400);
    type('h');
    expect(went).toEqual(['#/']);
  });
});

describe('What is typed', () => {
  it('stays typing in a field, a list of choices and text that can be edited', () => {
    document.body.insertAdjacentHTML('beforeend', '<input><textarea></textarea><select></select><p contenteditable="true"></p>');
    const p = document.querySelector('p');
    Object.defineProperty(p, 'isContentEditable', { value: true });   // jsdom has none
    for (const at of [...document.querySelectorAll('input, textarea, select'), p]) type('gh?', at);
    expect(went).toEqual([]);
    expect(listOpen()).toBe(false);
  });

  it('is left to the browser with Cmd, Ctrl or Alt held', () => {
    for (const held of [{ metaKey: true }, { ctrlKey: true }, { altKey: true }]) { press('g', held); press('h', held); }
    type('g');
    expect(press('h', { metaKey: true }).defaultPrevented).toBe(false);
    expect(went).toEqual([]);
  });
});

describe('With Cmd or Ctrl held', () => {
  it('Shift and O starts a chat, from the prompt too', () => {
    document.body.insertAdjacentHTML('beforeend', '<textarea></textarea>');
    const box = document.querySelector('textarea');
    // With Shift down the key is a capital.
    expect(press('O', { metaKey: true, shiftKey: true }, box).defaultPrevented).toBe(true);
    press('O', { ctrlKey: true, shiftKey: true });
    expect(NICE.newChat).toHaveBeenCalledTimes(2);
    // Cmd+O alone is the browser's Open.
    expect(press('o', { metaKey: true }).defaultPrevented).toBe(false);
    expect(NICE.newChat).toHaveBeenCalledTimes(2);
  });

  it('the comma opens Settings, and the slash the list of shortcuts', () => {
    expect(press(',', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(location.hash).toBe('#/settings');
    expect(listOpen()).toBe(false);
    expect(press('/', { metaKey: true }).defaultPrevented).toBe(true);
    expect(listOpen()).toBe(true);
  });
});

it('? opens the list of shortcuts', () => {
  type('?');
  expect(listOpen()).toBe(true);
});
