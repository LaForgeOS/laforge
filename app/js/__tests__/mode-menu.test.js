/**
 * ModeMenu (lib/mode-menu.js): a prompt bar's mode menu. Pinned here: the
 * heading, each mode's name and line, the check mark on the current one, the
 * number keys, the risk dot, and the menu opening above a button at the foot
 * of the window.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/mode-menu.js');

const MODES = [
  { id: 'ask', label: 'Ask first', note: 'Asks before anything.' },
  { id: 'edits', label: 'Accept edits', note: 'Edits without asking.' },
  { id: 'plan', label: 'Plan', note: 'Reads only.' },
  { id: 'full', label: 'Full <b>access</b>', note: 'Asks nothing.', risk: true },
];

function mount(value = 'ask', top = 100) {
  document.body.innerHTML = '<button id="before">before</button>' + ModeMenu.html('mm', { label: 'Permission mode', modes: MODES, value });
  const root = document.getElementById('mm');
  const trigger = root.querySelector('.mode-menu-trigger');
  const pop = root.querySelector('.mode-menu-pop');
  trigger.getBoundingClientRect = () => ({ top, bottom: top + 30, left: 100, right: 220, width: 120, height: 30 });
  Object.defineProperty(pop, 'offsetHeight', { configurable: true, get: () => (pop.hidden ? 0 : 200) });
  Object.defineProperty(pop, 'offsetWidth', { configurable: true, get: () => 300 });
  const onChange = vi.fn();
  ModeMenu.mount('mm', onChange);
  return { root, trigger, pop, onChange, items: [...root.querySelectorAll('.mode-menu-item')] };
}
const key = (el, k, init = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));

beforeEach(() => {
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });
});

describe('ModeMenu', () => {
  it('names the current mode on its button and lists every mode under a heading', () => {
    const { trigger, pop, items } = mount('edits');
    expect(trigger.querySelector('.mode-menu-label').textContent).toBe('Accept edits');
    expect(trigger.getAttribute('aria-label')).toBe('Permission mode: Accept edits');
    expect(pop.hidden).toBe(true);
    expect(pop.querySelector('.mode-menu-heading').textContent).toBe('Mode');
    expect(items.map(i => i.querySelector('.mode-menu-name-text').textContent)).toEqual(['Ask first', 'Accept edits', 'Plan', 'Full <b>access</b>']);
    expect(items[0].querySelector('.mode-menu-note').textContent).toBe('Asks before anything.');
    expect(items.map(i => i.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false', 'false']);
    expect(items.map(i => i.querySelector('.mode-menu-key').textContent)).toEqual(['1', '2', '3', '4']);
  });

  it('opens on the current mode and picks one with a click', () => {
    const { trigger, pop, items, onChange, root } = mount('edits');
    trigger.click();
    expect(pop.hidden).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items[1]);
    items[2].click();
    expect(onChange).toHaveBeenCalledWith('plan');
    expect(pop.hidden).toBe(true);
    expect(root.dataset.value).toBe('plan');
    expect(ModeMenu.value('mm')).toBe('plan');
    expect(trigger.querySelector('.mode-menu-label').textContent).toBe('Plan');
    expect(document.activeElement).toBe(trigger);
  });

  it('picks a mode with its number key only while the menu is open', () => {
    const { trigger, pop, onChange, root } = mount();
    key(trigger, '4');
    expect(onChange).not.toHaveBeenCalled();
    trigger.click();
    key(document.activeElement, '9');
    key(document.activeElement, '2', { metaKey: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(pop.hidden).toBe(false);
    key(document.activeElement, '4');
    expect(onChange).toHaveBeenCalledWith('full');
    expect(root.dataset.value).toBe('full');
    expect(pop.hidden).toBe(true);
  });

  it('does not call back when the current mode is picked again', () => {
    const { trigger, pop, onChange } = mount('ask');
    trigger.click();
    key(document.activeElement, '1');
    expect(onChange).not.toHaveBeenCalled();
    expect(pop.hidden).toBe(true);
  });

  it('moves with the arrow keys and closes on Escape, back on the button', () => {
    const { trigger, pop, items } = mount();
    key(trigger, 'ArrowDown');
    expect(pop.hidden).toBe(false);
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(items[1]);
    key(document.activeElement, 'End');
    expect(document.activeElement).toBe(items[3]);
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(items[3]);
    key(document.activeElement, 'Home');
    expect(document.activeElement).toBe(items[0]);
    const pageEscape = vi.fn();
    document.addEventListener('keydown', pageEscape);
    key(document.activeElement, 'Escape');
    document.removeEventListener('keydown', pageEscape);
    expect(pop.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    // The page's own Escape handlers don't also act on it.
    expect(pageEscape).not.toHaveBeenCalled();
  });

  it('closes on a click outside', () => {
    const { trigger, pop } = mount();
    trigger.click();
    document.getElementById('before').click();
    expect(pop.hidden).toBe(true);
  });

  it('shows the risk dot on a risky mode, in the menu and on the button', () => {
    const { trigger, items } = mount('ask');
    expect(items[3].querySelector('.status-dot.dot-r')).not.toBeNull();
    expect(items[0].querySelector('.status-dot')).toBeNull();
    const dot = trigger.querySelector('.mode-menu-trigger-risk');
    expect(dot.hidden).toBe(true);
    expect(ModeMenu.set('mm', 'full')).toBe(true);
    expect(dot.hidden).toBe(false);
    expect(dot.querySelector('.status-dot.dot-r')).not.toBeNull();
    ModeMenu.set('mm', 'ask');
    expect(dot.hidden).toBe(true);
  });

  it('says what the current mode does on the button', () => {
    const { trigger } = mount('ask');
    expect(trigger.title).toBe('Asks before anything.');
    ModeMenu.set('mm', 'full');
    expect(trigger.title).toBe('Asks nothing.');
  });

  it('drops its document and window listeners once the menu has left the page', () => {
    const { trigger, pop } = mount();
    const removed = vi.spyOn(document, 'removeEventListener');
    const removedWin = vi.spyOn(window, 'removeEventListener');
    trigger.click();
    document.body.innerHTML = '<button id="other">other</button>';
    document.getElementById('other').click();
    // Menus from earlier tests have left the page too and go with it.
    expect(new Set(removed.mock.calls.map(c => c[0]))).toEqual(new Set(['click']));
    expect(new Set(removedWin.mock.calls.map(c => c[0]))).toEqual(new Set(['resize', 'scroll']));
    expect(pop.hidden).toBe(false);
    removed.mockClear(); removedWin.mockClear();
    document.getElementById('other').click();
    window.dispatchEvent(new Event('resize'));
    expect(removed).not.toHaveBeenCalled();
    expect(removedWin).not.toHaveBeenCalled();
    removed.mockRestore(); removedWin.mockRestore();
  });

  it('leaves the mode alone when set to one it does not have', () => {
    const { root } = mount('plan');
    expect(ModeMenu.set('mm', 'nope')).toBe(false);
    expect(root.dataset.value).toBe('plan');
  });

  it('falls back to the first mode for a value it does not have', () => {
    const { root } = mount('nope');
    expect(root.dataset.value).toBe('ask');
  });

  it('opens below a button with room under it, and above one at the foot of the window', () => {
    let m = mount('ask', 100);
    m.trigger.click();
    expect(m.pop.style.top).toBe('134px');
    expect(m.pop.style.left).toBe('100px');
    m = mount('ask', 740);
    m.trigger.click();
    expect(m.pop.style.top).toBe('536px');
  });

  it('keeps the menu on screen in a window too short for it either way', () => {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 180 });
    const { trigger, pop } = mount('ask', 100);
    trigger.click();
    expect(pop.style.top).toBe('8px');
  });

  it('keeps the menu on screen in a narrow window', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
    const { trigger, pop } = mount();
    trigger.click();
    expect(pop.style.left).toBe('12px');
  });
});
