/**
 * ChatSync (lib/chat-sync.js) when both devices changed something, or the
 * table's answer is not the plain one. Two devices, one account, through
 * the stand-in for chat_sync_items. Pinned:
 *   - two devices that read before either has written keep both changes,
 *     on both devices and in the account, each message after those its
 *     writer had read,
 *   - an old answer (a kept copy of a read) takes nothing back,
 *   - what one device renamed, moved, archived or took out stays so when
 *     the other changed something else,
 *   - text the table can't hold holds nothing up,
 *   - a list of chats that began again (gone, or unreadable) is filled from
 *     the account, and never sent as deletes,
 *   - sync can be turned on while the chats fill the storage.
 */
import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { syncTable } from './helpers/sync-table.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/memory-store.js');
loadModule('lib/chat-sync.js');

const table = syncTable();
const all = () => Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).map(k => [k, localStorage.getItem(k)]));
// A device: its own storage. Going to one is also a restart of it.
let devices, current;
function on(name) {
  if (current) devices[current] = all();
  localStorage.clear();
  const its = devices[name] || { [Utils.KEYS.chatSync('u1')]: JSON.stringify({ pulled: null, items: {}, on: true }) };
  for (const [k, v] of Object.entries(its)) localStorage.setItem(k, v);
  current = name;
  ChatStore._reset();
  ChatSync._reset();
}
// Both read before either has written: `second` gets the answer from before
// the first one wrote.
async function atOnce(first, second) {
  const before = table.was();
  on(first);
  await ChatSync.sync();
  on(second);
  table.stale = before;
  await ChatSync.sync();
}
const settle = async () => { for (const d of ['a', 'b', 'a']) { on(d); await ChatSync.sync(); } };
const texts = (id) => ChatStore.messages(id).map(m => m.text);
const wait = (ms = 3) => new Promise(r => setTimeout(r, ms)); // times a few milliseconds apart

beforeEach(() => {
  table.reset();
  devices = {}; current = null;
  localStorage.clear();
  globalThis.SB = { client: table.client, isOnline: () => true };
  State.set('user', { id: 'u1' });
  Notify.send = vi.fn();
  on('a');
});
afterEach(() => { vi.restoreAllMocks(); });

// One chat on both devices, synced.
async function shared(make = () => ChatStore.createChat({ title: 'Shared' })) {
  on('a');
  const x = make();
  await ChatSync.sync();
  on('b');
  await ChatSync.sync();
  await wait();
  return x;
}

describe('ChatSync when two devices write at once', () => {
  it('keeps the messages of both, on both and in the account', async () => {
    const c = await shared();
    on('a'); ChatStore.addMessage(c.id, { role: 'user', text: 'from A' });
    on('b'); ChatStore.addMessage(c.id, { role: 'user', text: 'from B' });
    await atOnce('a', 'b');
    expect(texts(c.id).sort()).toEqual(['from A', 'from B']);
    await settle();
    for (const d of ['a', 'b']) { on(d); expect(texts(c.id).sort()).toEqual(['from A', 'from B']); }
    expect(table.rows.get('chat:' + c.id).data.messages).toHaveLength(2);
  });

  it('keeps a chat with the same name from both when neither had it yet', async () => {
    // NICE's own conversation: one per account, made on each device before either synced.
    const say = (text) => ChatStore.addMessage(ChatStore.conductorChat(true).id, { role: 'user', text });
    on('a'); say('from A');
    on('b'); say('from B');
    await atOnce('a', 'b');
    await settle();
    for (const d of ['a', 'b']) { on(d); expect(texts(ChatStore.conductorChat().id).sort()).toEqual(['from A', 'from B']); }
  });

  it('does not delete a chat the other device just wrote in', async () => {
    const c = await shared();
    on('a'); ChatStore.addMessage(c.id, { role: 'user', text: 'from A' });
    on('b'); ChatStore.deleteChat(c.id);
    await atOnce('a', 'b');
    await settle();
    // The delete was of a chat without this message; it is not lost unseen.
    const row = table.rows.get('chat:' + c.id);
    expect(row.deleted ? [] : row.data.messages.map(m => m.text)).toEqual(row.deleted ? [] : ['from A']);
    for (const d of ['a', 'b']) { on(d); expect(!!ChatStore.chat(c.id)).toBe(!row.deleted); }
  });

  // The phone's messages went to the top of the chat, and the model read it
  // in that order from then on.
  it('puts no message before one its writer had read, though a clock is minutes slow', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let t = Date.parse('2026-12-10T09:00:00Z');
    const say = (id, text, off) => { t += 60000; vi.setSystemTime(t + off); ChatStore.addMessage(id, { role: 'user', text }); vi.setSystemTime(t); };
    try {
      for (const off of [0, -10 * 60000]) {
        vi.setSystemTime(t);
        const c = await shared();
        on('a'); say(c.id, '1 computer', 0); await ChatSync.sync();
        on('b'); await ChatSync.sync(); say(c.id, '2 phone', off); say(c.id, '3 phone', off);
        on('a'); say(c.id, '4 computer', 0);
        await atOnce('a', 'b');
        await settle();
        for (const d of ['a', 'b']) { on(d); expect(texts(c.id)).toEqual(['1 computer', '2 phone', '3 phone', '4 computer']); }
        table.writes = [];
        await settle();
        expect(table.writes).toEqual([]);
      }
    } finally { vi.useRealTimers(); }
  });

  it('sends once, and settles: later rounds write nothing', async () => {
    const c = await shared();
    on('a'); ChatStore.addMessage(c.id, { role: 'user', text: 'from A' });
    on('b'); ChatStore.addMessage(c.id, { role: 'user', text: 'from B' });
    await atOnce('a', 'b');
    await settle();
    table.writes = [];
    await settle();
    expect(table.writes).toEqual([]);
  });

  it('gives up for this round when the row changes every time, and not for good', async () => {
    const c = await shared();
    ChatStore.addMessage(c.id, { role: 'user', text: 'from B' });
    let n = 0;
    table.hold = async () => { const r = table.rows.get('chat:' + c.id); table.clock += 1000; r.updated_at = new Date(table.clock).toISOString(); n++; };
    expect(await ChatSync.sync()).toBe(true);
    expect(n).toBeLessThan(10);
    table.hold = null;
    await ChatSync.sync();
    expect(table.rows.get('chat:' + c.id).data.messages.map(m => m.text)).toEqual(['from B']);
  });

  it('writes a chat again whose row is gone from the table', async () => {
    const c = await shared();
    table.rows.delete('chat:' + c.id);
    ChatStore.addMessage(c.id, { role: 'user', text: 'still here' });
    await ChatSync.sync();
    expect(table.rows.get('chat:' + c.id).data.messages.map(m => m.text)).toEqual(['still here']);
  });
});

describe('ChatSync after another device took the account\'s copy away', () => {
  // It went on as if the account had it all, and only what changed went up.
  it('sends all of it again, and brings back nothing deleted here', async () => {
    let deleted;
    const c = await shared(() => { ChatStore.createProject('Work'); deleted = ChatStore.createChat({ title: 'Deleted since' }); return ChatStore.createChat({ title: 'Shared' }); });
    const all = [...table.rows.keys()].sort();
    on('a');
    ChatSync.setEnabled(false);
    expect(await ChatSync.removeCopy()).toBe(true);
    expect(table.rows.size).toBe(0);
    on('b');
    const forget = vi.fn();
    vi.stubGlobal('FileSync', { tidy: () => {}, forget });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    ChatStore.deleteChat(deleted.id);
    await ChatSync.sync();
    expect(forget).toHaveBeenCalledTimes(1);
    expect([...table.rows.keys()].sort()).toEqual(all.filter(k => k !== 'chat:' + deleted.id));
    expect(ChatStore.chats().map(x => x.id)).toEqual([c.id]);
    // Once: then it is a copy like the first.
    table.writes = [];
    await ChatSync.sync(); await ChatSync.sync();
    expect(table.writes).toEqual([]);
    expect(forget).toHaveBeenCalledTimes(1);
  });
});

describe('ChatSync and an answer older than what it knows', () => {
  it('takes nothing back, on the screen or in the account', async () => {
    const c = await shared();
    on('a');
    ChatStore.addMessage(c.id, { role: 'user', text: 'one' });
    await ChatSync.sync();
    const old = table.was();
    ChatStore.addMessage(c.id, { role: 'user', text: 'two' });
    const gone = ChatStore.createChat({ title: 'Deleted since' });
    await ChatSync.sync();
    ChatStore.deleteChat(gone.id);
    await ChatSync.sync();
    // The next reads are answered from before that, with nothing new here...
    table.stale = old;
    await ChatSync.sync();
    expect(texts(c.id)).toEqual(['one', 'two']);
    // ...and with something new here, which goes on from what is there now.
    table.stale = old;
    ChatStore.addMessage(c.id, { role: 'user', text: 'three' });
    await ChatSync.sync();
    await settle();
    for (const d of ['a', 'b']) {
      on(d);
      expect(texts(c.id)).toEqual(['one', 'two', 'three']);
      expect(ChatStore.chat(gone.id)).toBeNull();
    }
    expect(table.rows.get('chat:' + c.id).data.messages).toHaveLength(3);
  });
});

describe('ChatSync and details changed on one device while the other changed something else', () => {
  it('keeps a chat\'s new name, project and archived state beside a new message', async () => {
    let p;
    const c = await shared(() => { p = ChatStore.createProject('Work'); return ChatStore.createChat({ title: 'Before' }); });
    on('a');
    ChatStore.renameChat(c.id, 'After');
    ChatStore.moveChat(c.id, p.id);
    ChatStore.setChatModel(c.id, 'claude-5-5-haiku');
    await wait();
    on('b'); ChatStore.addMessage(c.id, { role: 'user', text: 'later, from B' });
    on('a'); await ChatSync.sync();
    await settle();
    for (const d of ['a', 'b']) {
      on(d);
      expect(ChatStore.chat(c.id)).toMatchObject({ title: 'After', project_id: p.id, model: 'claude-5-5-haiku' });
      expect(texts(c.id)).toEqual(['later, from B']);
    }
  });

  it('keeps an earlier message as edited, and what the edit took out stays out', async () => {
    let first;
    const c = await shared(() => {
      const x = ChatStore.createChat({ title: 'Edited' });
      first = ChatStore.addMessage(x.id, { role: 'user', text: 'first' });
      ChatStore.addMessage(x.id, { role: 'assistant', text: 'answer to first' });
      ChatStore.addMessage(x.id, { role: 'user', text: 'second' });
      return x;
    });
    on('a');
    ChatStore.rewriteMessage(c.id, first.id, 'first, edited');
    const failed = ChatStore.addMessage(c.id, { role: 'assistant', text: 'cut short' });
    ChatStore.removeMessage(c.id, failed.id); // Retry
    ChatStore.addMessage(c.id, { role: 'assistant', text: 'answer to the edit' });
    await wait();
    on('b'); ChatStore.addMessage(c.id, { role: 'user', text: 'from B' });
    await settle();
    for (const d of ['a', 'b']) { on(d); expect(texts(c.id)).toEqual(['first, edited', 'answer to the edit', 'from B']); }
  });

  it('takes each detail from the device that set it last', async () => {
    const c = await shared();
    on('a'); ChatStore.renameChat(c.id, 'Name from A');
    await wait();
    on('b'); ChatStore.renameChat(c.id, 'Name from B'); ChatStore.setChatEffort(c.id, 'high');
    await wait();
    on('a'); ChatStore.setChatEffort(c.id, 'low');
    await settle();
    for (const d of ['a', 'b']) { on(d); expect(ChatStore.chat(c.id)).toMatchObject({ title: 'Name from B', effort: 'low' }); }
  });

  it('keeps a chat put away on one device put away', async () => {
    const c = await shared();
    on('a'); ChatStore.archiveChat(c.id, true);
    await wait();
    on('b'); ChatStore.addMessage(c.id, { role: 'user', text: 'hello' });
    await settle();
    for (const d of ['a', 'b']) { on(d); expect(ChatStore.chat(c.id).archived_at).toBeTruthy(); }
  });

  it('merges a project: its name from one, its instructions from the other, the files of both', async () => {
    let gone;
    const p = await shared(() => { const x = ChatStore.createProject('Plans'); gone = ChatStore.addProjectFile(x.id, { name: 'old.txt', text: 'old' }).file; return x; });
    on('a');
    ChatStore.renameProject(p.id, 'Better plans');
    ChatStore.addProjectFile(p.id, { name: 'a.txt', text: 'from A' });
    ChatStore.removeProjectFile(p.id, gone.id);
    await wait();
    on('b');
    ChatStore.setProjectInstructions(p.id, 'Be brief.');
    ChatStore.addProjectFile(p.id, { name: 'b.txt', text: 'from B' });
    await settle();
    for (const d of ['a', 'b']) {
      on(d);
      const x = ChatStore.project(p.id);
      expect(x).toMatchObject({ name: 'Better plans', instructions: 'Be brief.' });
      expect(x.files.map(f => f.name).sort()).toEqual(['a.txt', 'b.txt']);
    }
  });

  it('keeps a note as last written, and one taken out stays out', async () => {
    let n, out;
    await shared(() => { n = MemoryStore.add('Lives in Reno'); out = MemoryStore.add('Has a cat'); return n; });
    on('a');
    const id = (text) => MemoryStore.list().find(x => x.text === text).id;
    MemoryStore.update(id('Lives in Reno'), 'Lives in Las Vegas');
    MemoryStore.remove(id('Has a cat'));
    await wait();
    on('b'); MemoryStore.add('Likes tea');
    await settle();
    for (const d of ['a', 'b']) { on(d); expect(MemoryStore.list().map(x => x.text).sort()).toEqual(['Likes tea', 'Lives in Las Vegas']); }
  });
});

describe('ChatSync and text the table can\'t hold', () => {
  it('sends a chat with half an emoji or a NUL in it, and the chats beside it', async () => {
    const odd = ChatStore.createChat({ title: 'x' });
    ChatStore.addMessage(odd.id, { role: 'user', text: 'cut \uD83D here\u0000, whole 😀 there' });
    const plain = ChatStore.createChat({ title: 'Plain' });
    await ChatSync.sync();
    expect(table.rows.get('chat:' + odd.id).data.messages[0].text).toBe('cut \uFFFD here, whole 😀 there');
    expect(table.rows.has('chat:' + plain.id)).toBe(true);
    // Sent once: what is here still differs from what was sent, and that is known.
    table.writes = [];
    await ChatSync.sync();
    expect(table.writes).toEqual([]);
  });

  it('leaves out only the one row turned away, whatever the reason', async () => {
    const bad = ChatStore.createChat({ title: 'Bad' });
    const good = ChatStore.createChat({ title: 'Good' });
    const real = table.client.from;
    for (const code of ['22P05', '54000', '23502']) {
      table.reset();
      table.client = { from: () => { const api = real(); const up = api.upsert; api.upsert = (list, o) => (list.some(r => r.item_id === bad.id) ? { select: () => Promise.resolve({ data: null, error: { code, message: 'no' } }) } : up(list, o)); return api; } };
      SB.client = table.client;
      ChatSync._reset();
      localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ pulled: null, items: {}, on: true }));
      expect(await ChatSync.sync()).toBe(true);
      expect(table.writes).toEqual(['chat:' + good.id]);
    }
  });
});

describe('ChatSync and a list of chats that began again', () => {
  const lose = async (how) => {
    const c = await shared();
    on('a');
    ChatStore.addMessage(c.id, { role: 'user', text: 'hello' });
    await ChatSync.sync();
    how(Utils.KEYS.chats('u1'));
    on('a'); // a restart
    table.writes = [];
    await ChatSync.sync();
    expect(table.writes).toEqual([]);
    expect(texts(c.id)).toEqual(['hello']);
    // And the switch is as it was; a chat deleted now is a delete again.
    expect(ChatSync.enabled()).toBe(true);
    ChatStore.deleteChat(c.id);
    await ChatSync.sync();
    expect(table.writes).toEqual(['chat:' + c.id + ' (deleted)']);
  };
  it('fills it from the account when the record is cut short', () => lose((k) => localStorage.setItem(k, localStorage.getItem(k).slice(0, 60))));
  it('fills it from the account when the record is gone', () => lose((k) => localStorage.removeItem(k)));
  it('fills it from the account when the record is something else', () => lose((k) => localStorage.setItem(k, '[]')));

  it('still sends as deleted every chat the user deleted, down to the last', async () => {
    const c = await shared();
    on('a');
    ChatStore.deleteChat(c.id);
    on('a');
    await ChatSync.sync();
    expect(table.rows.get('chat:' + c.id).deleted).toBe(true);
  });
});

describe('ChatSync with the storage full to the last character', () => {
  it('can still be turned on, with the room held back', () => {
    localStorage.clear();
    Utils.holdRoom();
    const real = localStorage.setItem;
    // Full: nothing new fits, but for the room held back.
    localStorage.setItem = function (k, v) {
      if (localStorage.getItem(Utils.KEYS.room) !== null && k !== Utils.KEYS.room) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; }
      return real.call(localStorage, k, v);
    };
    try { expect(ChatSync.setEnabled(true)).toBe(true); } finally { localStorage.setItem = real; }
    expect(ChatSync.enabled()).toBe(true);
    expect(localStorage.getItem(Utils.KEYS.room)).not.toBeNull();
  });
});
