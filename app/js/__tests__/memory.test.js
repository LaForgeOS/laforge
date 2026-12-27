/**
 * Memory: MemoryStore (lib/memory-store.js), Settings → Memory, the system
 * prompt every chat gets, and NICE's remember and forget tools. Pinned:
 *   - each account keeps its own notes, trimmed, capped, once each,
 *   - the prompt carries them while memory is on, and nothing when off,
 *   - Settings adds and forgets notes and turns memory off,
 *   - NICE remembers and forgets, and says so when memory is off or full,
 *   - a note the device had no room to save is not reported as saved, and
 *     the same goes for the Sync chats switch.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/memory-store.js');
loadModule('lib/conductor.js');
loadModule('views/settings.js');

beforeEach(() => {
  localStorage.clear();
  State.set('user', { id: 'u1' });
  Conductor._reset && Conductor._reset();
});
afterEach(() => { SettingsView.destroy(); });

describe('MemoryStore', () => {
  it('keeps each account\'s notes, trimmed, capped and once each', () => {
    expect(MemoryStore.add('  Writes   in UK English ').item.text).toBe('Writes in UK English');
    expect(MemoryStore.add('writes in uk english').item.text).toBe('Writes in UK English');
    expect(MemoryStore.add('   ')).toEqual({ error: 'empty' });
    expect(MemoryStore.add('x'.repeat(500)).item.text).toHaveLength(MemoryStore.ITEM_MAX);
    expect(MemoryStore.list()).toHaveLength(2);
    State.set('user', { id: 'u2' });
    expect(MemoryStore.list()).toEqual([]);
    for (let i = 0; i < MemoryStore.MAX_ITEMS; i++) MemoryStore.add('Note ' + i);
    expect(MemoryStore.add('One more')).toEqual({ error: 'full' });
  });

  it('goes in the prompt while on, with each note\'s id, and not when off', () => {
    expect(MemoryStore.promptBlock()).toBe('');
    const { item } = MemoryStore.add('Shop is in Leeds');
    expect(MemoryStore.promptBlock()).toContain(`<user_memory>\n- [${item.id}] Shop is in Leeds\n</user_memory>`);
    MemoryStore.setEnabled(false);
    expect(MemoryStore.promptBlock()).toBe('');
  });

  it('gives the notes kept signed out to the account that signs in, and clears the guest copy', () => {
    ChatStore.init(); // it moves them, with the chats, at each sign-in
    MemoryStore.add('Shop is in Leeds');
    State.set('user', null);
    const leeds = MemoryStore.add('shop is in leeds').item;
    const uk = MemoryStore.add('Writes in UK English').item;
    State.set('user', { id: 'u1' });
    // The account's own note stays; the new one joins it, with its id.
    expect(MemoryStore.list().map(x => x.text)).toEqual(['Shop is in Leeds', 'Writes in UK English']);
    expect(MemoryStore.list().find(x => x.id === leeds.id)).toBeUndefined();
    expect(MemoryStore.list()[1].id).toBe(uk.id);
    expect(localStorage.getItem('nice-memory-guest')).toBeNull();
    // A second account gets none of them.
    State.set('user', { id: 'u2' });
    expect(MemoryStore.list()).toEqual([]);
  });

  it('keeps excess guest notes for this account only, out of sync and prompts until chosen', () => {
    ChatStore.init();
    for (let i = 1; i < MemoryStore.MAX_ITEMS; i++) MemoryStore.add('Existing ' + i);
    State.set('user', null);
    Conductor.remember({ text: 'Fits' });
    const extra = Conductor.remember({ text: 'Wait for space' });
    State.set('user', { id: 'u1' });
    expect(MemoryStore.list()).toHaveLength(MemoryStore.MAX_ITEMS);
    expect(MemoryStore.list().at(-1).text).toBe('Fits');
    expect(localStorage.getItem('nice-memory-guest')).toBeNull();
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Memory is full', message: expect.stringContaining('Settings') }));
    expect(MemoryStore.waiting().map(x => x.id)).toEqual([extra.id]);
    expect(MemoryStore.promptBlock()).not.toContain('Wait for space');
    const active = MemoryStore.syncData();
    expect(JSON.stringify(active)).not.toContain('Wait for space');
    MemoryStore.applySync({ ...active, on: false, waiting: [{ id: 'foreign', text: 'Other device' }] });
    expect(MemoryStore.waiting().map(x => x.id)).toEqual([extra.id]);

    const copy = localStorage.getItem('nice-memory-u1');
    State.set('user', null);
    expect(MemoryStore.waiting()).toEqual([]);
    State.set('user', { id: 'u2' });
    expect(MemoryStore.waiting()).toEqual([]);
    expect(MemoryStore.list()).toEqual([]);
    State.set('user', { id: 'u1' });
    expect(MemoryStore.waiting().map(x => x.id)).toEqual([extra.id]);
    expect(MemoryStore.enabled()).toBe(false);
    localStorage.removeItem('nice-memory-u1');
    const restored = JSON.parse(MemoryStore.withBackup(copy).text);
    expect(restored.waiting.map(x => x.id)).toEqual([extra.id]);
    expect(restored.items).toHaveLength(MemoryStore.MAX_ITEMS);
  });

  it('retains the guest note if the account first fills up during a sync merge', () => {
    ChatStore.init();
    State.set('user', null);
    const extra = MemoryStore.add('Wait for space').item;
    State.set('user', { id: 'u1' });
    const items = Array.from({ length: MemoryStore.MAX_ITEMS }, (_, i) => ({ id: 'a' + i, text: 'Account ' + i }));
    MemoryStore.applySync({ on: true, items: [...items, extra] });
    expect(MemoryStore.list()).toHaveLength(MemoryStore.MAX_ITEMS);
    expect(MemoryStore.waiting()).toEqual([extra]);
    MemoryStore.applySync({ on: true, items: [...items.slice(1), extra] });
    expect(MemoryStore.waiting()).toEqual([]);
  });

  it('keeps the account\'s memory switch, and takes the guest\'s only for an account with no notes here', () => {
    ChatStore.init();
    MemoryStore.add('Shop is in Leeds');
    State.set('user', null);
    MemoryStore.add('Writes in UK English');
    MemoryStore.setEnabled(false);
    State.set('user', { id: 'u1' });
    expect(MemoryStore.enabled()).toBe(true);
    expect(MemoryStore.list()).toHaveLength(2);
    State.set('user', null);
    MemoryStore.setEnabled(false);
    State.set('user', { id: 'u3' });
    expect(MemoryStore.enabled()).toBe(false);
    expect(localStorage.getItem('nice-memory-guest')).toBeNull();
  });

  it.each(['store', 'remove'])('resumes a guest handoff for its original account after a failed %s', failure => {
    State.set('user', null);
    MemoryStore.add('Spare note');
    const put = localStorage.setItem, remove = localStorage.removeItem;
    State.set('user', { id: 'first' });
    try {
      localStorage.setItem = (key, value) => {
        if (failure === 'store' && key === 'nice-memory-first') throw new Error('Full');
        put(key, value);
      };
      localStorage.removeItem = key => {
        if (failure === 'remove' && key === 'nice-memory-guest') throw new Error('Busy');
        remove(key);
      };
      MemoryStore.takeSignedOut();
    } finally { localStorage.setItem = put; localStorage.removeItem = remove; }
    loadModule('lib/memory-store.js');
    State.set('user', null);
    expect(MemoryStore.list()).toEqual([]);
    expect(MemoryStore.promptBlock()).toBe('');
    State.set('user', { id: 'second' });
    expect(MemoryStore.takeSignedOut()).toBe(false);
    expect(MemoryStore.list()).toEqual([]);
    expect(MemoryStore.waiting()).toEqual([]);
    State.set('user', { id: 'first' });
    MemoryStore.takeSignedOut();
    expect(MemoryStore.list().map(x => x.text)).toEqual(['Spare note']);
    expect(localStorage.getItem('nice-memory-guest')).toBeNull();
  });

  it('keeps the first account as recipient across a tab restart when sign-in uses the last free space', () => {
    // The shared test store has no quota. Use a real, bounded Storage here.
    const quota = 5 * 1024 * 1024;
    const tab = new JSDOM('', { url: 'https://fixture.invalid/', storageQuota: quota });
    const original = { localStorage, Utils, MemoryStore };
    const first = { id: '11111111-1111-4111-8111-111111111111' };
    try {
      globalThis.localStorage = tab.window.localStorage;
      loadModule('lib/utils.js');
      State.set('user', null);
      ChatStore.init();
      Utils.holdRoom();
      const note = MemoryStore.add('Guest preference').item;
      const used = Object.entries(localStorage).reduce((n, [k, v]) => n + k.length + v.length, 0);
      localStorage.setItem('fill', 'x'.repeat(quota - used - 'fill'.length));
      // As in the session adapter, release the reserve to store the session.
      Utils.freeRoom();
      localStorage.setItem('nice-auth', 'x'.repeat(1980));
      Utils.holdRoom();
      expect(Utils.hasRoom(80)).toBe(false);
      State.set('user', first);
      expect(MemoryStore.list()).toEqual([]);
      localStorage.removeItem('nice-auth');
      State.set('user', null);

      // A new tab keeps only persistent storage, with no in-memory claims.
      sessionStorage.clear();
      ChatStore._reset();
      State._reset();
      loadModule('lib/utils.js');
      loadModule('lib/memory-store.js');
      ChatStore.init();
      const guest = MemoryStore.list();
      State.set('user', { id: 'second' });
      const second = MemoryStore.list();
      localStorage.removeItem('fill');
      State.set('user', first);
      expect({ guest, second, first: MemoryStore.list() }).toEqual({ guest: [], second: [], first: [note] });
      expect(localStorage.getItem(Utils.KEYS.memory(null))).toBeNull();
    } finally {
      ChatStore._reset();
      sessionStorage.clear();
      Object.assign(globalThis, original);
      tab.window.close();
    }
  });

  it('keeps the guest copy when the account\'s notes cannot be saved (storage full)', () => {
    ChatStore.init();
    State.set('user', null);
    MemoryStore.add('Writes in UK English');
    const real = localStorage.setItem;
    localStorage.setItem = function () { throw new Error('QuotaExceededError'); };
    Notify.send.mockClear();
    try {
      State.set('user', { id: 'u1' });
      expect(localStorage.getItem('nice-memory-guest')).not.toBeNull();
      expect(Notify.send).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'Memory not saved' }));
      expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Guest notes could not move', message: expect.stringContaining('this account'), persistent: true,
      }));
    } finally { localStorage.setItem = real; }
    // The next sign-in, with room again, moves it.
    State.set('user', null);
    State.set('user', { id: 'u1' });
    expect(MemoryStore.list().map(x => x.text)).toEqual(['Writes in UK English']);
    expect(localStorage.getItem('nice-memory-guest')).toBeNull();
  });
});

describe('MemoryStore on a device whose storage is full', () => {
  let real;
  const full = () => {
    real = localStorage.setItem;
    localStorage.setItem = function () { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; };
  };
  afterEach(() => { if (real) { localStorage.setItem = real; real = null; } });
  const told = () => Notify.send.mock.calls.map(c => c[0]).filter(n => n.type === 'error');

  it('says a note was not saved, and does not hand it back as kept', () => {
    full();
    expect(MemoryStore.add('Shop is in Leeds')).toEqual({ error: 'storage' });
    expect(MemoryStore.list()).toEqual([]);
    expect(told()).toEqual([{ title: 'Memory not saved', message: 'This browser is out of storage, so the change to memory was not kept.', type: 'error' }]);
  });

  it('says so too for a note changed or forgotten, and leaves it as it was', () => {
    const { item } = MemoryStore.add('Shop is in Leeds');
    full();
    expect(MemoryStore.update(item.id, 'Shop is in York')).toBeNull();
    expect(MemoryStore.remove(item.id)).toBe(false);
    expect(MemoryStore.list().map(x => x.text)).toEqual(['Shop is in Leeds']);
    expect(told()).toHaveLength(2);
  });

  it('keeps notes from another device out of the notices: ChatSync tries those again', () => {
    full();
    expect(MemoryStore.applySync({ on: true, items: [{ id: 'm1', text: 'From the phone' }] })).toBe(false);
    expect(told()).toEqual([]);
    // Not notes at all: still a no, as before.
    expect(MemoryStore.applySync({ items: 'nope' })).toBe(false);
  });

  it('does not report Sync chats as turned on when the switch could not be saved', () => {
    loadModule('lib/chat-sync.js');
    try {
      full();
      expect(ChatSync.setEnabled(true)).toBe(false);
      expect(ChatSync.enabled()).toBe(false);
      // And it says so, since the box in Settings stays as it was clicked.
      expect(told()).toEqual([{ title: 'Sync chats not turned on', message: 'This browser is out of storage, so the switch could not be saved.', type: 'error' }]);
      localStorage.setItem = real; real = null;
      Notify.send.mockClear();
      expect(ChatSync.setEnabled(true)).toBe(true);
      expect(ChatSync.setEnabled(false)).toBe(true);
      State.set('user', null);
      expect(ChatSync.setEnabled(true)).toBe(false);
      expect(told()).toEqual([]);
    } finally { ChatSync._reset(); delete globalThis.ChatSync; }
  });
});

describe('Settings → Chats', () => {
  it('turns chat sync on and off for this device', async () => {
    loadModule('lib/chat-sync.js');
    const { el } = await mountView(SettingsView, { state: { user: { id: 'u1', email: 'u@e.test' } } });
    const box = el.querySelector('#set-chat-sync');
    expect(box.checked).toBe(false);
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(ChatSync.enabled()).toBe(true);
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(ChatSync.enabled()).toBe(false);
    ChatSync._reset();
    delete globalThis.ChatSync;
  });
});

describe('Settings → Memory', () => {
  it('adds and forgets notes, and turns memory off', async () => {
    const { el } = await mountView(SettingsView, { state: { user: { id: 'u1', email: 'u@e.test' } } });
    expect(el.querySelector('#memory-list').textContent).toBe('Nothing yet.');
    // Not every chat has them, as it said: not a temporary one, nor one that runs by itself.
    expect(el.querySelector('#settings-memory .settings-row-desc').textContent).toMatch(/^Your chats know these notes about you, except temporary and scheduled ones\. /);
    const input = el.querySelector('#memory-text');
    input.value = 'Prices in pounds';
    el.querySelector('#memory-add').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(MemoryStore.list().map(x => x.text)).toEqual(['Prices in pounds']);
    expect(el.querySelector('.memory-text').textContent).toBe('Prices in pounds');
    expect(input.value).toBe('');
    // A note NICE saved says so.
    MemoryStore.add('Has two shops', 'nice');
    expect([...el.querySelectorAll('.memory-item')].map(li => li.textContent)).toEqual(['Prices in pounds', 'Has two shopsfrom NICE']);
    el.querySelector('[data-memory-remove]').click();
    expect(MemoryStore.list().map(x => x.text)).toEqual(['Has two shops']);
    expect(document.activeElement).toBe(el.querySelector('[data-memory-remove]'));
    const sw = el.querySelector('#set-memory');
    sw.checked = false;
    sw.dispatchEvent(new Event('change'));
    expect(MemoryStore.enabled()).toBe(false);
  });

  it('can forget or activate a waiting note once there is room', async () => {
    ChatStore.init();
    for (let i = 0; i < MemoryStore.MAX_ITEMS; i++) MemoryStore.add('Existing ' + i);
    State.set('user', null);
    const first = MemoryStore.add('First <b>note</b>', 'nice').item;
    const second = MemoryStore.add('Second note').item;
    State.set('user', { id: 'u1' });
    const { el } = await mountView(SettingsView, { state: { user: { id: 'u1', email: 'u@e.test' } } });
    const keep = () => el.querySelector('[data-memory-keep]');
    expect(el.querySelector('#memory-list').textContent).toContain('First <b>note</b>');
    expect(keep().disabled).toBe(true);
    el.querySelector(`[data-memory-remove="${second.id}"]`).click();
    expect(MemoryStore.waiting()).toEqual([first]);
    expect(JSON.stringify(MemoryStore.syncData())).not.toContain(second.id);
    el.querySelector(`[data-memory-remove="${MemoryStore.list()[0].id}"]`).click();
    expect(keep().disabled).toBe(false);
    keep().click();
    expect(keep()).toBeNull();
    expect(MemoryStore.waiting()).toEqual([]);
    expect(MemoryStore.syncData().items.at(-1)).toEqual(first);
    expect(MemoryStore.promptBlock()).toContain(first.text);
  });

  it('forgets one note by a double press, not the next, which moves into its place', async () => {
    ['One', 'Two', 'Three'].forEach(text => MemoryStore.add(text, 'user'));
    const { el } = await mountView(SettingsView, { state: { user: { id: 'u1', email: 'u@e.test' } } });
    document.body.appendChild(el);
    // Pressed on and on, it goes through them.
    for (const [detail, left] of [[1, 2], [2, 2], [3, 1]]) {
      el.querySelector('[data-memory-remove]').dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
      expect(MemoryStore.list()).toHaveLength(left);
    }
    el.remove();
  });
});

describe('NICE and memory', () => {
  it('remembers and forgets when asked, and says when it can\'t', () => {
    const r = Conductor.remember({ text: 'Writes in UK English.' });
    expect(r).toMatchObject({ remembered: 'Writes in UK English.' });
    expect(MemoryStore.list()[0]).toMatchObject({ text: 'Writes in UK English.', source: 'nice' });
    expect(Conductor.describe('remember', { text: 'Writes in UK English.' })).toEqual({ kind: 'memory', title: 'Remembered: "Writes in UK English."' });
    expect(Conductor.describe('forget', { memory_id: r.id })).toEqual({ kind: 'memory', title: 'Forgot: "Writes in UK English."' });
    expect(Conductor.forget({ memory_id: '[' + r.id + ']' })).toEqual({ forgot: 'Writes in UK English.' });
    // Said once it is gone: its words are in what the tool answered.
    expect(Conductor.describe('forget', { memory_id: r.id }, JSON.stringify({ forgot: 'Writes in UK English.' }, null, 2))).toEqual({ kind: 'memory', title: 'Forgot: "Writes in UK English."' });
    expect(Conductor.describe('forget', { memory_id: r.id }, 'Error: x').title).toBe('Forgot a note');
    expect(Conductor.forget({ memory_id: r.id })).toEqual({ error: 'No note has that id.' });
    MemoryStore.setEnabled(false);
    expect(Conductor.remember({ text: 'Anything' })).toEqual({ error: 'The user has turned memory off in Settings.' });
    expect(Conductor.systemPrompt()).toMatch(/keep notes about the user for every chat with remember/);
  });
});
