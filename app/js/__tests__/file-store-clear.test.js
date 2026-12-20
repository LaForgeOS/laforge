/**
 * FileStore.clearAll (lib/file-store.js): Delete Account lets go of every
 * file kept on this device. Pinned: the whole store is deleted, an open
 * connection is closed first (it would block the delete), and a delete that
 * fails or is blocked by another tab answers false without throwing.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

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

  it('answers false, without throwing, when the delete fails or another tab blocks it', async () => {
    for (const end of ['error', 'blocked']) {
      globalThis.indexedDB = fakeIDB(end);
      expect(await FileStore.clearAll()).toBe(false);
    }
    globalThis.indexedDB = { deleteDatabase: () => { throw new Error('denied'); } };
    expect(await FileStore.clearAll()).toBe(false);
  });
});
