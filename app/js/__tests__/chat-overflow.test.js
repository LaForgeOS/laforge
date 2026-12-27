/** A real ChatStore restart drops all JS state. Only browser storage survives. */
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { fakeIDB } from './helpers/idb.js';
import { syncTable } from './helpers/sync-table.js';

installViewMocks();
loadModule('lib/chat-recovery.js');
loadModule('lib/chat-store.js');
loadModule('lib/file-store.js');
loadModule('lib/chat-sync.js');
loadModule('lib/data-io.js');

const key = uid => Utils.KEYS.chats(uid);
const table = syncTable();
const real = localStorage.setItem;
const original = globalThis.indexedDB;
let db, online, full;

beforeEach(() => {
  db = globalThis.indexedDB = fakeIDB();
  localStorage.clear();
  table.reset();
  globalThis.SB = { client: table.client, isOnline: () => online };
  online = true;
  full = false;
  State.set('user', { id: 'one' });
  Notify.send = vi.fn();
  localStorage.setItem = function (k, v) {
    if (full && k.startsWith('nice-chats-') && (full === 'all' || v.length > 100)) {
      throw new DOMException('No space', 'QuotaExceededError');
    }
    real.call(localStorage, k, v);
  };
});

afterEach(async () => {
  await ChatStore.pending();
  localStorage.setItem = real;
  globalThis.indexedDB = original;
  ChatStore._reset();
  ChatSync._reset();
  FileStore._reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function restart() {
  await ChatStore.pending();
  ChatStore._reset();
  ChatSync._reset();
  FileStore._reset();
  await ChatStore.restore();
}
const add = (id, text) => ChatStore.addMessage(id, { role: 'user', text });
const texts = id => ChatStore.messages(id).map(m => m.text);

it('survives two offline restarts and pushes the missing messages only once', async () => {
  ChatSync.setEnabled(true);
  const { id } = ChatStore.createChat();
  add(id, 'first');
  await ChatSync.sync();
  const born = ChatStore.born();
  table.writes = [];
  full = true;
  online = false;
  const write = vi.spyOn(FileStore, 'putChatCopy');
  add(id, 'second');
  add(id, 'third');
  expect(ChatStore.unsaved()).toBeTruthy();
  await restart();
  expect(write).toHaveBeenCalledTimes(1);
  expect(texts(id)).toEqual(['first', 'second', 'third']);
  expect(ChatStore.born()).toBe(born);
  expect(ChatStore.unsaved()).toBe(0);
  add(id, 'fourth');
  await restart();
  expect(texts(id)).toEqual(['first', 'second', 'third', 'fourth']);
  expect(table.writes).toEqual([]);
  online = true;
  await ChatSync.sync();
  await restart();
  await ChatSync.sync();
  expect(table.writes).toEqual(['chat:' + id]);
  expect(table.rows.get('chat:' + id).data.messages.map(m => m.text)).toEqual(texts(id));
});

it('works even when the first chat cannot write a single localStorage byte', async () => {
  full = 'all';
  const { id } = ChatStore.createChat();
  add(id, 'first');
  await restart();
  expect(texts(id)).toEqual(['first']);
  expect(ChatStore.unsaved()).toBe(0);
  expect(ChatSync.enabled()).toBe(false);
});

it('preserves owner boundaries and never persists temporary chats', async () => {
  full = true;
  const { id } = ChatStore.createChat();
  add(id, 'private');
  const tmp = ChatStore.createChat({ temporary: true });
  add(tmp.id, 'ephemeral');
  State.set('user', { id: 'two' });
  const other = ChatStore.createChat();
  add(other.id, 'other');
  await restart();
  expect(texts(other.id)).toEqual(['other']);
  expect(texts(id)).toEqual([]);
  State.set('user', null);
  expect(ChatStore.chats()).toEqual([]);
  State.set('user', { id: 'one' });
  expect(texts(id)).toEqual(['private']);
  expect(texts(other.id)).toEqual([]);
  expect(ChatStore.chat(tmp.id)).toBeNull();
  expect(JSON.stringify(db.rows('nice-files', 'files'))).not.toContain('ephemeral');
});

it('exports a normal chat record and keeps it out of file pruning', async () => {
  full = true;
  const { id } = ChatStore.createChat();
  add(id, 'backup');
  await restart();
  await FileStore.prune([]);
  const save = vi.spyOn(Utils, 'saveFile').mockResolvedValue(true);
  await DataIO.exportData();
  const bytes = await new Promise(resolve => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsText(save.mock.calls[0][1]);
  });
  const record = JSON.parse(JSON.parse(bytes).localStorage[key('one')]);
  expect(record.v).toBe(1);
  expect(record.messages[id][0].text).toBe('backup');
  await restart();
  expect(texts(id)).toEqual(['backup']);
});

it('retires overflow after a regular save, even with a previous write in flight', async () => {
  full = true;
  const { id } = ChatStore.createChat();
  add(id, 'kept');
  await restart();
  expect(texts(id)).toEqual(['kept']);
  add(id, 'in flight');
  full = false;
  ChatStore.deleteChat(id);
  await restart();
  expect(ChatStore.chat(id)).toBeNull();
  expect(JSON.parse(localStorage.getItem(key('one'))).v).toBe(1);
  expect(db.rows('nice-files', 'files')).toHaveLength(0);
});

it('preserves the last committed copy and warns if both stores refuse writes', async () => {
  full = true;
  const { id } = ChatStore.createChat();
  add(id, 'kept');
  await restart();
  expect(Notify.send).not.toHaveBeenCalled();
  db.full = true;
  add(id, 'unsaved');
  await ChatStore.pending();
  expect(ChatStore.unsaved()).toBeTruthy();
  expect(document.querySelectorAll('#chat-save-warning')).toHaveLength(1);
  expect(Notify.send).not.toHaveBeenCalled();
  expect(texts(id)).toEqual(['kept', 'unsaved']);
  await restart();
  expect(texts(id)).toEqual(['kept']);
});

it('does not reintroduce an overflow record after account deletion', async () => {
  full = true;
  const { id } = ChatStore.createChat();
  add(id, 'clear me');
  await restart();
  expect(texts(id)).toEqual(['clear me']);
  localStorage.clear();
  expect(await FileStore.clearAll()).toBe(true);
  expect(ChatStore.chats()).toEqual([]);
  await restart();
  expect(ChatStore.chats()).toEqual([]);
});

it('leaves newer formats untouched even when IndexedDB is available', async () => {
  const value = JSON.stringify({ v: 42 });
  localStorage.setItem(key('one'), value);
  ChatStore.createChat();
  await restart();
  expect(localStorage.getItem(key('one'))).toBe(value);
  expect(db.rows('nice-files', 'files')).toEqual([]);
});

it('moves the guest copy only after the account has saved it', async () => {
  full = true;
  State.set('user', null);
  ChatStore.init();
  const { id } = ChatStore.createChat();
  add(id, 'guest');
  await ChatStore.pending();
  State.set('user', { id: 'one' });
  expect(localStorage.getItem(key(null))).toBeTruthy();
  add(id, 'signed in');
  await ChatStore.pending();
  expect(localStorage.getItem(key(null))).toBeNull();
  State.set('user', { id: 'two' });
  expect(ChatStore.chats()).toEqual([]);
  State.set('user', { id: 'one' });
  await restart();
  expect(texts(id)).toEqual(['guest', 'signed in']);
});

it('never treats an inaccessible copy as an empty list to sync or export', async () => {
  localStorage.setItem(Utils.KEYS.chatSync('one'), JSON.stringify({ on: true, items: {} }));
  full = true;
  const { id } = ChatStore.createChat();
  add(id, 'safe');
  await ChatStore.pending();
  const marker = localStorage.getItem(key('one'));
  db.noOpen = true;
  await restart();
  expect(ChatStore.damaged()).toBe(true);
  expect(await ChatSync.sync()).toBe(false);
  const save = vi.spyOn(Utils, 'saveFile').mockResolvedValue(true);
  await DataIO.exportData();
  expect(save).not.toHaveBeenCalled();
  ChatStore.createChat();
  expect(localStorage.getItem(key('one'))).toBe(marker);
  db.noOpen = false;
  await restart();
  expect(texts(id)).toEqual(['safe']);
});

it('reads an updated overflow copy from another tab before notifying views', async () => {
  full = true;
  ChatStore.init();
  const { id } = ChatStore.createChat();
  add(id, 'first');
  await ChatStore.pending();
  const [row] = db.rows('nice-files', 'files');
  const data = JSON.parse(row.text);
  data.messages[id][0].text = 'other tab';
  const marker = JSON.stringify({ v: 2, overflow: 'revision' });
  db.seed('nice-files', 'files', { ...row, base: row.marker, marker, text: JSON.stringify(data) });
  localStorage.setItem(key('one'), marker);
  const rendered = [];
  const render = () => rendered.push(texts(id));
  document.addEventListener(ChatStore.EVENT, render);
  try {
    window.dispatchEvent(new StorageEvent('storage', { key: key('one'), newValue: marker }));
    await ChatStore.pending();
    expect(rendered).toEqual([['other tab']]);
  } finally { document.removeEventListener(ChatStore.EVENT, render); }
});

it('keeps overflow on an aborted import and retires it after a successful one', async () => {
  full = true;
  const { id } = ChatStore.createChat();
  add(id, 'old');
  await restart();
  const data = JSON.parse(ChatStore.exportRecord());
  data.messages[id][0].text = 'new';
  const file = new File([JSON.stringify({ version: '1.0', localStorage: { [key('one')]: JSON.stringify(data) } })], 'test.json');
  vi.stubGlobal('Confirm', { ask: async () => true });
  const reload = vi.spyOn(DataIO, '_reload').mockImplementation(() => {});
  DataIO.importData(file);
  await vi.waitFor(() => expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not import' })));
  expect(reload).not.toHaveBeenCalled();
  await restart();
  expect(texts(id)).toEqual(['old']);
  full = false;
  DataIO.importData(file);
  await vi.waitFor(() => expect(reload).toHaveBeenCalled());
  await restart();
  expect(texts(id)).toEqual(['new']);
  expect(db.rows('nice-files', 'files')).toEqual([]);
});

it('recovers several committed edits even if localStorage rolled back multiple writes on crash', async () => {
  const { id } = ChatStore.createChat();
  add(id, 'initial');
  const old = localStorage.getItem(key('one'));
  full = true;
  add(id, 'second');
  await ChatStore.pending();
  const pointer = localStorage.getItem(key('one'));
  add(id, 'third');
  await ChatStore.pending();
  add(id, 'fourth');
  await ChatStore.pending();
  for (const raw of [old, pointer]) {
    real.call(localStorage, key('one'), raw);
    await restart();
    expect(texts(id)).toEqual(['initial', 'second', 'third', 'fourth']);
  }
});

it('completes a guest transfer to the right account across a fast user switch', async () => {
  State.set('user', null);
  ChatStore.init();
  const { id } = ChatStore.createChat();
  add(id, 'guest');
  await FileStore.put('fixture', [{ name: 'test.txt', kind: 'text', text: 'guest' }]);
  full = true;
  State.set('user', { id: 'one' });
  State.set('user', { id: 'two' });
  await ChatStore.pending();
  State.set('user', null);
  expect(ChatStore.chats()).toEqual([]);
  State.set('user', { id: 'two' });
  expect(ChatStore.chats()).toEqual([]);
  expect((await FileStore.getMany(['fixture'])).size).toBe(0);
  State.set('user', { id: 'one' });
  expect(texts(id)).toEqual(['guest']);
  expect((await FileStore.getMany(['fixture'])).size).toBe(1);
});

it('sends an offline deletion once without resurrecting an old chat after another restart', async () => {
  ChatSync.setEnabled(true);
  const { id } = ChatStore.createChat();
  add(id, 'gone');
  const other = ChatStore.createChat();
  add(other.id, 'keep');
  await ChatSync.sync();
  online = false;
  table.writes = [];
  full = 'all';
  ChatStore.deleteChat(id);
  await restart();
  expect(ChatStore.chat(id)).toBeNull();
  online = true;
  await ChatSync.sync();
  await restart();
  await ChatSync.sync();
  expect(table.writes).toEqual(['chat:' + id + ' (deleted)']);
  expect(ChatStore.chat(id)).toBeNull();
  expect(texts(other.id)).toEqual(['keep']);
});

it('can reconnect while the local save is still in flight', async () => {
  online = false;
  full = true;
  ChatSync.setEnabled(true);
  const { id } = ChatStore.createChat();
  add(id, 'before reconnect');
  online = true;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  table.gate = () => gate;
  const round = ChatSync.sync();
  await ChatStore.pending();
  release();
  expect(await round).toBe(true);
  await restart();
  await ChatSync.sync();
  expect(table.writes).toEqual(['chat:' + id]);
  expect(texts(id)).toEqual(['before reconnect']);
});
