/**
 * FileStore.takeSignedOut (lib/file-store.js): the files and pictures of
 * chats made signed out go with those chats to the account that signs in.
 * Pinned: the guest's files are kept under the account and the guest's copy
 * goes; a file the account already has for the same message stays the
 * account's; another account's files are not touched; with sync on, each
 * moved file goes up as a new one does (FileSync.upload); signed out it does
 * nothing.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/file-store.js');

// A small IndexedDB: one store of rows by key, with the 'user' index.
function fakeIDB() {
  const rows = new Map();
  const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const db = {
    transaction: () => {
      let pending = 0;
      const tx = {};
      const req = (fn) => {
        const r = {};
        pending++;
        setTimeout(() => { r.result = fn(); pending--; r.onsuccess && r.onsuccess(); });
        return r;
      };
      tx.objectStore = () => ({
        get: (k) => req(() => copy(rows.get(k))),
        getKey: (k) => req(() => (rows.has(k) ? k : undefined)),
        put: (v) => req(() => { rows.set(v.key, copy(v)); return v.key; }),
        delete: (k) => req(() => { rows.delete(k); }),
        index: () => ({ getAll: (u) => req(() => [...rows.values()].filter(r => r.user === u).map(copy)) }),
      });
      const tick = () => { if (!pending && tx.oncomplete) tx.oncomplete(); else setTimeout(tick); };
      setTimeout(tick);
      return tx;
    },
  };
  return {
    rows,
    open: () => { const r = {}; setTimeout(() => { r.result = db; r.onsuccess && r.onsuccess(); }); return r; },
  };
}

const row = (user, msg, name) => ({ key: user + ':' + msg, user, msg, at: 1, size: 3, files: [{ kind: 'text', name, text: 'abc' }] });

const real = globalThis.indexedDB;
let idb;
beforeEach(() => {
  idb = fakeIDB();
  globalThis.indexedDB = idb;
  FileStore._reset();
  delete globalThis.FileSync;
});
afterEach(() => { globalThis.indexedDB = real; FileStore._reset(); delete globalThis.FileSync; });

describe('FileStore.takeSignedOut', () => {
  it('keeps the guest\'s files under the account that signed in, and lets the guest\'s copy go', async () => {
    for (const r of [row('guest', 'm1', 'plan.txt'), row('guest', 'm2', 'pic'), row('u1', 'm2', 'mine'), row('u2', 'm9', 'theirs')]) idb.rows.set(r.key, r);
    State.set('user', { id: 'u1' });
    const moved = await FileStore.takeSignedOut();
    expect(moved).toEqual(['m1']);
    expect([...idb.rows.keys()].sort()).toEqual(['u1:m1', 'u1:m2', 'u2:m9']);
    expect(idb.rows.get('u1:m1')).toMatchObject({ user: 'u1', msg: 'm1', files: [{ name: 'plan.txt' }] });
    // The account's own file for the same message stays its own.
    expect(idb.rows.get('u1:m2').files[0].name).toBe('mine');
    // Read back as the account's.
    expect((await FileStore.getMany(['m1'], { local: true })).get('m1')[0].name).toBe('plan.txt');
  });

  it('sends the moved files up, as new files are', async () => {
    const calls = [];
    globalThis.FileSync = { upload: vi.fn(async (k) => { calls.push(k); }), on: () => false };
    idb.rows.set('guest:m1', row('guest', 'm1', 'a'));
    idb.rows.set('guest:m2', row('guest', 'm2', 'b'));
    State.set('user', { id: 'u1' });
    await FileStore.takeSignedOut();
    await new Promise(r => setTimeout(r, 0));
    expect(calls.sort()).toEqual(['m1', 'm2']);
    expect(globalThis.FileSync.upload).toHaveBeenCalledWith('m1', [{ kind: 'text', name: 'a', text: 'abc' }]);
  });

  it('does nothing while signed out', async () => {
    idb.rows.set('guest:m1', row('guest', 'm1', 'a'));
    State.set('user', null);
    expect(await FileStore.takeSignedOut()).toEqual([]);
    expect([...idb.rows.keys()]).toEqual(['guest:m1']);
  });
});
