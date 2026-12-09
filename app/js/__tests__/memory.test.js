/**
 * Memory: MemoryStore (lib/memory-store.js), Settings → Memory, the system
 * prompt every chat gets, and NICE's remember and forget tools. Pinned:
 *   - each account keeps its own notes, trimmed, capped, once each,
 *   - the prompt carries them while memory is on, and nothing when off,
 *   - Settings adds and forgets notes and turns memory off,
 *   - NICE remembers and forgets, and says so when memory is off or full.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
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
});

describe('NICE and memory', () => {
  it('remembers and forgets when asked, and says when it can\'t', () => {
    const r = Conductor.remember({ text: 'Writes in UK English.' });
    expect(r).toMatchObject({ remembered: 'Writes in UK English.' });
    expect(MemoryStore.list()[0]).toMatchObject({ text: 'Writes in UK English.', source: 'nice' });
    expect(Conductor.describe('remember', { text: 'Writes in UK English.' })).toEqual({ kind: 'memory', title: 'Remembered: "Writes in UK English."' });
    expect(Conductor.describe('forget', { memory_id: r.id })).toEqual({ kind: 'memory', title: 'Forgot: "Writes in UK English."' });
    expect(Conductor.forget({ memory_id: '[' + r.id + ']' })).toEqual({ forgot: 'Writes in UK English.' });
    expect(Conductor.forget({ memory_id: r.id })).toEqual({ error: 'No note has that id.' });
    MemoryStore.setEnabled(false);
    expect(Conductor.remember({ text: 'Anything' })).toEqual({ error: 'The user has turned memory off in Settings.' });
    expect(Conductor.systemPrompt()).toMatch(/keep notes about the user for every chat with remember/);
  });
});
