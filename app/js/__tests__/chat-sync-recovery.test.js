/** A chat may reach the account while neither browser store can save it. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { fakeIDB } from './helpers/idb.js';
import { syncTable } from './helpers/sync-table.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/file-store.js');
loadModule('lib/chat-sync.js');

const table = syncTable();
const put = localStorage.setItem;
const chats = Utils.KEYS.chats('one');
const sync = Utils.KEYS.chatSync('one');
const state = () => JSON.parse(localStorage.getItem(sync));
let db, full, online, id, row;

beforeEach(async () => {
  localStorage.clear();
  table.reset();
  online = true;
  full = false;
  db = fakeIDB();
  vi.stubGlobal('indexedDB', db);
  vi.stubGlobal('SB', { client: table.client, isOnline: () => online });
  State.set('user', { id: 'one' });
  localStorage.setItem = (key, value) => {
    if (full && key === chats) throw new DOMException('Full', 'QuotaExceededError');
    put(key, value);
  };
  localStorage.setItem(sync, JSON.stringify({ on: true, items: {} }));
  ChatStore.createChat({ title: 'Already saved' });
  await ChatSync.sync();
  table.writes = [];
  full = db.full = true;
  id = ChatStore.createChat({ title: 'New while full' }).id;
  row = 'chat:' + id;
  ChatStore.addMessage(id, { role: 'user', text: 'First' });
  await ChatStore.pending();
  expect(ChatStore.unsaved()).toBeTruthy();
});

afterEach(async () => {
  await ChatStore.pending();
  localStorage.setItem = put;
  ChatStore._reset();
  ChatSync._reset();
  FileStore._reset();
  vi.unstubAllGlobals();
});

async function restart() {
  ChatStore._reset();
  ChatSync._reset();
  FileStore._reset();
  await ChatStore.restore();
}

for (const storage of ['localStorage', 'IndexedDB']) {
  for (const inFlight of [false, true]) {
    it(`keeps the deletion when ${storage} recovers ${inFlight ? 'during' : 'after'} the upload`, async () => {
      let release;
      const reached = new Promise(resolve => {
        if (inFlight) table.hold = () => new Promise(done => { release = done; resolve(); });
      });
      const upload = ChatSync.sync();
      await (inFlight ? reached : upload);
      expect(state().items[row]).toBeUndefined();
      if (storage === 'localStorage') full = false;
      else db.full = false;
      ChatStore.deleteChat(id);
      await ChatStore.pending();
      expect(ChatStore.unsaved()).toBe(0);
      if (inFlight) expect(state().items[row]).toBeUndefined();
      table.hold = null;
      release?.();
      await upload;
      await restart();
      await ChatSync.sync();
      await ChatStore.pending();
      await ChatSync.sync();
      expect(ChatStore.chat(id)).toBeNull();
      expect(table.writes).toEqual([row, row + ' (deleted)']);
      expect(table.rows.get(row).deleted).toBe(true);
    });
  }
}

it('retries the sync record when only IndexedDB has room again', async () => {
  await ChatSync.sync();
  const save = localStorage.setItem;
  localStorage.setItem = (key, value) => {
    if (key === sync) throw new DOMException('Full', 'QuotaExceededError');
    save(key, value);
  };
  db.full = false;
  ChatStore.deleteChat(id);
  await ChatStore.pending();
  expect(state().items[row]).toBeUndefined();
  await ChatSync.sync();
  localStorage.setItem = save;
  await ChatSync.sync();
  expect(state().items[row].deleted).toBe(true);
  expect(table.writes).toEqual([row, row + ' (deleted)']);
});

it('does not publish a refused upload when local storage recovers', async () => {
  table.refuse = r => r.item_id === id;
  await ChatSync.sync();
  full = false;
  ChatStore.deleteChat(id);
  await ChatSync.sync();
  expect(state().items[row]).toBeUndefined();
  expect(table.writes).toEqual([]);
});

it('keeps a later offline change dirty until the account receives it', async () => {
  await ChatSync.sync();
  online = false;
  full = false;
  ChatStore.addMessage(id, { role: 'user', text: 'Second' });
  await restart();
  online = true;
  await ChatSync.sync();
  await ChatSync.sync();
  expect(table.writes).toEqual([row, row]);
  expect(table.rows.get(row).data.messages.map(m => m.text)).toEqual(['First', 'Second']);
});

it('cannot reinstate sync state another tab forgot', async () => {
  await ChatSync.sync();
  const replacement = { on: true, items: {}, born: 'new-start' };
  localStorage.setItem(sync, JSON.stringify(replacement));
  full = false;
  ChatStore.deleteChat(id);
  expect(state()).toEqual(replacement);
  await ChatSync.sync();
  expect(table.writes).toEqual([row]);
});

it('cannot turn sync back on after another tab turns it off', async () => {
  await ChatSync.sync();
  localStorage.setItem(sync, JSON.stringify({ items: {} }));
  full = false;
  ChatStore.deleteChat(id);
  expect(ChatSync.enabled()).toBe(false);
  expect(await ChatSync.sync()).toBe(false);
  expect(table.writes).toEqual([row]);
});
