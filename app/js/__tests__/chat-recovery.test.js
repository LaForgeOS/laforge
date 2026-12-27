/** Both stores refuse writes. Only the page's memory holds the latest edits. */
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { fakeIDB } from './helpers/idb.js';

installViewMocks();
loadModule('lib/chat-recovery.js');
loadModule('lib/chat-store.js');
loadModule('lib/file-store.js');
loadModule('lib/data-io.js');

const key = uid => Utils.KEYS.chats(uid);
const banner = () => document.getElementById('chat-save-warning');
const add = (id, text) => ChatStore.addMessage(id, { role: 'user', text });
const messages = id => ChatStore.messages(id).map(m => m.text);
let full, db, id, write;

beforeEach(async () => {
  vi.useFakeTimers();
  db = fakeIDB();
  vi.stubGlobal('indexedDB', db);
  State.set('user', { id: 'owner' });
  ChatStore.init();
  const set = localStorage.setItem.bind(localStorage);
  write = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
    if (full && k.startsWith('nice-chats-')) throw new DOMException('full', 'QuotaExceededError');
    set(k, v);
  });
  full = false;
  id = ChatStore.createChat({ title: 'Travel' }).id;
  add(id, 'saved');
  full = db.full = true;
  add(id, 'new');
  await tick();
});

async function tick(ms = 40) {
  await vi.advanceTimersByTimeAsync(ms);
  await ChatStore.pending();
}

async function restart() {
  ChatStore._reset();
  FileStore._reset();
  const restored = ChatStore.restore();
  await tick();
  await restored;
}

afterEach(() => {
  ChatStore._reset();
  FileStore._reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('keeps one local warning with the latest unsaved edits and no temporary content', async () => {
  const warning = banner();
  expect(warning).toBeTruthy();
  expect(warning.querySelector('[role="alert"]').textContent).toMatch(/not saved on this device/i);
  expect(warning.textContent).toMatch(/1 message\b/);
  expect(warning.textContent).toContain('Travel');
  expect(warning.textContent).toMatch(/automatically/);
  expect(warning.textContent).toMatch(/reload/);
  add(id, 'newer');
  const other = ChatStore.createChat({ title: '<strong>Other</strong>' });
  add(other.id, 'third');
  const temp = ChatStore.createChat({ title: 'Secret', temporary: true });
  add(temp.id, 'temporary');
  await tick();
  expect(banner()).toBe(warning);
  expect(warning.textContent).toMatch(/3 messages/);
  expect(warning.textContent).toContain('<strong>Other</strong>');
  expect(warning.textContent).not.toContain('Secret');
  expect(Notify.send).not.toHaveBeenCalled();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
});

it.each(['localStorage', 'IndexedDB'])('automatically saves the latest snapshot to %s with no edit or reconnect', async store => {
  const oldRun = ChatStore.unsaved();
  expect(oldRun).toBeTruthy();
  add(id, 'latest');
  await tick();
  await tick(6000);
  expect(ChatStore.unsaved()).toBe(oldRun);
  expect(banner()).toBeTruthy();
  if (store === 'localStorage') full = false;
  else db.full = false;
  await tick(15000);
  expect(ChatStore.unsaved()).toBe(0);
  expect(banner()).toBeNull();
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  write.mockClear();
  await tick(65000);
  expect(write.mock.calls.filter(([k]) => k === key('owner'))).toHaveLength(0);
  await restart();
  expect(messages(id)).toEqual(['saved', 'new', 'latest']);
});

it('backs off, rechecks on focus and does not stack writes while the database is busy', async () => {
  const put = vi.spyOn(FileStore, 'putChatCopy');
  await tick(60000);
  expect(put.mock.calls.length).toBeGreaterThan(0);
  expect(put.mock.calls.length).toBeLessThanOrEqual(5);
  put.mockClear();
  db.full = false;
  window.dispatchEvent(new Event('focus'));
  window.dispatchEvent(new Event('online'));
  await tick();
  expect(put).toHaveBeenCalledTimes(1);
  expect(banner()).toBeNull();
  expect(ChatStore.unsaved()).toBe(0);
});

it('keeps edits out of another account and cancels stale callbacks', async () => {
  const oldExport = banner().querySelector('[data-export]');
  const save = vi.spyOn(Utils, 'saveFile').mockResolvedValue(true);
  State.set('user', { id: 'second' });
  full = false;
  oldExport.click();
  await tick(35000);
  expect(save).not.toHaveBeenCalled();
  expect(ChatStore.chats()).toEqual([]);
  expect(localStorage.getItem(key('second'))).toBeNull();
  expect(banner()).toBeNull();
  State.set('user', { id: 'owner' });
  expect(messages(id)).toEqual(['saved', 'new']);
  await tick(6000);
  expect(ChatStore.unsaved()).toBe(0);
  await restart();
  expect(messages(id)).toEqual(['saved', 'new']);
});

it('does not overwrite an import or resurrect a cleared list on a later retry', async () => {
  full = false;
  const file = JSON.stringify({ v: 1, projects: [], chats: [], messages: {} });
  localStorage.setItem(key('owner'), file);
  ChatStore.imported();
  await tick(60000);
  expect(localStorage.getItem(key('owner'))).toBe(file);
  expect(banner()).toBeNull();
  await restart();
  full = true;
  add(ChatStore.createChat().id, 'gone');
  await tick();
  expect(banner()).toBeTruthy();
  localStorage.clear();
  ChatStore.clearCopies();
  full = false;
  await tick(60000);
  expect(localStorage.getItem(key('owner'))).toBeNull();
  expect(banner()).toBeNull();
});

it('keeps an exportable copy without overwriting newer changes from another tab', async () => {
  full = false;
  const other = JSON.stringify({ v: 1, projects: [], chats: [], messages: {}, born: 'another-tab' });
  localStorage.setItem(key('owner'), other);
  window.dispatchEvent(new StorageEvent('storage', { key: key('owner'), newValue: other }));
  await tick(60000);
  expect(localStorage.getItem(key('owner'))).toBe(other);
  expect(messages(id)).toEqual(['saved', 'new']);
  expect(banner().textContent).toMatch(/another window/);
});

it('leaves export available after a canceled or failed save, including when storage reads fail', async () => {
  const temporary = ChatStore.createChat({ temporary: true });
  add(temporary.id, 'never export');
  await tick();
  const toast = Notify.toast = vi.fn();
  const button = banner().querySelector('[data-export]');
  const save = vi.spyOn(Utils, 'saveFile')
    .mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('out of room')).mockResolvedValue(true);
  vi.spyOn(localStorage, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
  for (let i = 0; i < 3; i++) {
    button.click();
    await tick();
    expect(button.isConnected).toBe(true);
    expect(ChatStore.unsaved()).toBeTruthy();
  }
  expect(toast).toHaveBeenCalledWith('Could not export chats', expect.any(String), 'error');
  expect(save).toHaveBeenCalledTimes(3);
  const file = save.mock.calls[2][1];
  vi.useRealTimers();
  const bytes = await new Promise(resolve => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsText(file);
  });
  expect(bytes).not.toContain('never export');
  const backup = JSON.parse(bytes);
  expect(Object.keys(backup.localStorage)).toEqual([key('owner')]);
  expect(JSON.parse(backup.localStorage[key('owner')]).messages[id].map(m => m.text)).toEqual(['saved', 'new']);
});

it('counts edits and deletions against the durable copy, not the number of retries', async () => {
  const [old] = ChatStore.messages(id);
  ChatStore.updateMessage(id, old.id, { text: 'edited' });
  ChatStore.updateMessage(id, old.id, { text: 'edited again' });
  ChatStore.createProject('Trip');
  await tick();
  expect(banner().textContent).toContain('1 new message, 1 edited message');
  expect(banner().textContent).toContain('Trip — new');
  ChatStore.removeMessage(id, old.id);
  await tick();
  expect(banner().textContent).toContain('1 new message, 1 deleted message');
  ChatStore.deleteChat(id);
  await tick();
  expect(banner().textContent).toContain('Travel — deleted');
});

it('reschedules when the timer fires during another failing write', async () => {
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  vi.spyOn(FileStore, 'putChatCopy').mockReturnValueOnce(slow);
  add(id, 'during a slow write');
  await vi.advanceTimersByTimeAsync(5500);
  release(null);
  await tick();
  full = false;
  await tick(35000);
  expect(ChatStore.unsaved()).toBe(0);
  await restart();
  expect(messages(id)).toEqual(['saved', 'new', 'during a slow write']);
});

it('does not report a temporary chat as a failed save', async () => {
  ChatStore._reset();
  const temp = ChatStore.createChat({ temporary: true });
  add(temp.id, 'discard me');
  await tick();
  expect(ChatStore.unsaved()).toBe(0);
  expect(banner()).toBeNull();
});

it('can recover an empty list after both database and localStorage access return', async () => {
  State.set('user', { id: 'empty' });
  const get = vi.spyOn(localStorage, 'getItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError'); });
  const fresh = ChatStore.createChat();
  add(fresh.id, 'recover me');
  await tick();
  expect(banner()).toBeTruthy();
  get.mockRestore();
  full = false;
  await tick(6000);
  expect(ChatStore.unsaved()).toBe(0);
  await restart();
  expect(messages(fresh.id)).toEqual(['recover me']);
});
