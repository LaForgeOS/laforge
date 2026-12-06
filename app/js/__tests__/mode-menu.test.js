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

  describe('a list too long for either side of its button', () => {
    // A menu as tall as its rows, unless a max-height holds it shorter.
    function mountTall(top, tall = 460) {
      const m = mount('ask', top);
      Object.defineProperty(m.pop, 'offsetHeight', { configurable: true, get: () => (m.pop.hidden ? 0 : Math.min(tall, parseFloat(m.pop.style.maxHeight) || Infinity)) });
      return m;
    }
    const over = (m, top) => { const t = parseFloat(m.pop.style.top), b = t + m.pop.offsetHeight; return t < top + 30 && b > top; };

    beforeEach(() => { Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 }); });

    it('takes the roomier side and scrolls, and does not lie over its button', () => {
      // 280 above the button, 266 under it.
      let m = mountTall(292);
      m.trigger.click();
      expect(m.pop.style.maxHeight).toBe('280px');
      expect(m.pop.style.top).toBe('8px');
      expect(over(m, 292)).toBe(false);
      // 188 above, 358 under.
      m = mountTall(200);
      m.trigger.click();
      expect(m.pop.style.maxHeight).toBe('358px');
      expect(m.pop.style.top).toBe('234px');
      expect(over(m, 200)).toBe(false);
    });

    it('stays under a banner above the app', () => {
      document.documentElement.style.setProperty('--app-banner-height', '33px');
      try {
        // 247 between the banner and the button, 266 under the button.
        let m = mountTall(292);
        m.trigger.click();
        expect(m.pop.style.maxHeight).toBe('266px');
        expect(m.pop.style.top).toBe('326px');
        // 355 above, 158 under.
        m = mountTall(400);
        m.trigger.click();
        expect(m.pop.style.maxHeight).toBe('355px');
        expect(m.pop.style.top).toBe('41px');
        // Short enough to fit, in a window too short for it: on screen, and still under the banner.
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 180 });
        m = mountTall(100, 200);
        m.trigger.click();
        expect(m.pop.style.top).toBe('41px');
      } finally { document.documentElement.style.removeProperty('--app-banner-height'); }
    });

    it('is its own height again once the window has room for it', () => {
      const m = mountTall(292);
      m.trigger.click();
      expect(m.pop.style.maxHeight).toBe('280px');
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
      window.dispatchEvent(new Event('resize'));
      expect(m.pop.style.maxHeight).toBe('');
      expect(m.pop.style.top).toBe('326px');
    });

    it('keeps its rows where they were scrolled to when it is placed again', () => {
      const m = mountTall(292);
      m.trigger.click();
      let at = 150;
      Object.defineProperty(m.pop, 'scrollTop', { configurable: true, get: () => at, set: (v) => { at = v; } });
      // Its height let go for a moment, as a browser does, the rows are back at the top.
      const style = m.pop.style;
      const real = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(style), 'maxHeight');
      Object.defineProperty(style, 'maxHeight', { configurable: true, get: () => real.get.call(style), set: (v) => { if (v === '') at = 0; real.set.call(style, v); } });
      window.dispatchEvent(new Event('resize'));
      expect(m.pop.style.maxHeight).toBe('280px');
      expect(at).toBe(150);
    });

    it('is not placed again by its own rows scrolling', () => {
      const m = mountTall(292);
      m.trigger.click();
      const asked = vi.spyOn(m.trigger, 'getBoundingClientRect');
      m.pop.dispatchEvent(new Event('scroll'));
      expect(asked).not.toHaveBeenCalled();
      document.getElementById('before').dispatchEvent(new Event('scroll'));
      expect(asked).toHaveBeenCalledTimes(1);
    });

    it('is placed again when its rows change while it is open', () => {
      let tall = 460;
      const m = mountTall(292);
      Object.defineProperty(m.pop, 'offsetHeight', { configurable: true, get: () => (m.pop.hidden ? 0 : Math.min(tall, parseFloat(m.pop.style.maxHeight) || Infinity)) });
      m.trigger.click();
      expect(m.pop.style.top).toBe('8px');
      // Down to a few rows: under its button now, and its own height.
      tall = 120;
      ModeMenu.update('mm', { modes: MODES.slice(0, 2), value: 'ask' });
      expect(m.pop.style.maxHeight).toBe('');
      expect(m.pop.style.top).toBe('326px');
      // Closed, it is left alone.
      m.trigger.click();
      const asked = vi.spyOn(m.trigger, 'getBoundingClientRect');
      ModeMenu.update('mm', { modes: MODES, value: 'ask' });
      expect(asked).not.toHaveBeenCalled();
    });

    it('lies where it can in a window with no side worth scrolling in', () => {
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 240 });
      const m = mountTall(100, 200);
      m.trigger.click();
      expect(m.pop.style.maxHeight).toBe('');
      expect(m.pop.style.top).toBe('32px');
    });
  });

  describe('with a longer list: groups, a line of text, a row that does something', () => {
    const LIST = [
      { info: 'Showing <open> models only.' },
      { group: 'La Forge & co' },
      { id: 'a', label: 'Model A', note: 'Free' },
      { id: 'b', label: 'Model B', note: '' },
      { group: 'Your key' },
      { id: 'c', label: 'Model C', note: 'Your own key' },
      { id: 'keys', label: 'Manage keys…', action: true },
    ];
    function mountList(value = 'b') {
      document.body.innerHTML = ModeMenu.html('ml', { label: 'Model', heading: 'Model', modes: LIST, value, keys: false });
      const root = document.getElementById('ml');
      const onChange = vi.fn(), onAction = vi.fn();
      ModeMenu.mount('ml', onChange, onAction);
      return { root, trigger: root.querySelector('.mode-menu-trigger'), pop: root.querySelector('.mode-menu-pop'), onChange, onAction };
    }

    it('names each group to a screen reader, and shows a line of text as text', () => {
      const { root, trigger } = mountList();
      expect([...root.querySelectorAll('.mode-menu-group')].map(g => [g.getAttribute('role'), g.getAttribute('aria-label'), [...g.querySelectorAll('.mode-menu-item')].map(o => o.dataset.value)]))
        .toEqual([['group', 'La Forge & co', ['a', 'b']], ['group', 'Your key', ['c']]]);
      expect(root.querySelector('.mode-menu-group-name').textContent).toBe('La Forge & co');
      const info = root.querySelector('.mode-menu-info');
      expect(info.textContent).toBe('Showing <open> models only.');
      expect(info.querySelector('open')).toBeNull();
      expect(info.closest('.mode-menu-group')).toBeNull();
      // The current one is a mode, never the line of text or the heading before it.
      expect(ModeMenu.value('ml')).toBe('b');
      expect(trigger.getAttribute('aria-label')).toBe('Model: Model B');
      // With no value it has, the first mode.
      mountList('nope');
      expect(ModeMenu.value('ml')).toBe('a');
      // A row that does something is never the current mode, even when named as it.
      mountList('keys');
      expect(ModeMenu.value('ml')).toBe('a');
    });

    it('goes to a row by the letters of its name, as a list does', () => {
      vi.useFakeTimers();
      try {
        document.body.innerHTML = ModeMenu.html('mt', { label: 'Model', modes: [
          { group: 'One' }, { id: 'ge', label: 'Gemini Flash', note: '' }, { id: 'gm', label: 'Gemma', note: '' }, { id: 'gp', label: 'GPT Luna', note: '' },
          { group: 'Two' }, { id: 'cl', label: 'Claude', note: '' }, { id: 'keys', label: 'Manage keys…', action: true },
        ], value: 'ge', keys: false });
        const root = document.getElementById('mt');
        const onChange = vi.fn();
        ModeMenu.mount('mt', onChange);
        root.querySelector('.mode-menu-trigger').click();
        const at = () => document.activeElement.dataset.value || document.activeElement.dataset.action;
        // One letter: the next row that starts with it; again, the one after; round to the first.
        key(document.activeElement, 'g');
        expect(at()).toBe('gm');
        key(document.activeElement, 'G');
        expect(at()).toBe('gp');
        key(document.activeElement, 'g');
        expect(at()).toBe('ge');
        // Letters typed together spell the start of a name, from where the
        // keyboard is: a row that still fits is stayed on as more is typed.
        vi.advanceTimersByTime(800);
        key(document.activeElement, 'g');
        expect(at()).toBe('gm');
        key(document.activeElement, 'e');
        expect(at()).toBe('gm');
        key(document.activeElement, 'm');
        key(document.activeElement, 'i');
        expect(at()).toBe('ge');
        vi.advanceTimersByTime(800);
        key(document.activeElement, 'g');
        key(document.activeElement, 'p');
        expect(at()).toBe('gp');
        vi.advanceTimersByTime(800);
        key(document.activeElement, 'c');
        expect(at()).toBe('cl');
        // A row that does something is reached the same way; nothing is picked by typing.
        vi.advanceTimersByTime(800);
        key(document.activeElement, 'm');
        expect(at()).toBe('keys');
        vi.advanceTimersByTime(800);
        key(document.activeElement, 'z');
        expect(at()).toBe('keys');
        key(document.activeElement, 'c', { metaKey: true });
        expect(at()).toBe('keys');
        expect(onChange).not.toHaveBeenCalled();
        expect(ModeMenu.value('mt')).toBe('ge');
      } finally { vi.useRealTimers(); }
    });

    it('keeps what is typed in the menu from the page\'s own keys, and takes Space as part of a name', () => {
      vi.useFakeTimers();
      const heard = [];
      const page = (e) => heard.push(e.key);
      document.addEventListener('keydown', page);
      try {
        document.body.innerHTML = ModeMenu.html('ms', { label: 'Model', modes: [
          { id: 'g', label: 'GPT Luna', note: '' }, { id: 'h', label: 'Claude Haiku', note: '' }, { id: 's', label: 'Claude Sonnet', note: '' },
        ], value: 'g', keys: false });
        const root = document.getElementById('ms');
        const onChange = vi.fn();
        ModeMenu.mount('ms', onChange);
        root.querySelector('.mode-menu-trigger').click();
        const at = () => document.activeElement.dataset.value;
        const press = (k, init) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }); document.activeElement.dispatchEvent(e); return e; };
        // Letters, a letter that matches nothing, and "?" stay in the menu: the page has chords on them.
        for (const k of ['g', 'p', 'z', '?']) press(k);
        expect(heard).toEqual([]);
        // Keys that are not typing still reach the page (a shortcut with a modifier, a function key).
        press('k', { metaKey: true });
        press('F5');
        expect(heard).toEqual(['k', 'F5']);
        // Space while a name is being typed is part of it, and presses nothing.
        vi.advanceTimersByTime(800);
        for (const k of 'claude') press(k);
        expect(at()).toBe('h');
        const space = press(' ');
        expect(space.defaultPrevented).toBe(true);
        const up = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
        document.activeElement.dispatchEvent(up);
        expect(up.defaultPrevented).toBe(true);
        press('s');
        expect(at()).toBe('s');
        expect(onChange).not.toHaveBeenCalled();
        // With nothing being typed, Space is the button's own: it presses the row.
        vi.advanceTimersByTime(800);
        const plain = press(' ');
        expect(plain.defaultPrevented).toBe(false);
        const plainUp = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
        document.activeElement.dispatchEvent(plainUp);
        expect(plainUp.defaultPrevented).toBe(false);
        // A Space typed and still held as the menu closes is not owed to the next one.
        press('Escape');
        expect(root.querySelector('.mode-menu-pop').hidden).toBe(true);
        root.querySelector('.mode-menu-trigger').click();
        press('c');
        expect(press(' ').defaultPrevented).toBe(true);
        press('Escape');
        root.querySelector('.mode-menu-trigger').click();
        const next = new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true });
        document.activeElement.dispatchEvent(next);
        expect(next.defaultPrevented).toBe(false);
        expect(press(' ').defaultPrevented).toBe(false);
        // A digit that picks in the permission menu stays in the menu too.
        const m = mount();
        m.trigger.click();
        heard.length = 0;
        key(document.activeElement, '3');
        expect(m.onChange).toHaveBeenCalledWith('plan');
        expect(heard).toEqual([]);
      } finally { document.removeEventListener('keydown', page); vi.useRealTimers(); }
    });

    it('says what is true of a whole group once, as the group\'s description', () => {
      document.body.innerHTML = ModeMenu.html('ma', { label: 'Model', modes: [
        { group: 'Priced', about: 'A <long> step asks first.' }, { id: 'a', label: 'A', note: '1 token' },
        { group: 'Yours' }, { id: 'b', label: 'B', note: '' },
      ], value: 'a', keys: false });
      const [priced, yours] = document.querySelectorAll('#ma .mode-menu-group');
      const about = priced.querySelector('.mode-menu-info');
      expect(about.textContent).toBe('A <long> step asks first.');
      expect(priced.getAttribute('aria-describedby')).toBe(about.id);
      expect(about.id).toBeTruthy();
      expect(yours.hasAttribute('aria-describedby')).toBe(false);
      expect(yours.querySelector('.mode-menu-info')).toBeNull();
      // It keeps its tie to the group when the rows are replaced.
      ModeMenu.update('ma', { modes: [{ group: 'Priced', about: 'Still so.' }, { id: 'a', label: 'A', note: '' }], value: 'a' });
      const again = document.querySelector('#ma .mode-menu-group');
      expect(document.getElementById(again.getAttribute('aria-describedby')).textContent).toBe('Still so.');
    });

    it('has no number keys when it is told so', () => {
      const { root, trigger, onChange } = mountList();
      // One line a row only when asked for.
      expect(root.classList.contains('mode-menu-compact')).toBe(false);
      document.body.innerHTML = ModeMenu.html('mc', { label: 'Model', modes: LIST, value: 'a', compact: true });
      expect(document.getElementById('mc').classList.contains('mode-menu-compact')).toBe(true);
      document.body.innerHTML = '';
      document.body.appendChild(root);
      expect(root.querySelector('.mode-menu-key')).toBeNull();
      expect(root.querySelector('[aria-keyshortcuts]')).toBeNull();
      trigger.click();
      key(document.activeElement, '1');
      expect(onChange).not.toHaveBeenCalled();
      expect(ModeMenu.value('ml')).toBe('b');
    });

    it('reaches every row with the arrows, and a row that does something leaves the mode as it is', () => {
      const { root, trigger, pop, onChange, onAction } = mountList();
      trigger.click();
      expect(document.activeElement.dataset.value).toBe('b');
      key(document.activeElement, 'End');
      const action = document.activeElement;
      expect(action.dataset.action).toBe('keys');
      expect(action.getAttribute('role')).toBe('menuitem');
      expect(action.hasAttribute('aria-checked')).toBe(false);
      key(action, 'ArrowUp');
      expect(document.activeElement.dataset.value).toBe('c');
      action.click();
      expect(onAction).toHaveBeenCalledWith('keys');
      expect(onChange).not.toHaveBeenCalled();
      expect(ModeMenu.value('ml')).toBe('b');
      expect(pop.hidden).toBe(true);
      expect(document.activeElement).toBe(trigger);
      // It is not a mode to be set from code either.
      expect(ModeMenu.set('ml', 'keys')).toBe(false);
      expect(root.querySelector('[aria-checked="true"]').dataset.value).toBe('b');
    });

    it('takes new rows and keeps its place: open stays open, with the keyboard on the current mode', () => {
      const { root, trigger, pop, onChange } = mountList();
      // Closed: the rows change, the button too when the mode has to.
      expect(ModeMenu.update('ml', { modes: [{ group: 'One' }, { id: 'c', label: 'Model C2', note: 'New' }, { id: 'd', label: 'Model D', note: '' }], value: 'b' })).toBe(true);
      expect(ModeMenu.value('ml')).toBe('c');
      expect(trigger.getAttribute('aria-label')).toBe('Model: Model C2');
      expect(trigger.title).toBe('New');
      expect(pop.hidden).toBe(true);
      expect(root.querySelector('.mode-menu-key')).toBeNull();
      // Open, with the keyboard in it: it stays on the row it was on.
      trigger.click();
      key(document.activeElement, 'ArrowDown');
      expect(document.activeElement.dataset.value).toBe('d');
      ModeMenu.update('ml', { modes: [{ id: 'c', label: 'Model C2', note: '' }, { id: 'd', label: 'Model D', note: '' }, { id: 'e', label: 'Model E', note: '' }, { id: 'keys', label: 'Manage keys…', action: true }], value: 'c' });
      expect(pop.hidden).toBe(false);
      expect(ModeMenu.value('ml')).toBe('c');
      expect(document.activeElement.dataset.value).toBe('d');
      key(document.activeElement, 'End');
      ModeMenu.update('ml', { modes: [{ id: 'd', label: 'Model D', note: '' }, { id: 'e', label: 'Model E', note: '' }, { id: 'keys', label: 'Manage keys…', action: true }], value: 'd' });
      expect(document.activeElement.dataset.action).toBe('keys');
      // Its row gone, the keyboard goes to the current mode.
      key(document.activeElement, 'ArrowUp');
      expect(document.activeElement.dataset.value).toBe('e');
      ModeMenu.update('ml', { modes: [{ id: 'd', label: 'Model D', note: '' }, { id: 'f', label: 'Model F', note: '' }], value: 'd' });
      expect(ModeMenu.value('ml')).toBe('d');
      expect(document.activeElement.dataset.value).toBe('d');
      ModeMenu.update('ml', { modes: [{ id: 'd', label: 'Model D', note: '' }, { id: 'e', label: 'Model E', note: '' }], value: 'd' });
      // The new rows are picked like the old ones; nothing was called for the update itself.
      expect(onChange).not.toHaveBeenCalled();
      [...root.querySelectorAll('.mode-menu-item')].find(o => o.dataset.value === 'e').click();
      expect(onChange).toHaveBeenCalledWith('e');
      // No such menu: says so.
      expect(ModeMenu.update('nope', { modes: [], value: '' })).toBe(false);
    });
  });
});
