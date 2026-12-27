/**
 * ChatStore (lib/chat-store.js) when the browser can't keep the chats, or
 * can't give them back. Pinned:
 *   - a record that can't be read is put aside, never written over, and
 *     said once; one a newer LaForge wrote is left as it is,
 *   - with the storage full, what the app can do without goes first; then
 *     the chats stay on the page, and one lasting notice says what to do,
 *   - a warning comes once a week while there is little room left,
 *   - text is cut at a whole character: half an emoji is not text.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-recovery.js');
loadModule('lib/chat-store.js');
loadModule('lib/data-io.js');

const KEY = () => Utils.KEYS.chats('u1');
const saved = () => JSON.parse(localStorage.getItem(KEY()));
const said = () => Notify.send.mock.calls.map(c => c[0]);
const again = () => ChatStore._reset(); // a new page

// A browser with room for `room` characters in all.
const real = localStorage.setItem;
function limit(room) {
  localStorage.setItem = function (k, v) {
    let used = 0;
    for (let i = 0; i < localStorage.length; i++) { const key = localStorage.key(i); if (key !== k) used += key.length + localStorage.getItem(key).length; }
    if (used + k.length + String(v).length > room) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }
    return real.call(localStorage, k, v);
  };
}

beforeEach(() => {
  localStorage.setItem = real;
  localStorage.clear();
  Notify.send = vi.fn();
  delete globalThis.ChatSync;
  State.set('user', { id: 'u1' });
  again();
});
afterEach(() => { ChatStore._reset(); localStorage.setItem = real; delete globalThis.ChatSync; });

describe('ChatStore and a record it can\'t read', () => {
  const DAMAGED = '{"v":1,"projects":[],"chats":[{"id":"a","title":"Taxes';

  it('puts it aside before it writes, and says so once', () => {
    localStorage.setItem(KEY(), DAMAGED);
    expect(ChatStore.chats()).toEqual([]);
    expect(ChatStore.damaged()).toBe(true);
    // Nothing written yet: it is where it was.
    expect(localStorage.getItem(KEY())).toBe(DAMAGED);
    ChatStore.createChat({ title: 'New' });
    ChatStore.createChat({ title: 'Newer' });
    expect(saved().chats).toHaveLength(2);
    expect(localStorage.getItem(KEY() + '-damaged')).toBe(DAMAGED);
    expect(said()).toEqual([{ title: 'Chats could not be read', message: 'The copy in this browser is damaged. It is kept, and new chats start a new list.', type: 'error', persistent: true }]);
    // The next page has nothing more to say, and still knows.
    Notify.send.mockClear(); again();
    expect(ChatStore.chats()).toHaveLength(2);
    expect(said()).toEqual([]);
    expect(ChatStore.damaged()).toBe(true);
  });

  it('says they are coming back when the account syncs its chats', () => {
    globalThis.ChatSync = { enabled: () => true };
    localStorage.setItem(KEY(), '[]');
    ChatStore.chats();
    expect(said()[0].message).toBe('The copy in this browser is damaged. Getting them back from your account.');
  });

  it('keeps the fuller of two damaged copies', () => {
    localStorage.setItem(KEY() + '-damaged', '{"v":1');
    localStorage.setItem(KEY(), DAMAGED);
    ChatStore.createChat({ title: 'New' });
    expect(localStorage.getItem(KEY() + '-damaged')).toBe(DAMAGED);
    localStorage.setItem(KEY(), '{');
    again();
    ChatStore.createChat({ title: 'New again' });
    expect(localStorage.getItem(KEY() + '-damaged')).toBe(DAMAGED);
  });

  it('never writes over what a newer LaForge wrote', () => {
    const newer = JSON.stringify({ v: 99, projects: [], chats: [{ id: 'x' }], messages: {} });
    localStorage.setItem(KEY(), newer);
    const c = ChatStore.createChat({ title: 'From an old tab' });
    expect(localStorage.getItem(KEY())).toBe(newer);
    expect(ChatStore.chat(c.id).title).toBe('From an old tab');
    expect(ChatStore.unsaved()).toBeTruthy();
    expect(said()).toHaveLength(1);
    expect(said()[0]).toMatchObject({ title: 'LaForge was updated', actionLabel: 'Reload', persistent: true });
  });

  it('says nothing for an account with no chats yet, and names each new list', () => {
    expect(ChatStore.chats()).toEqual([]);
    expect(ChatStore.damaged()).toBe(false);
    expect(said()).toEqual([]);
    ChatStore.createChat({ title: 'First' });
    const name = ChatStore.born();
    expect(name).toBeTruthy();
    again();
    expect(ChatStore.born()).toBe(name);
    // A list from before lists had names has none, and gets none.
    localStorage.setItem(KEY(), JSON.stringify({ v: 1, projects: [], chats: [], messages: {} }));
    again();
    expect(ChatStore.born()).toBe('');
    ChatStore.createChat({ title: 'More' });
    expect(saved().born).toBeUndefined();
  });
});

describe('ChatStore with the storage full', () => {
  it('lets go of what the app can do without, and then says nothing', () => {
    localStorage.setItem('nice-mcp-defs-u1-c1', 'x'.repeat(3000));
    localStorage.setItem(Utils.KEYS.auditLog, 'x'.repeat(1000));
    localStorage.setItem('nice-theme', 'nice');
    limit(5000);
    const c = ChatStore.createChat({ title: 'Kept' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'y'.repeat(2500) });
    expect(ChatStore.unsaved()).toBe(0);
    expect(saved().messages[c.id]).toHaveLength(1);
    expect(localStorage.getItem('nice-mcp-defs-u1-c1')).toBeNull();
    expect(localStorage.getItem('nice-theme')).toBe('nice');
    expect(said()).toEqual([]);
  });

  const warning = () => document.querySelector('#chat-save-warning');
  it('keeps one local warning until saved, and shows a fresh one on the next failure', () => {
    limit(3000);
    const c = ChatStore.createChat({ title: 'Long' });
    for (let i = 0; i < 4; i++) ChatStore.addMessage(c.id, { role: 'user', text: 'y'.repeat(1500) });
    expect(ChatStore.unsaved()).toBeTruthy();
    expect(ChatStore.messages(c.id)).toHaveLength(4);
    const first = warning();
    expect(first.querySelector('[data-export]').textContent).toBe('Export chats');
    expect(document.querySelectorAll('#chat-save-warning')).toHaveLength(1);
    expect(said()).toEqual([]); // no chat title or message in notification history
    ChatStore.deleteChat(c.id);
    expect(ChatStore.unsaved()).toBe(0);
    expect(warning()).toBeNull();
    const d = ChatStore.createChat({ title: 'Long again' });
    for (let i = 0; i < 3; i++) ChatStore.addMessage(d.id, { role: 'user', text: 'y'.repeat(1500) });
    expect(warning()).not.toBe(first);
    expect(warning().textContent).toContain('Long again');
  });

  it.each(['signed out', 'sync on', 'sync off'])('offers export and retry while %s', mode => {
    if (mode === 'signed out') State.set('user', null);
    globalThis.ChatSync = { enabled: () => mode === 'sync on' };
    limit(1200);
    ChatStore.addMessage(ChatStore.createChat({ title: 'a' }).id, { role: 'user', text: 'y'.repeat(1500) });
    expect(warning().querySelector('[role=alert]').textContent).toMatch(/Closing or reloading/);
    expect(warning().querySelector('[data-export]').textContent).toBe('Export chats');
    expect(warning().querySelector('[data-retry]').textContent).toBe('Retry now');
  });

  it('lets this account export even the messages added after the warning', async () => {
    const save = vi.spyOn(Utils, 'saveFile').mockResolvedValue(true);
    try {
      globalThis.ChatSync = { enabled: () => true };
      limit(1200);
      const c = ChatStore.createChat({ title: 'Offline' });
      ChatStore.addMessage(c.id, { role: 'user', text: 'y'.repeat(1500) });
      const exportButton = warning().querySelector('[data-export]');
      ChatStore.addMessage(c.id, { role: 'assistant', text: 'Latest answer' });
      exportButton.click();
      const blob = save.mock.calls[0][1];
      const text = await new Promise(resolve => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob); });
      const out = JSON.parse(JSON.parse(text).localStorage[KEY()]);
      expect(out.messages[c.id].map(m => m.text)).toEqual(['y'.repeat(1500), 'Latest answer']);
      State.set('user', { id: 'u2' });
      exportButton.click();
      expect(save).toHaveBeenCalledTimes(1);
    } finally { save.mockRestore(); }
  });

  it('gives an export the chats that did not fit', () => {
    const c = ChatStore.createChat({ title: 'Kept' });
    limit(1500);
    ChatStore.addMessage(c.id, { role: 'user', text: 'did not fit ' + 'y'.repeat(1500) });
    const t = ChatStore.createChat({ title: 'Temporary', temporary: true });
    const out = JSON.parse(ChatStore.exportRecord());
    expect(out.messages[c.id][0].text).toMatch(/^did not fit/);
    expect(out.chats.map(x => x.id)).not.toContain(t.id);
  });
});

describe('ChatStore and what was taken out', () => {
  it('leaves a mark only while the chats are synced, for the latest hundred', () => {
    const c = ChatStore.createChat({ title: 'x' });
    const drop = () => ChatStore.removeMessage(c.id, ChatStore.addMessage(c.id, { role: 'assistant', text: 'a' }).id);
    drop();
    expect(ChatStore.chat(c.id).set_at).toBeUndefined();
    globalThis.ChatSync = { enabled: () => true };
    for (let i = 0; i < 105; i++) drop();
    expect(Object.keys(ChatStore.chat(c.id).set_at)).toHaveLength(100);
  });
});

describe('ChatStore with little room left', () => {
  const nearly = () => {
    const c = ChatStore.createChat({ title: 'Many' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'y'.repeat(600000) });
    limit(1000000);
    ChatStore._sayNearlyFull();
  };

  it('warns once a week, before anything is lost', () => {
    nearly();
    expect(said()).toHaveLength(1);
    expect(said()[0]).toMatchObject({ title: 'Chats are almost out of room', type: 'warning', persistent: true, actionLabel: 'Open Settings' });
    again();
    ChatStore._sayNearlyFull();
    expect(said()).toHaveLength(1);
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 8 * 24 * 3600 * 1000);
    ChatStore._sayNearlyFull();
    Date.now.mockRestore();
    expect(said()).toHaveLength(2);
    // Trying the room leaves nothing behind.
    expect(Object.keys(JSON.parse(JSON.stringify(localStorage))).filter(k => k.includes('probe'))).toEqual([]);
  });

  it('says nothing with room to spare, few chats, or the chats in the account', () => {
    globalThis.ChatSync = { enabled: () => true };
    nearly();
    expect(said()).toEqual([]);
    delete globalThis.ChatSync;
    localStorage.setItem = real;
    ChatStore._sayNearlyFull();
    expect(said()).toEqual([]);
    localStorage.clear(); again();
    ChatStore.createChat({ title: 'One' });
    limit(1000);
    ChatStore._sayNearlyFull();
    expect(said()).toEqual([]);
  });
});

describe('ChatStore cuts text at a whole character', () => {
  const whole = (s) => s.isWellFormed();
  it('in titles, names, instructions, pages, code and output', () => {
    const upTo = (max) => 'a'.repeat(max - 1) + '😀 and more';
    const c = ChatStore.createChat({ title: upTo(ChatStore.TITLE_MAX) });
    expect(whole(ChatStore.chat(c.id).title)).toBe(true);
    expect(ChatStore.chat(c.id).title).toBe('a'.repeat(ChatStore.TITLE_MAX - 1));
    const p = ChatStore.createProject(upTo(ChatStore.NAME_MAX));
    expect(whole(p.name)).toBe(true);
    ChatStore.setProjectInstructions(p.id, upTo(ChatStore.INSTRUCTIONS_MAX));
    expect(whole(ChatStore.project(p.id).instructions)).toBe(true);
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: 'ok' });
    ChatStore.updateMessage(c.id, m.id, { pages: [{ url: 'https://example.com', title: 'x', text: upTo(6000) }], steps: [{ code: upTo(5000), output: upTo(3000) }] });
    expect(JSON.stringify(ChatStore.messages(c.id))).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
  });
});
