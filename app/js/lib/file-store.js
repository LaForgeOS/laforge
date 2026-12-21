/* ═══════════════════════════════════════════════════════════════════
   NICE — FileStore
   The files sent with a chat message, kept on this device (IndexedDB) by
   the message's id, so they stay in the conversation after a reload: a
   later question can be about them, and Retry and Edit can send them
   again. The chats themselves stay in localStorage (ChatStore), which is
   too small for images and PDFs.
   Each account's files are its own (keyed by user id). prune() lets go of
   the files of messages no longer kept, then the oldest past MAX_BYTES.
   Where IndexedDB can't open (private windows in some browsers, tests),
   every call answers as if nothing were kept.
   When the account syncs chats, FileSync keeps a copy in the account too:
   put() sends a file up, and getMany() fetches one this device lacks.
   takeSignedOut() gives the files kept while signed out to the account
   that signs in, with the chats they belong to (ChatStore).
   clearAll() lets go of the whole store, every account's (Delete Account).
═══════════════════════════════════════════════════════════════════ */
const FileStore = (() => {
  const DB = 'nice-files';
  const STORE = 'files';
  const MAX_BYTES = 200 * 1024 * 1024;

  let _db = null;

  function _open() {
    if (_db) return _db;
    if (typeof indexedDB === 'undefined') return (_db = Promise.resolve(null));
    _db = new Promise((resolve) => {
      let r;
      try { r = indexedDB.open(DB, 1); } catch { resolve(null); return; }
      r.onupgradeneeded = () => {
        const os = r.result.createObjectStore(STORE, { keyPath: 'key' });
        os.createIndex('user', 'user');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    });
    return _db;
  }

  function _user() {
    const u = typeof State !== 'undefined' ? State.get('user') : null;
    return (u && u.id) || 'guest';
  }
  const _key = (user, msgId) => user + ':' + msgId;

  function _req(r) {
    return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  }

  async function _tx(mode, fn) {
    const db = await _open();
    if (!db) return null;
    try {
      const tx = db.transaction(STORE, mode);
      const out = await fn(tx.objectStore(STORE));
      await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
      return out;
    } catch { return null; }
  }

  const _size = (files) => files.reduce((n, f) => n + String(f.dataUrl || '').length + String(f.text || '').length, 0);

  /** Keeps a message's files: { kind, name, text | dataUrl } each.
      { synced: true }: they came from the account, so don't go back up. */
  async function put(msgId, files, opts) {
    if (!msgId || !Array.isArray(files) || !files.length) return false;
    const user = _user();
    const kept = files.map(f => ({ kind: f.kind, name: f.name, ...(f.text != null ? { text: String(f.text) } : {}), ...(f.dataUrl ? { dataUrl: String(f.dataUrl) } : {}) }));
    const done = await _tx('readwrite', (os) => _req(os.put({ key: _key(user, msgId), user, msg: msgId, at: Date.now(), size: _size(kept), files: kept })));
    if (!(opts && opts.synced) && typeof FileSync !== 'undefined') FileSync.upload(msgId, kept);
    return done !== null;
  }

  /** The files kept for these messages, by message id (those found only):
      on this device, else in the account. { local: true }: this device only. */
  async function getMany(msgIds, opts) {
    const out = new Map();
    const ids = [...new Set((msgIds || []).filter(Boolean))];
    if (!ids.length) return out;
    const user = _user();
    await _tx('readonly', async (os) => {
      const rows = await Promise.all(ids.map(id => _req(os.get(_key(user, id))).catch(() => null)));
      rows.forEach((row, i) => { if (row && Array.isArray(row.files)) out.set(ids[i], row.files); });
    });
    const missing = ids.filter(id => !out.has(id));
    if (missing.length && !(opts && opts.local) && typeof FileSync !== 'undefined' && FileSync.on()) {
      for (const [id, files] of await FileSync.fetch(missing)) out.set(id, files);
    }
    return out;
  }

  async function remove(msgIds) {
    const user = _user();
    await _tx('readwrite', (os) => Promise.all((msgIds || []).map(id => _req(os.delete(_key(user, id))).catch(() => null))));
  }

  /** Lets go of this account's files for messages not in keepIds (kept over an hour), then the oldest past MAX_BYTES. */
  async function prune(keepIds) {
    const keep = new Set(keepIds || []);
    const user = _user();
    await _tx('readwrite', async (os) => {
      const rows = await _req(os.index('user').getAll(user));
      const live = [];
      // A message just sent in another tab may not be in this tab's copy
      // of the chats yet: files kept in the last hour stay.
      const recent = Date.now() - 60 * 60 * 1000;
      for (const row of rows || []) {
        if (keep.has(row.msg) || row.at > recent) live.push(row);
        else os.delete(row.key);
      }
      let total = live.reduce((n, r) => n + (r.size || 0), 0);
      live.sort((a, b) => a.at - b.at);
      for (const row of live) {
        if (total <= MAX_BYTES) break;
        os.delete(row.key);
        total -= row.size || 0;
      }
    });
  }

  /** The files kept while signed out go to the account now signed in, as
      its chats did (ChatStore): each is kept under the account instead, and
      the guest's copy goes. One the account already has under the same
      message stays the account's. With sync on, each goes up as a new
      file does (put). Resolves to the message ids moved. */
  async function takeSignedOut() {
    const user = _user();
    if (user === 'guest') return [];
    const moved = [];
    const done = await _tx('readwrite', async (os) => {
      const rows = (await _req(os.index('user').getAll('guest'))) || [];
      const have = await Promise.all(rows.map(row => _req(os.getKey(_key(user, row.msg))).catch(() => null)));
      rows.forEach((row, i) => {
        if (have[i] === undefined || have[i] === null) {
          os.put({ ...row, key: _key(user, row.msg), user });
          moved.push(row);
        }
        os.delete(row.key);
      });
      return true;
    });
    if (done !== true) return [];
    // One at a time, as put() would have sent them.
    if (moved.length && typeof FileSync !== 'undefined') {
      (async () => { for (const row of moved) { if (_user() !== user) break; await FileSync.upload(row.msg, row.files); } })().catch(() => {});
    }
    return moved.map(row => row.msg);
  }

  /** Lets go of every file kept on this device, for every account: the
      whole store goes (Delete Account). True once it is gone; false when
      it couldn't be, or another tab still has it open (it goes when that
      tab closes). */
  async function clearAll() {
    const db = _db ? await _db : null;
    if (db) { try { db.close(); } catch { /* closed already */ } }
    _db = null;
    if (typeof indexedDB === 'undefined') return false;
    return new Promise((resolve) => {
      let r;
      try { r = indexedDB.deleteDatabase(DB); } catch { resolve(false); return; }
      r.onsuccess = () => resolve(true);
      r.onerror = () => resolve(false);
      r.onblocked = () => resolve(false);
    });
  }

  function _reset() { _db = null; }

  return { put, getMany, remove, prune, takeSignedOut, clearAll, MAX_BYTES, _reset };
})();

if (typeof window !== 'undefined') window.FileStore = FileStore;
