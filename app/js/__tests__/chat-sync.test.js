/**
 * Synced chats: ChatSync (lib/chat-sync.js) between two devices of one
 * account, through a stand-in for chat_sync_items that stamps each write
 * with its own clock, as the database does. Pinned:
 *   - a device's projects and chats reach the other, and changes come back,
 *   - an item synced once isn't sent again until it changes,
 *   - messages added on both devices to one chat are all kept,
 *   - a delete reaches the other device,
 *   - the conductor's conversation is one on both, whatever its id on each,
 *   - a reply still being written waits, and signed out nothing is sent,
 *   - it is off until turned on (Settings › Chats), and off sends nothing.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/chat-sync.js');

// The table: rows by user, kind and item, each write stamped later than the last.
let rows, clock, writes;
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
        then: (ok, bad) => Promise.resolve({ data: [...rows.values()].filter(r => q.filters.every(f => f(r))).sort((a, b) => a.updated_at.localeCompare(b.updated_at)).slice(0, q.lim).map(r => JSON.parse(JSON.stringify(r))), error: null }).then(ok, bad),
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

// Two devices: each its own browser storage, one account.
const devices = { a: {}, b: {} };
function on(name) {
  const keep = {};
  for (let i = 0; i < localStorage.length; i++) keep[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
  const other = name === 'a' ? 'b' : 'a';
  if (devices.current === other) devices[other] = keep;
  localStorage.clear();
  for (const [k, v] of Object.entries(devices[name])) localStorage.setItem(k, v);
  // Each device has sync turned on, unless a test says otherwise.
  if (!Object.keys(devices[name]).length && devices.syncOn) localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ pulled: null, items: {}, on: true }));
  devices.current = name;
  ChatStore._reset();
}

beforeEach(() => {
  rows = new Map(); clock = Date.parse('2026-12-09T12:00:00Z'); writes = [];
  devices.a = {}; devices.b = {}; devices.current = null; devices.syncOn = true;
  localStorage.clear();
  globalThis.SB = { client: server(), isOnline: () => true };
  State.set('user', { id: 'u1' });
  on('a');
});

describe('ChatSync', () => {
  it('is off until turned on, and sends nothing while off', async () => {
    localStorage.removeItem(Utils.KEYS.chatSync('u1'));
    ChatStore.createChat({});
    expect(ChatSync.enabled()).toBe(false);
    expect(await ChatSync.sync()).toBe(false);
    expect(writes).toEqual([]);
    ChatSync.setEnabled(true);
    expect(ChatSync.enabled()).toBe(true);
    await ChatSync.sync();
    expect(writes).toHaveLength(1);
    // Off forgets what was synced, and sends nothing.
    ChatSync.setEnabled(false);
    ChatStore.createChat({});
    expect(await ChatSync.sync()).toBe(false);
    expect(writes).toHaveLength(1);
  });

  it('takes a device\'s projects and chats to the other, and its changes back', async () => {
    const p = ChatStore.createProject('Shop');
    const c = ChatStore.createChat({ projectId: p.id, model: 'gemini-2-5-flash' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'Price list?' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: 'Here it is.' });
    expect(await ChatSync.sync()).toBe(true);
    expect(writes.sort()).toEqual(['chat:' + c.id, 'project:' + p.id]);

    on('b');
    await ChatSync.sync();
    expect(ChatStore.projects().map(x => x.name)).toEqual(['Shop']);
    expect(ChatStore.chats(p.id).map(x => x.id)).toEqual([c.id]);
    expect(ChatStore.messages(c.id).map(m => m.text)).toEqual(['Price list?', 'Here it is.']);
    // Taken as it came: nothing goes back.
    expect(writes).toHaveLength(2);
    ChatStore.renameChat(c.id, 'Prices');
    await ChatSync.sync();
    expect(writes).toHaveLength(3);

    on('a');
    await ChatSync.sync();
    expect(ChatStore.chat(c.id).title).toBe('Prices');
    // Nothing changed here since: nothing sent.
    await ChatSync.sync();
    expect(writes).toHaveLength(3);
  });

  it('keeps the messages both devices added to one chat', async () => {
    const c = ChatStore.createChat({});
    ChatStore.addMessage(c.id, { role: 'user', text: 'One' });
    await ChatSync.sync();
    on('b');
    await ChatSync.sync();
    ChatStore.addMessage(c.id, { role: 'user', text: 'From B' });
    on('a');
    ChatStore.addMessage(c.id, { role: 'user', text: 'From A' });
    on('b');
    await ChatSync.sync();
    on('a');
    await ChatSync.sync();
    expect(ChatStore.messages(c.id).map(m => m.text)).toEqual(['One', 'From B', 'From A']);
    on('b');
    await ChatSync.sync();
    expect(ChatStore.messages(c.id).map(m => m.text)).toEqual(['One', 'From B', 'From A']);
  });

  it('takes a delete to the other device', async () => {
    const c = ChatStore.createChat({});
    ChatStore.addMessage(c.id, { role: 'user', text: 'Hi' });
    await ChatSync.sync();
    on('b');
    await ChatSync.sync();
    expect(ChatStore.chat(c.id)).toBeTruthy();
    ChatStore.deleteChat(c.id);
    await ChatSync.sync();
    expect(writes).toContain('chat:' + c.id + ' (deleted)');
    on('a');
    await ChatSync.sync();
    expect(ChatStore.chat(c.id)).toBeNull();
  });

  it('keeps one conversation with the conductor across devices', async () => {
    const mine = ChatStore.conductorChat(true);
    ChatStore.addMessage(mine.id, { role: 'user', text: 'Hello NICE' });
    on('b');
    const theirs = ChatStore.conductorChat(true);
    expect(theirs.id).not.toBe(mine.id);
    on('a');
    await ChatSync.sync();
    on('b');
    await ChatSync.sync();
    expect(ChatStore.conductorChat(false).id).toBe(theirs.id);
    expect(ChatStore.messages(theirs.id).map(m => m.text)).toEqual(['Hello NICE']);
    // B had one of its own, never synced: merged and sent back once, then settled.
    expect(writes).toEqual(['chat:conductor', 'chat:conductor']);
    on('a');
    await ChatSync.sync();
    expect(ChatStore.conductorChat(false).id).toBe(mine.id);
    expect(ChatStore.messages(mine.id).map(m => m.text)).toEqual(['Hello NICE']);
    on('b');
    await ChatSync.sync();
    expect(writes).toHaveLength(2);
  });

  it('waits for a reply being written, and sends nothing signed out', async () => {
    const c = ChatStore.createChat({});
    ChatStore.addMessage(c.id, { role: 'user', text: 'Hi' });
    const reply = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    await ChatSync.sync();
    expect(writes).toEqual([]);
    ChatStore.updateMessage(c.id, reply.id, { status: null, text: 'Hello' });
    await ChatSync.sync();
    expect(writes).toEqual(['chat:' + c.id]);
    State.set('user', null);
    ChatStore.createChat({});
    expect(await ChatSync.sync()).toBe(false);
    expect(writes).toHaveLength(1);
  });

  it('takes memory notes to the other device, and keeps notes both added', async () => {
    loadModule('lib/memory-store.js');
    MemoryStore.add('Writes in UK English');
    await ChatSync.sync();
    expect(writes).toEqual(['memory:notes']);
    on('b');
    await ChatSync.sync();
    expect(MemoryStore.list().map(x => x.text)).toEqual(['Writes in UK English']);
    expect(writes).toHaveLength(1);
    MemoryStore.add('Has a shop in Leeds', 'nice');
    on('a');
    MemoryStore.add('Prices in pounds');
    on('b');
    await ChatSync.sync();
    on('a');
    await ChatSync.sync();
    expect(MemoryStore.list().map(x => x.text).sort()).toEqual(['Has a shop in Leeds', 'Prices in pounds', 'Writes in UK English']);
    on('b');
    await ChatSync.sync();
    expect(MemoryStore.list().map(x => x.text).sort()).toEqual(['Has a shop in Leeds', 'Prices in pounds', 'Writes in UK English']);
  });

  it('still syncs chats when the table turns the notes away', async () => {
    const real = globalThis.SB.client;
    globalThis.SB.client = { from: () => {
      const api = real.from();
      const upsert = api.upsert;
      api.upsert = (list) => list.some(r => r.kind === 'memory')
        ? { select: async () => ({ data: null, error: { message: 'violates check constraint "chat_sync_items_kind_check"' } }) }
        : upsert(list);
      return api;
    } };
    MemoryStore.add('Writes in UK English');
    const c = ChatStore.createChat({});
    expect(await ChatSync.sync()).toBe(true);
    expect(writes).toEqual(['chat:' + c.id]);
    globalThis.SB.client = real;
    await ChatSync.sync();
    expect(writes).toEqual(['chat:' + c.id, 'memory:notes']);
  });
  describe('asking a new device once', () => {
    const prompt = () => document.querySelector('.chat-sync-ask');
    const button = (name) => [...prompt().querySelectorAll('button')].find(b => b.textContent.trim() === name);
    beforeEach(() => { document.body.innerHTML = ''; });

    it('asks a device with sync off when the account syncs elsewhere, and Sync turns it on and merges', async () => {
      const c = ChatStore.createChat({});
      await ChatSync.sync();
      devices.syncOn = false;
      on('b');
      expect(ChatSync.enabled()).toBe(false);
      expect(await ChatSync.offerOnce()).toBe(true);
      expect(prompt().textContent).toContain('Sync your chats to this device?');
      button('Sync').click();
      expect(prompt()).toBeNull();
      expect(ChatSync.enabled()).toBe(true);
      await ChatSync.sync();
      expect(ChatStore.chat(c.id)).toBeTruthy();
    });

    it('does not ask again after Not now, and the Settings switch still works', async () => {
      ChatStore.createChat({});
      await ChatSync.sync();
      devices.syncOn = false;
      on('b');
      expect(await ChatSync.offerOnce()).toBe(true);
      button('Not now').click();
      expect(prompt()).toBeNull();
      expect(ChatSync.enabled()).toBe(false);
      expect(await ChatSync.offerOnce()).toBe(false);
      expect(prompt()).toBeNull();
      ChatSync.setEnabled(true);
      expect(ChatSync.enabled()).toBe(true);
    });

    it('stands in the strip of banners, not over the page, and leaves it once answered', async () => {
      ChatStore.createChat({});
      await ChatSync.sync();
      devices.syncOn = false;
      on('b');
      const strip = document.createElement('div');
      const banners = { stack: () => strip, remove: vi.fn((id) => strip.querySelector('#' + id).remove()), resized: vi.fn() };
      document.body.appendChild(strip);
      ChatSync._reset();
      ChatSync.start({ banners });   // signed in, so it asks by itself
      try {
        await vi.waitFor(() => expect(prompt()).not.toBeNull());
        expect(prompt().parentElement).toBe(strip);
        expect(prompt().classList.contains('app-banner')).toBe(true);
        expect(banners.resized).toHaveBeenCalled();
        button('Not now').click();
        expect(banners.remove).toHaveBeenCalledWith('chat-sync-ask');
        expect(prompt()).toBeNull();
      } finally { ChatSync._reset(); }
    });

    it('asks nothing when the account has never synced, when sync is on here, or signed out', async () => {
      devices.syncOn = false;
      on('b');
      expect(await ChatSync.offerOnce()).toBe(false);
      on('a');
      ChatStore.createChat({});
      localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ pulled: null, items: {}, on: true }));
      await ChatSync.sync();
      expect(await ChatSync.offerOnce()).toBe(false);
      State.set('user', null);
      expect(await ChatSync.offerOnce()).toBe(false);
      expect(prompt()).toBeNull();
    });

    it('asks when the account signs in on a device with sync off', async () => {
      ChatStore.createChat({});
      await ChatSync.sync();
      devices.syncOn = false;
      on('b');
      State.set('user', null);
      ChatSync.start();
      State.set('user', { id: 'u1' });
      await new Promise(r => setTimeout(r, 0));
      await new Promise(r => setTimeout(r, 0));
      expect(prompt()).not.toBeNull();
      ChatSync._reset();
    });
  });
});
