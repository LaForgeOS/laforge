/**
 * A backup imported on a device that syncs its chats: DataIO (lib/data-io.js)
 * with the real ChatStore and ChatSync, through a stand-in for
 * chat_sync_items. Pinned:
 *   - a chat brought back from a file stays back, on the device and in the
 *     account, after the next sync,
 *   - a chat made after the file was written is not deleted by importing it,
 *   - a file never turns sync on, and never brings its own record of what
 *     was synced,
 *   - a round on its way when the file is imported, in this tab or another,
 *     keeps nothing and sends no deletes,
 *   - the file's memory notes join the ones here instead of replacing them.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { syncTable } from './helpers/sync-table.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/memory-store.js');
loadModule('lib/chat-sync.js');
loadModule('lib/data-io.js');

const table = syncTable();

async function exported() {
  let blob = null;
  globalThis.URL.createObjectURL = vi.fn((b) => { blob = b; return 'blob:test'; });
  globalThis.URL.revokeObjectURL = vi.fn();
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {};
  try { DataIO.exportData(); } finally { HTMLAnchorElement.prototype.click = click; }
  return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(blob); });
}

// Imports the file's text; the reload it ends with is a restart of the page.
async function imported(text, seen = () => {}) {
  globalThis.Confirm = { ask: async (o) => { seen(o); return true; } };
  const reload = DataIO._reload;
  let reloaded = false;
  DataIO._reload = () => { reloaded = true; };
  try {
    DataIO.importData(new File([text], 'x.json', { type: 'application/json' }));
    for (let i = 0; i < 100 && !reloaded; i++) await new Promise(r => setTimeout(r, 5));
  } finally { DataIO._reload = reload; }
  expect(reloaded).toBe(true);
}
const restart = () => { ChatStore._reset(); ChatSync._reset(); };

beforeEach(() => {
  table.reset();
  localStorage.clear();
  globalThis.SB = { client: table.client, isOnline: () => true };
  State.set('user', { id: 'u1' });
  localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ pulled: null, items: {}, on: true }));
  restart();
});

const texts = (id) => ChatStore.messages(id).map(m => m.text);

describe('DataIO on a device that syncs its chats', () => {
  it('keeps a restored chat after the next sync, and deletes none made since the file', async () => {
    const lost = ChatStore.createChat({ title: 'Deleted by mistake' });
    ChatStore.addMessage(lost.id, { role: 'user', text: 'hello' });
    const grown = ChatStore.createChat({ title: 'Goes on' });
    ChatStore.addMessage(grown.id, { role: 'user', text: 'before the file' });
    await ChatSync.sync();
    const file = await exported();
    expect(Object.keys(JSON.parse(file).localStorage)).not.toContain(Utils.KEYS.chatSync('u1'));

    // After the file: one chat deleted, one gains a message, one is new.
    ChatStore.deleteChat(lost.id);
    ChatStore.addMessage(grown.id, { role: 'assistant', text: 'after the file' });
    const made = ChatStore.createChat({ title: 'Made since' });
    ChatStore.addMessage(made.id, { role: 'user', text: 'new' });
    await ChatSync.sync();
    expect(table.rows.get('chat:' + lost.id).deleted).toBe(true);

    await imported(file);
    restart();
    expect(ChatStore.chat(lost.id)).toBeTruthy();
    table.writes = [];
    await ChatSync.sync();
    await ChatSync.sync();
    // Nothing is sent as deleted, and the restored chat is in the account again.
    expect(table.writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(table.rows.get('chat:' + lost.id).deleted).toBe(false);
    expect(texts(lost.id)).toEqual(['hello']);
    // What the account had since the file is still there, and here.
    expect(texts(grown.id)).toEqual(['before the file', 'after the file']);
    expect(table.rows.get('chat:' + grown.id).data.messages).toHaveLength(2);
    expect(texts(made.id)).toEqual(['new']);
    expect(table.rows.get('chat:' + made.id).deleted).toBe(false);
  });

  it('never turns sync on from a file', async () => {
    ChatStore.createChat({ title: 'One' });
    await ChatSync.sync();
    const file = JSON.parse(await exported());
    // A file from before this fix, or a made-up one, with a sync record in it.
    file.localStorage[Utils.KEYS.chatSync('u1')] = JSON.stringify({ pulled: '2026-12-09T12:00:01.000Z', items: { 'chat:gone': { hash: 'x', at: 'y' } }, on: true });
    ChatSync.setEnabled(false);
    expect(ChatSync.enabled()).toBe(false);
    await imported(JSON.stringify(file));
    restart();
    expect(ChatSync.enabled()).toBe(false);
    table.writes = [];
    expect(await ChatSync.sync()).toBe(false);
    expect(table.writes).toEqual([]);
  });

  it('keeps nothing of a round that was on its way when the file came in', async () => {
    const kept = ChatStore.createChat({ title: 'In the file' });
    await ChatSync.sync();
    const file = await exported();
    const made = ChatStore.createChat({ title: 'Made since' });
    ChatStore.addMessage(made.id, { role: 'user', text: 'new' });
    await ChatSync.sync();

    let release;
    table.gate = () => new Promise(r => { release = r; });
    const round = ChatSync.sync();
    await Promise.resolve();
    await imported(file);
    table.gate = null; release();
    expect(await round).toBe(false);
    restart();
    table.writes = [];
    await ChatSync.sync();
    expect(table.writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(table.rows.get('chat:' + made.id).deleted).toBe(false);
    expect(texts(made.id)).toEqual(['new']);
    expect(ChatStore.chat(kept.id)).toBeTruthy();
  });

  it('keeps nothing of a round on its way when another tab imports a file', async () => {
    const kept = ChatStore.createChat({ title: 'In the file' });
    await ChatSync.sync();
    const before = localStorage.getItem(Utils.KEYS.chats('u1'));
    const made = ChatStore.createChat({ title: 'Made since' });
    ChatStore.addMessage(made.id, { role: 'user', text: 'new' });
    await ChatSync.sync();

    let release;
    table.gate = () => new Promise(r => { release = r; });
    const round = ChatSync.sync();
    await Promise.resolve();
    // The other tab: the file's chats, and a sync record started afresh.
    // This tab hears of the chats through the storage event.
    localStorage.setItem(Utils.KEYS.chats('u1'), before);
    localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ pulled: null, items: {}, on: true, born: 'other-tab' }));
    ChatStore._reset();
    table.gate = null; release();
    table.writes = [];
    expect(await round).toBe(false);
    expect(table.writes).toEqual([]);
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.chatSync('u1'))).born).toBe('other-tab');
    await ChatSync.sync();
    expect(table.writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(texts(made.id)).toEqual(['new']);
    expect(ChatStore.chat(kept.id)).toBeTruthy();
  });

  it('adds the notes in the file to the ones here, and a note deleted since is back for good', async () => {
    const lost = MemoryStore.add('My shop is in Leeds').item;
    const changed = MemoryStore.add('I write in UK English').item;
    await ChatSync.sync();
    const file = await exported();
    MemoryStore.remove(lost.id);
    MemoryStore.update(changed.id, 'I write in US English');
    MemoryStore.add('Made since');
    MemoryStore.setEnabled(false);
    await ChatSync.sync();

    await imported(file);
    restart();
    const notes = () => MemoryStore.list().map(x => x.text).sort();
    const all = ['I write in US English', 'Made since', 'My shop is in Leeds'];
    expect(notes()).toEqual(all);
    expect(MemoryStore.enabled()).toBe(false);
    await ChatSync.sync();
    await ChatSync.sync();
    expect(notes()).toEqual(all);
    expect(table.rows.get('memory:notes').data.items.map(x => x.text).sort()).toEqual(all);
    // The same file again adds nothing.
    await imported(file);
    expect(notes()).toEqual(all);
  });

  it('takes the notes and the switch from the file on a device with none', async () => {
    MemoryStore.add('My shop is in Leeds');
    MemoryStore.setEnabled(false);
    const file = await exported();
    localStorage.removeItem(Utils.KEYS.memory('u1'));
    await imported(file);
    expect(MemoryStore.list().map(x => x.text)).toEqual(['My shop is in Leeds']);
    expect(MemoryStore.enabled()).toBe(false);
  });

  it('says how many notes there is no room for', async () => {
    for (let i = 0; i < 3; i++) MemoryStore.add('From the file ' + i);
    const file = await exported();
    localStorage.removeItem(Utils.KEYS.memory('u1'));
    for (let i = 0; i < MemoryStore.MAX_ITEMS - 1; i++) MemoryStore.add('Here ' + i);
    let asked = '';
    await imported(file, (o) => { asked = o.message; });
    expect(asked).toContain("the file's memory notes are added to yours. 2 are left out: there is room for 50.");
    expect(MemoryStore.list()).toHaveLength(50);
    expect(MemoryStore.list().at(-1).text).toBe('From the file 0');
  });

  it('puts the chats that did not fit in the browser in the file, and no tool lists', async () => {
    const c = ChatStore.createChat({ title: 'Kept' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'fits' });
    localStorage.setItem('nice-mcp-defs-u1-c1', '{}');
    const real = localStorage.setItem;
    localStorage.setItem = () => { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; };
    let file;
    try {
      ChatStore.addMessage(c.id, { role: 'assistant', text: 'does not fit' });
      expect(ChatStore.unsaved()).toBeTruthy();
      file = JSON.parse(await exported()).localStorage;
    } finally { localStorage.setItem = real; }
    expect(JSON.parse(file[Utils.KEYS.chats('u1')]).messages[c.id].map(m => m.text)).toEqual(['fits', 'does not fit']);
    expect(Object.keys(file).filter(k => k.startsWith('nice-mcp-defs-'))).toEqual([]);
  });
});
