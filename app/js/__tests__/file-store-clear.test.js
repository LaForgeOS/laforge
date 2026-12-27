/**
 * FileStore.clearAll (lib/file-store.js): Delete Account lets go of every
 * file kept on this device. Check the committed result first.
 * Only request database deletion when individual records remain.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';
import { fakeIDB as memoryDB } from './helpers/idb.js';

installViewMocks();
loadModule('lib/file-store.js');

const real = globalThis.indexedDB;
afterEach(() => { globalThis.indexedDB = real; FileStore._reset(); });

// An IndexedDB whose open succeeds and whose delete ends as `end` says.
function fakeIDB(end) {
  const db = { close: vi.fn(), transaction: () => { throw new Error('unused'); } };
  return {
    db,
    open: vi.fn(() => { const r = {}; setTimeout(() => { r.result = db; r.onsuccess && r.onsuccess(); }); return r; }),
    deleteDatabase: vi.fn(() => { const r = {}; setTimeout(() => r['on' + end] && r['on' + end]()); return r; }),
  };
}

describe('FileStore.clearAll', () => {
  it('closes the open store, then deletes the whole of it', async () => {
    const idb = fakeIDB('success');
    globalThis.indexedDB = idb;
    await FileStore.getMany(['m1'], { local: true });   // opens it
    expect(await FileStore.clearAll()).toBe(true);
    expect(idb.db.close).toHaveBeenCalled();
    expect(idb.deleteDatabase).toHaveBeenCalledWith('nice-files');
    expect(idb.db.close.mock.invocationCallOrder[0]).toBeLessThan(idb.deleteDatabase.mock.invocationCallOrder[0]);
  });

  it.each(['normal', 'clear denied', 'all writes denied'])('verifies attachments and chat copies even if another tab blocks deletion (%s)', async mode => {
    const idb = globalThis.indexedDB = memoryDB();
    await FileStore.putChatCopy({ key: 'chat-list', text: 'overflow' });
    idb.seed('nice-files', 'files', { key: 'guest:1', user: 'guest' });
    idb.seed('nice-files', 'files', { key: 'u1:2', user: 'u1' });
    const rows = () => idb.rows('nice-files', 'files');
    expect(rows()).toHaveLength(3);
    idb.deleteDatabase = vi.fn(() => {
      const req = {};
      setTimeout(() => req.onblocked());
      return req;
    });
    idb.denyClear = mode !== 'normal';
    idb.ignoreDelete = mode === 'all writes denied';
    expect(await FileStore.clearAll()).toBe(mode !== 'all writes denied');
    expect(idb.deleteDatabase).toHaveBeenCalledTimes(mode === 'all writes denied' ? 1 : 0);
    expect(rows()).toHaveLength(mode === 'all writes denied' ? 3 : 0);
  });

  it('answers false, without throwing, when neither clearing nor deleting works', async () => {
    for (const end of ['error', 'blocked']) {
      globalThis.indexedDB = fakeIDB(end);
      expect(await FileStore.clearAll()).toBe(false);
    }
    globalThis.indexedDB = { deleteDatabase: () => { throw new Error('denied'); } };
    expect(await FileStore.clearAll()).toBe(false);
  });
});
