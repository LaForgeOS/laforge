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
 *   - it is off until turned on (Settings › Chats), and off sends nothing,
 *   - a device is asked once whether to sync: when the account syncs on
 *     another, and where the browser clears chats by itself.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { syncTable } from './helpers/sync-table.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/chat-sync.js');

const table = syncTable();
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
  table.reset();
  devices.a = {}; devices.b = {}; devices.current = null; devices.syncOn = true;
  localStorage.clear();
  globalThis.SB = { client: table.client, isOnline: () => true };
  State.set('user', { id: 'u1' });
  on('a');
});

describe('ChatSync', () => {
  it('is off until turned on, and sends nothing while off', async () => {
    localStorage.removeItem(Utils.KEYS.chatSync('u1'));
    ChatStore.createChat({});
    expect(ChatSync.enabled()).toBe(false);
    expect(await ChatSync.sync()).toBe(false);
    expect(table.writes).toEqual([]);
    ChatSync.setEnabled(true);
    expect(ChatSync.enabled()).toBe(true);
    await ChatSync.sync();
    expect(table.writes).toHaveLength(1);
    // Off forgets what was synced, and sends nothing.
    ChatSync.setEnabled(false);
    ChatStore.createChat({});
    expect(await ChatSync.sync()).toBe(false);
    expect(table.writes).toHaveLength(1);
  });

  it('takes a device\'s projects and chats to the other, and its changes back', async () => {
    const p = ChatStore.createProject('Shop');
    const c = ChatStore.createChat({ projectId: p.id, model: 'gemini-2-5-flash' });
    ChatStore.addMessage(c.id, { role: 'user', text: 'Price list?' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: 'Here it is.' });
    expect(await ChatSync.sync()).toBe(true);
    expect(table.writes.sort()).toEqual(['chat:' + c.id, 'project:' + p.id]);

    on('b');
    await ChatSync.sync();
    expect(ChatStore.projects().map(x => x.name)).toEqual(['Shop']);
    expect(ChatStore.chats(p.id).map(x => x.id)).toEqual([c.id]);
    expect(ChatStore.messages(c.id).map(m => m.text)).toEqual(['Price list?', 'Here it is.']);
    // Taken as it came: nothing goes back.
    expect(table.writes).toHaveLength(2);
    ChatStore.renameChat(c.id, 'Prices');
    await ChatSync.sync();
    expect(table.writes).toHaveLength(3);

    on('a');
    await ChatSync.sync();
    expect(ChatStore.chat(c.id).title).toBe('Prices');
    // Nothing changed here since: nothing sent.
    await ChatSync.sync();
    expect(table.writes).toHaveLength(3);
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
    expect(table.writes).toContain('chat:' + c.id + ' (deleted)');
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
    expect(table.writes).toEqual(['chat:conductor', 'chat:conductor']);
    on('a');
    await ChatSync.sync();
    expect(ChatStore.conductorChat(false).id).toBe(mine.id);
    expect(ChatStore.messages(mine.id).map(m => m.text)).toEqual(['Hello NICE']);
    on('b');
    await ChatSync.sync();
    expect(table.writes).toHaveLength(2);
  });

  // A phone put away right after an answer stops the page within seconds.
  it('sends a waiting change at once when the page goes out of view', async () => {
    let seen = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => seen);
    const soon = () => new Promise(r => setTimeout(r, 20));
    const hide = () => { seen = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); return soon(); };
    ChatSync.start();
    try {
      await soon(); // the round it starts with
      const c = ChatStore.createChat({});
      await soon();
      expect(table.writes).toEqual([]);
      await hide();
      expect(table.writes).toEqual(['chat:' + c.id]);
      // With nothing waiting, a page going out of view asks for nothing.
      const read = vi.spyOn(table.client, 'from');
      await hide();
      expect(read).not.toHaveBeenCalled();
      // One made while a round was on its way goes right after it.
      seen = 'visible';
      let go;
      table.hold = () => new Promise(r => { go = r; });
      const before = ChatStore.createChat({});
      const round = ChatSync.sync();
      await soon();
      const during = ChatStore.createChat({});
      await hide();
      table.hold = null; go(); await round; await soon();
      expect(table.writes.slice(1)).toEqual(['chat:' + before.id, 'chat:' + during.id]);
    } finally { ChatSync._reset(); vi.restoreAllMocks(); }
  });

  it('waits for a reply being written, and sends nothing signed out', async () => {
    const c = ChatStore.createChat({});
    ChatStore.addMessage(c.id, { role: 'user', text: 'Hi' });
    const reply = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    await ChatSync.sync();
    expect(table.writes).toEqual([]);
    ChatStore.updateMessage(c.id, reply.id, { status: null, text: 'Hello' });
    await ChatSync.sync();
    expect(table.writes).toEqual(['chat:' + c.id]);
    State.set('user', null);
    ChatStore.createChat({});
    expect(await ChatSync.sync()).toBe(false);
    expect(table.writes).toHaveLength(1);
  });

  it('takes memory notes to the other device, and keeps notes both added', async () => {
    loadModule('lib/memory-store.js');
    MemoryStore.add('Writes in UK English');
    await ChatSync.sync();
    expect(table.writes).toEqual(['memory:notes']);
    on('b');
    await ChatSync.sync();
    expect(MemoryStore.list().map(x => x.text)).toEqual(['Writes in UK English']);
    expect(table.writes).toHaveLength(1);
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
    expect(table.writes).toEqual(['chat:' + c.id]);
    globalThis.SB.client = real;
    await ChatSync.sync();
    expect(table.writes).toEqual(['chat:' + c.id, 'memory:notes']);
  });
  // Every failure was swallowed: Settings went on saying that chats are in
  // the account while none of the new ones were.
  describe('what the account lacks, said for Settings', () => {
    const chat = (title) => { const c = ChatStore.createChat({ title }); ChatStore.addMessage(c.id, { role: 'user', text: title }); return c; };
    const down = () => { globalThis.SB.client = { from: () => { throw new Error('Failed to fetch'); } }; };

    it('is nothing while all is copied, and says so and since when once it can\'t be', async () => {
      const told = vi.fn();
      document.addEventListener(ChatSync.EVENT, told);
      try {
        chat('First');
        await ChatSync.sync();
        expect(ChatSync.behind()).toBe('');
        down();
        await ChatSync.sync();
        // It failed, but nothing here is waiting to be copied.
        expect(ChatSync.behind()).toBe('');
        chat('Second');
        await ChatSync.sync();
        const rec = JSON.parse(localStorage.getItem(Utils.KEYS.chatSync('u1')));
        localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ ...rec, at: Date.now() - 3 * 3600000 }));
        expect(ChatSync.behind()).toBe('Your newest chats are only on this device. The last copy was 3h ago, and La Forge keeps trying.');
        expect(told).toHaveBeenCalledTimes(3);
        globalThis.SB.client = table.client;
        await ChatSync.sync();
        expect(ChatSync.behind()).toBe('');
      } finally { document.removeEventListener(ChatSync.EVENT, told); }
    });

    it('says it of a device that never got through, and of one with no connection', async () => {
      down();
      chat('First');
      await ChatSync.sync();
      expect(ChatSync.behind()).toBe('Your chats are only on this device so far. La Forge keeps trying.');
      ChatSync.setEnabled(false);
      expect(ChatSync.behind()).toBe('');
      globalThis.SB = { client: table.client, isOnline: () => true };
      ChatSync.setEnabled(true);
      await ChatSync.sync();
      globalThis.SB.isOnline = () => false;
      chat('On a train');
      expect(ChatSync.behind()).toContain('Your newest chats are only on this device.');
    });

    it('names a chat the account will not take, while the others go', async () => {
      const bad = chat('Turned away');
      table.refuse = (r) => r.item_id === bad.id;
      chat('Goes');
      expect(await ChatSync.sync()).toBe(true);
      expect(ChatSync.behind()).toBe('"Turned away" can\'t be copied to your account, so it is only on this device.');
      const other = chat('Too');
      table.refuse = (r) => [bad.id, other.id].includes(r.item_id);
      await ChatSync.sync();
      expect(ChatSync.behind()).toMatch(/^"(Turned away|Too)" and 1 more can't be copied to your account, so they are only on this device\.$/);
    });

    it('says it of files alone once the chats are all copied, and of the chats first', async () => {
      const said = 'Some of your files are only on this device so far. La Forge keeps trying.';
      globalThis.FileSync = { behind: () => said, tidy: () => {}, forget: () => {}, clear: async () => true };
      try {
        const bad = chat('Turned away');
        table.refuse = (r) => r.item_id === bad.id;
        await ChatSync.sync();
        expect(ChatSync.behind()).toContain('"Turned away" can\'t be copied');
        table.refuse = () => false;
        ChatStore.addMessage(bad.id, { role: 'user', text: 'Again' });
        await ChatSync.sync();
        expect(ChatSync.behind()).toBe(said);
      } finally { delete globalThis.FileSync; }
    });

    it('has a name for NICE\'s own chat too, and for one with nothing in it yet', async () => {
      ChatStore.addMessage(ChatStore.conductorChat(true).id, { role: 'user', text: 'Hi' });
      table.refuse = (r) => r.item_id === 'conductor';
      await ChatSync.sync();
      expect(ChatSync.behind()).toBe('Your chat with NICE can\'t be copied to your account, so it is only on this device.');
      const c = ChatStore.createChat({});
      table.refuse = (r) => r.item_id === c.id;
      ChatStore.addMessage(ChatStore.conductorChat().id, { role: 'user', text: 'Again' });
      await ChatSync.sync();
      expect(ChatSync.behind()).toBe('"New chat" can\'t be copied to your account, so it is only on this device.');
    });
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

  describe('the copy in the account, once sync is off', () => {
    it('can be taken away: every row and file of this account, and nothing on the device', async () => {
      const c = ChatStore.createChat({});
      await ChatSync.sync();
      table.rows.set('chat:other', { user_id: 'u2', kind: 'chat', item_id: 'other', data: {}, deleted: false, updated_at: '2026-12-09T12:00:00Z' });
      const clear = vi.fn(async () => true);
      vi.stubGlobal('FileSync', { tidy: () => {}, clear });
      try {
        // Not from a device that would send it all again.
        expect(await ChatSync.removeCopy()).toBe(false);
        ChatSync.setEnabled(false);
        expect(await ChatSync.hasCopy()).toBe(true);
        // The files go first: if they can't, the rows stay, and so does the offer.
        clear.mockResolvedValueOnce(false);
        expect(await ChatSync.removeCopy()).toBe(false);
        expect(table.rows.size).toBe(2);
        expect(await ChatSync.removeCopy()).toBe(true);
        expect([...table.rows.keys()]).toEqual(['chat:other']);
        expect(ChatStore.chat(c.id)).toBeTruthy();
        // Turned on again, it is a copy like the first.
        ChatSync.setEnabled(true);
        await ChatSync.sync();
        expect(table.rows.has('chat:' + c.id)).toBe(true);
      } finally { vi.unstubAllGlobals(); }
    });
  });

  // Safari, and every browser on an iPhone or iPad, clears a site's storage
  // after a week of browsing without a visit. With sync off that was every
  // chat, and nothing said so.
  describe('where the browser clears chats by itself', () => {
    const prompt = () => document.querySelector('.chat-sync-ask');
    const button = (name) => [...prompt().querySelectorAll('button')].find(b => b.textContent.trim() === name);
    const browser = (vendor, more = {}) => {
      for (const [k, v] of Object.entries({ vendor, standalone: undefined, ...more })) Object.defineProperty(navigator, k, { value: v, configurable: true });
    };
    const talk = (n) => { const c = ChatStore.createChat({}); for (let i = 0; i < n; i++) { ChatStore.addMessage(c.id, { role: 'user', text: 'Q' + i }); ChatStore.addMessage(c.id, { role: 'assistant', text: 'A' + i }); } return c; };
    const visit = async () => { ChatSync._reset(); document.body.innerHTML = ''; ChatSync.start(); await new Promise(r => setTimeout(r, 5)); };
    beforeEach(async () => { devices.syncOn = false; localStorage.clear(); ChatStore._reset(); await visit(); });
    afterEach(() => { ChatSync._reset(); vi.unstubAllGlobals(); for (const k of ['vendor', 'standalone', 'storage']) delete navigator[k]; });

    it('asks once to keep a copy in the account, when a few messages are there', async () => {
      browser('Apple Computer, Inc.');
      talk(1);
      expect(prompt()).toBeNull();
      const c = talk(3);
      expect(prompt().textContent).toContain('This browser clears chats after a week away. Keep a copy in your account?');
      button('Not now').click();
      talk(3);
      await visit();
      expect(prompt()).toBeNull();
      expect(ChatSync.enabled()).toBe(false);
      // Another device that syncs is still asked about.
      table.client.from().upsert([{ kind: 'chat', item_id: 'x', data: {}, deleted: false }]).then(() => {});
      await visit();
      expect(prompt().textContent).toContain('Sync your chats to this device?');
      button('Sync').click();
      await vi.waitFor(() => expect(table.writes).toContain('chat:' + c.id));
    });

    it('asks at the next visit too, of chats already there', async () => {
      browser('Google Inc.');
      talk(3);
      expect(prompt()).toBeNull();
      browser('Apple Computer, Inc.');
      await visit();
      button('Sync').click();
      expect(ChatSync.enabled()).toBe(true);
      expect(prompt()).toBeNull();
    });

    it('asks nothing where chats are not cleared, or once sync was turned off by hand', async () => {
      browser('Google Inc.'); talk(3);
      browser(''); talk(3);
      browser('Apple Computer, Inc.', { standalone: true }); talk(3); // opened from the Home Screen
      expect(prompt()).toBeNull();
      browser('Apple Computer, Inc.');
      ChatSync.setEnabled(true); ChatSync.setEnabled(false);
      talk(3);
      expect(prompt()).toBeNull();
    });

    it('says it of the iPhone and iPad app, not of the Android one', () => {
      browser('Apple Computer, Inc.');
      vi.stubGlobal('NativeApp', { isApp: () => true, platform: () => 'ios' });
      expect(ChatSync.clears()).toBe('This device may clear chats when it is low on space.');
      vi.stubGlobal('NativeApp', { isApp: () => true, platform: () => 'android' });
      expect(ChatSync.clears()).toBe('');
    });

    it('asks the browser once to clear these chats last, but not Firefox, which would ask the user', async () => {
      const persist = vi.fn(async () => true);
      browser('', { storage: { persist } });
      talk(1);
      expect(persist).not.toHaveBeenCalled();
      browser('Google Inc.', { storage: { persist } });
      await visit();
      expect(persist).toHaveBeenCalledTimes(1);
      talk(1);
      expect(persist).toHaveBeenCalledTimes(1);
    });
  });
});
