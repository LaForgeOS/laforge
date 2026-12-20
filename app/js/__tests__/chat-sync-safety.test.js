/**
 * Synced chats when something goes wrong on the device: ChatSync
 * (lib/chat-sync.js) with the real ChatStore and MemoryStore, through a
 * stand-in for chat_sync_items. Pinned:
 *   - a device whose storage is full never records as synced what a reload
 *     would lose, so after a restart it takes its chats back from the
 *     account instead of deleting them or sending older copies over them,
 *   - while storage stays full it goes on syncing, without sending a chat again,
 *   - a round keeps nothing once the unsaved chats it counted on left memory,
 *     also when they came and went while it ran,
 *   - a read that lands after sign-out, or after another account signed in,
 *     is dropped: one account's chats never reach another's record,
 *   - a row the table refuses holds up only itself, and is not sent again
 *     until it changes,
 *   - notes that could not be written are not sent over the account's.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/memory-store.js');
loadModule('lib/chat-sync.js');

// The table: each write stamped later than the last. `gate` holds a read
// until it is let go, and `hold` a write; `refuse` names the rows the table
// turns away, as its size check does (a whole request fails when one of
// its rows does).
let rows, clock, writes, requests, gate, hold, refuse;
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
            if (hold) await hold();
            requests.push(list.map(r => r.kind + ':' + r.item_id));
            if (refuse && list.some(refuse)) return { data: null, error: { code: '23514', message: 'new row violates check constraint' } };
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

// Two devices: each its own browser storage, one account. Going to a
// device is also a restart of it: nothing in memory comes along.
const devices = { a: {}, b: {} };
function on(name) {
  const keep = {};
  for (let i = 0; i < localStorage.length; i++) keep[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
  if (devices.current) devices[devices.current] = keep;
  localStorage.clear();
  for (const [k, v] of Object.entries(devices[name])) localStorage.setItem(k, v);
  if (!Object.keys(devices[name]).length) localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ pulled: null, items: {}, on: true }));
  devices.current = name;
  ChatStore._reset();
  ChatSync._reset();
}

// Storage with no room left for one key (the big chats record), as a full
// browser has: smaller keys can still be written.
let _setItem = null;
function fullFor(key) {
  _setItem = localStorage.setItem;
  const real = _setItem;
  localStorage.setItem = function (k, v) {
    if (k === key) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
    return real.call(localStorage, k, v);
  };
}
function roomAgain() { if (_setItem) { localStorage.setItem = _setItem; _setItem = null; } }

beforeEach(() => {
  rows = new Map(); clock = Date.parse('2026-12-09T12:00:00Z'); writes = []; requests = []; gate = null; hold = null; refuse = null;
  devices.a = {}; devices.b = {}; devices.current = null;
  localStorage.clear();
  globalThis.SB = { client: server(), isOnline: () => true };
  State.set('user', { id: 'u1' });
  on('a');
});
afterEach(() => { roomAgain(); });

const texts = (id) => ChatStore.messages(id).map(m => m.text);
const sent = (key) => rows.get(key);
// Holds the next write on its way: `reached` settles when the round gets
// to it, and `go()` lets it through.
function heldWrite() {
  let go;
  const reached = new Promise(at => { hold = () => new Promise(r => { go = r; at(); }); });
  return { reached, go: () => { hold = null; go(); } };
}

describe('ChatSync on a device whose storage is full', () => {
  it('takes back, after a restart, the chats it sent but could not save', async () => {
    const old = ChatStore.createChat({ title: 'Old chat' });
    ChatStore.addMessage(old.id, { role: 'user', text: 'one' });
    await ChatSync.sync();

    fullFor(Utils.KEYS.chats('u1'));
    const x = ChatStore.createChat({ title: 'Made while full' });
    ChatStore.addMessage(x.id, { role: 'user', text: 'important' });
    ChatStore.addMessage(old.id, { role: 'user', text: 'two' });
    expect(ChatStore.unsaved()).toBeTruthy();
    await ChatSync.sync();
    expect(sent('chat:' + x.id).deleted).toBe(false);
    expect(sent('chat:' + old.id).data.messages).toHaveLength(2);
    roomAgain();

    // A restart: the saved record has neither the new chat nor the new message.
    on('a');
    expect(ChatStore.chat(x.id)).toBeNull();
    expect(texts(old.id)).toEqual(['one']);
    writes = [];
    await ChatSync.sync();
    expect(writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(sent('chat:' + x.id).deleted).toBe(false);
    expect(sent('chat:' + old.id).data.messages).toHaveLength(2);
    // Both are back on the device, from the account.
    expect(texts(x.id)).toEqual(['important']);
    expect(texts(old.id)).toEqual(['one', 'two']);
    expect(ChatStore.unsaved()).toBe(0);
  });

  it('does not delete, after a restart, a chat it read from another device but could not save', async () => {
    on('b');
    await ChatSync.sync();
    on('a');
    const c = ChatStore.createChat({ title: 'Made on A' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'important' });
    await ChatSync.sync();

    on('b');
    fullFor(Utils.KEYS.chats('u1'));
    await ChatSync.sync();
    expect(ChatStore.chat(c.id)).toBeTruthy(); // in memory only
    roomAgain();
    on('b'); // restart
    expect(ChatStore.chat(c.id)).toBeNull();
    await ChatSync.sync();
    expect(sent('chat:' + c.id).deleted).toBe(false);
    expect(texts(c.id)).toEqual(['important']);

    on('a');
    await ChatSync.sync();
    expect(texts(c.id)).toEqual(['important']);
  });

  it('does not send its older copy, after a restart, over messages it read but could not save', async () => {
    const c = ChatStore.createChat({ title: 'Shared' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'first' });
    await ChatSync.sync();
    on('b');
    await ChatSync.sync();
    on('a');
    ChatStore.addMessage(c.id, { role: 'user', text: 'second, on A' });
    await ChatSync.sync();

    on('b');
    fullFor(Utils.KEYS.chats('u1'));
    await ChatSync.sync();
    expect(texts(c.id)).toEqual(['first', 'second, on A']);
    roomAgain();
    on('b'); // restart
    expect(texts(c.id)).toEqual(['first']);
    await ChatSync.sync();
    expect(sent('chat:' + c.id).data.messages).toHaveLength(2);
    expect(texts(c.id)).toEqual(['first', 'second, on A']);

    on('a');
    await ChatSync.sync();
    expect(texts(c.id)).toEqual(['first', 'second, on A']);
  });

  it('goes on syncing while full, and sends each change once', async () => {
    fullFor(Utils.KEYS.chats('u1'));
    const c = ChatStore.createChat({ title: 'While full' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'one' });
    await ChatSync.sync();
    expect(writes).toEqual(['chat:' + c.id]);
    // Nothing changed: nothing is sent again, and nothing read again as new.
    await ChatSync.sync();
    await ChatSync.sync();
    expect(writes).toEqual(['chat:' + c.id]);
    ChatStore.addMessage(c.id, { role: 'assistant', text: 'two' });
    await ChatSync.sync();
    expect(writes).toEqual(['chat:' + c.id, 'chat:' + c.id]);
    expect(sent('chat:' + c.id).data.messages).toHaveLength(2);
    // What the device has saved of its sync still matches its saved chats: none.
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.chatSync('u1'))).items).toEqual({});
  });

  it('forgets what it held in memory once another tab\'s chats replace this tab\'s', async () => {
    const kept = ChatStore.createChat({ title: 'Saved' });
    await ChatSync.sync();
    fullFor(Utils.KEYS.chats('u1'));
    const x = ChatStore.createChat({ title: 'Unsaved' });
    ChatStore.addMessage(x.id, { role: 'user', text: 'important' });
    await ChatSync.sync();
    expect(sent('chat:' + x.id).deleted).toBe(false);
    // Another tab saves its chats: this tab reads them, and its unsaved chat
    // is gone from memory. Then one more change here cannot be saved.
    ChatStore._reset();
    ChatStore.renameChat(kept.id, 'Saved, renamed');
    expect(ChatStore.chat(x.id)).toBeNull();
    writes = [];
    await ChatSync.sync();
    expect(writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(sent('chat:' + x.id).deleted).toBe(false);
    expect(texts(x.id)).toEqual(['important']);
  });

  it('keeps nothing of a round whose unsaved message came and left memory while it ran', async () => {
    const c = ChatStore.createChat({ title: 'Shared' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'one' });
    await ChatSync.sync();
    // The read is on its way when storage fills: a message cannot be saved.
    let read;
    gate = () => new Promise(r => { read = r; });
    const write = heldWrite();
    const round = ChatSync.sync();
    await Promise.resolve();
    fullFor(Utils.KEYS.chats('u1'));
    ChatStore.addMessage(c.id, { role: 'user', text: 'two, unsaved' });
    expect(ChatStore.unsaved()).toBeTruthy();
    gate = null; read();
    // The write is on its way when another tab saves its chats: this tab
    // reads them, and its unsaved message is gone from memory.
    await write.reached;
    roomAgain();
    ChatStore._reset();
    expect(texts(c.id)).toEqual(['one']);
    write.go();
    await round;
    expect(sent('chat:' + c.id).data.messages).toHaveLength(2);
    // The message is taken back from the account, not written over with
    // the older saved copy.
    writes = [];
    await ChatSync.sync();
    expect(writes).toEqual([]);
    expect(sent('chat:' + c.id).data.messages).toHaveLength(2);
    expect(texts(c.id)).toEqual(['one', 'two, unsaved']);
  });

  it('does not delete a chat it read but could not save, once that chat left memory while the round ran', async () => {
    on('b');
    await ChatSync.sync();
    on('a');
    const c = ChatStore.createChat({ title: 'Made on A' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'important' });
    await ChatSync.sync();

    // B has a chat of its own to send, and no room for the one it reads.
    on('b');
    const mine = ChatStore.createChat({ title: 'Made on B' });
    fullFor(Utils.KEYS.chats('u1'));
    const write = heldWrite();
    const round = ChatSync.sync();
    await write.reached;
    expect(ChatStore.chat(c.id)).toBeTruthy(); // in memory only
    // Another tab saves its chats while B's own chat is on its way.
    roomAgain();
    ChatStore._reset();
    expect(ChatStore.chat(c.id)).toBeNull();
    write.go();
    await round;
    writes = [];
    await ChatSync.sync();
    expect(writes.filter(w => w.includes('(deleted)'))).toEqual([]);
    expect(sent('chat:' + c.id).deleted).toBe(false);
    expect(texts(c.id)).toEqual(['important']);
    expect(ChatStore.chat(mine.id)).toBeTruthy();
  });
});

describe('ChatSync when the account changes during a read', () => {
  const held = () => { let release; gate = () => new Promise(r => { release = r; }); return () => { gate = null; release(); }; };

  beforeEach(async () => {
    const c = ChatStore.createChat({ title: 'Private to u1' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'secret' });
    MemoryStore.add('A private note');
    await ChatSync.sync();
    on('b'); // a second device of the account, not yet synced
  });

  it('drops a read that lands after sign-out', async () => {
    const release = held();
    const round = ChatSync.sync();
    await Promise.resolve();
    State.set('user', null);
    release();
    expect(await round).toBe(false);
    expect(localStorage.getItem(Utils.KEYS.chats(null))).toBeNull();
    expect(localStorage.getItem(Utils.KEYS.memory(null))).toBeNull();
    expect(ChatStore.chats()).toEqual([]);
    expect(MemoryStore.list()).toEqual([]);
  });

  it('drops a read that lands after another account signed in', async () => {
    localStorage.setItem(Utils.KEYS.chatSync('u2'), JSON.stringify({ pulled: null, items: {}, on: true }));
    const release = held();
    const round = ChatSync.sync();
    await Promise.resolve();
    State.set('user', { id: 'u2' });
    release();
    expect(await round).toBe(false);
    expect(localStorage.getItem(Utils.KEYS.chats('u2'))).toBeNull();
    expect(ChatStore.syncItems()).toEqual([]);
    expect(MemoryStore.list()).toEqual([]);
    // And the first account's own record is as it was: not yet synced here.
    State.set('user', { id: 'u1' });
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.chatSync('u1'))).items).toEqual({});
  });
});

describe('ChatSync and a row the table refuses', () => {
  it('sends the other chats, and the refused one once until it changes', async () => {
    const big = ChatStore.createChat({ title: 'Too big for a row' });
    ChatStore.addMessage(big.id, { role: 'user', text: 'long' });
    const small = ChatStore.createChat({ title: 'Small' });
    ChatStore.addMessage(small.id, { role: 'user', text: 'short' });
    refuse = (r) => r.item_id === big.id;
    await ChatSync.sync();
    expect(writes).toEqual(['chat:' + small.id]);
    // The next rounds do not send the refused chat again as it is...
    const before = requests.length;
    await ChatSync.sync();
    await ChatSync.sync();
    expect(requests.length).toBe(before);
    // ...and later chats still go.
    const later = ChatStore.createChat({ title: 'Later' });
    await ChatSync.sync();
    expect(writes).toEqual(['chat:' + small.id, 'chat:' + later.id]);
    // Changed (made smaller, say), it is tried again.
    refuse = null;
    ChatStore.renameChat(big.id, 'Now it fits');
    await ChatSync.sync();
    expect(writes).toContain('chat:' + big.id);
  });

  it('measures a row in bytes, as the table does', async () => {
    // 1,700,000 three-byte characters: under the limit counted in
    // characters, over it in bytes. Never sent; the next chat is.
    const big = ChatStore.createChat({ title: 'Emoji' });
    ChatStore.addMessage(big.id, { role: 'user', text: '世'.repeat(1700000) });
    const small = ChatStore.createChat({ title: 'Small' });
    await ChatSync.sync();
    expect(requests.flat()).toEqual(['chat:' + small.id]);
  });

  it('stops the round on any other failure, as before', async () => {
    ChatStore.createChat({ title: 'One' });
    ChatStore.createChat({ title: 'Two' });
    const real = SB.client.from;
    let calls = 0;
    SB.client.from = () => { const api = real(); api.upsert = () => ({ select: async () => { calls++; return { data: null, error: { message: 'Failed to fetch' } }; } }); return api; };
    expect(await ChatSync.sync()).toBe(false);
    expect(calls).toBe(1);
  });
});

describe('ChatSync and notes that could not be written', () => {
  it('does not send this device\'s notes over the account\'s', async () => {
    MemoryStore.add('From A, first');
    await ChatSync.sync();
    on('b');
    await ChatSync.sync();
    MemoryStore.add('From B');
    on('a');
    MemoryStore.add('From A, second');
    await ChatSync.sync();
    // B changed its notes too, so it merges; but the merged notes cannot be written.
    on('b');
    fullFor(Utils.KEYS.memory('u1'));
    writes = [];
    await ChatSync.sync();
    expect(writes).toEqual([]);
    expect(sent('memory:notes').data.items.map(x => x.text)).toEqual(['From A, first', 'From A, second']);
    await ChatSync.sync();
    expect(writes).toEqual([]);
    // With room again the merge is made, and all three are kept.
    roomAgain();
    await ChatSync.sync();
    expect(MemoryStore.list().map(x => x.text).sort()).toEqual(['From A, first', 'From A, second', 'From B']);
    expect(sent('memory:notes').data.items.map(x => x.text).sort()).toEqual(['From A, first', 'From A, second', 'From B']);
  });
});
