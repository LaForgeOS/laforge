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
 *     keeps nothing and sends no deletes.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/memory-store.js');
loadModule('lib/chat-sync.js');
loadModule('lib/data-io.js');

let rows, clock, writes, gate;
function server() {
  return {
    from: () => {
      const q = { filters: [], lim: 1e9 };
      const api = {
        select: () => api,
        order: () => api,
        limit: (n) => { q.lim = n; return api; },
        gte: (_, v) => { q.filters.push(r => r.updated_at >= v); return api; },
        gt: (_, v) => { q.filters.push(r => r.updated_at > v); return api; },
        then: (ok, bad) => (gate ? gate() : Promise.resolve()).then(() => ({ data: [...rows.values()].filter(r => q.filters.every(f => f(r))).sort((a, b) => a.updated_at.localeCompare(b.updated_at)).slice(0, q.lim).map(r => JSON.parse(JSON.stringify(r))), error: null })).then(ok, bad),
        upsert: (list) => ({
          select: async () => {
            const out = list.map(r => {
              clock += 1000;
              const row = { ...JSON.parse(JSON.stringify(r)), updated_at: new Date(clock).toISOString() };
              rows.set(r.kind + ':' + r.item_id, row);
              writes.push(r.kind + ':' + r.item_id + (r.deleted ? ' (deleted)' : ''));
              return { kind: r.kind, item_id: r.item_id, updated_at: row.updated_at };
            });
            return { data: out, error: null };
          },
        }),
      };
      return api;
    },
  };
}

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
async function imported(text) {
  globalThis.Confirm = { ask: async () => true };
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
  rows = new Map(); clock = Date.parse('2026-12-09T12:00:00Z'); writes = []; gate = null;
  localStorage.clear();
  globalThis.SB = { client: server(), isOnline: () => true };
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
    expect(rows.get('chat:' + lost.id).deleted).toBe(true);

    await imported(file);
    restart();
    expect(ChatStore.chat(lost.id)).toBeTruthy();
    writes = [];
    await ChatSync.sync();
    await ChatSync.sync();
    // Nothing is sent as deleted, and the restored chat is in the account again.
    expect(writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(rows.get('chat:' + lost.id).deleted).toBe(false);
    expect(texts(lost.id)).toEqual(['hello']);
    // What the account had since the file is still there, and here.
    expect(texts(grown.id)).toEqual(['before the file', 'after the file']);
    expect(rows.get('chat:' + grown.id).data.messages).toHaveLength(2);
    expect(texts(made.id)).toEqual(['new']);
    expect(rows.get('chat:' + made.id).deleted).toBe(false);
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
    writes = [];
    expect(await ChatSync.sync()).toBe(false);
    expect(writes).toEqual([]);
  });

  it('keeps nothing of a round that was on its way when the file came in', async () => {
    const kept = ChatStore.createChat({ title: 'In the file' });
    await ChatSync.sync();
    const file = await exported();
    const made = ChatStore.createChat({ title: 'Made since' });
    ChatStore.addMessage(made.id, { role: 'user', text: 'new' });
    await ChatSync.sync();

    let release;
    gate = () => new Promise(r => { release = r; });
    const round = ChatSync.sync();
    await Promise.resolve();
    await imported(file);
    gate = null; release();
    expect(await round).toBe(false);
    restart();
    writes = [];
    await ChatSync.sync();
    expect(writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(rows.get('chat:' + made.id).deleted).toBe(false);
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
    gate = () => new Promise(r => { release = r; });
    const round = ChatSync.sync();
    await Promise.resolve();
    // The other tab: the file's chats, and a sync record started afresh.
    // This tab hears of the chats through the storage event.
    localStorage.setItem(Utils.KEYS.chats('u1'), before);
    localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ pulled: null, items: {}, on: true, born: 'other-tab' }));
    ChatStore._reset();
    gate = null; release();
    writes = [];
    expect(await round).toBe(false);
    expect(writes).toEqual([]);
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.chatSync('u1'))).born).toBe('other-tab');
    await ChatSync.sync();
    expect(writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(texts(made.id)).toEqual(['new']);
    expect(ChatStore.chat(kept.id)).toBeTruthy();
  });
});
