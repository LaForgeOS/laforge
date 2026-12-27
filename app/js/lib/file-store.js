/* ═══════════════════════════════════════════════════════════════════
   NICE — FileStore
   The files sent with a chat message, kept on this device (IndexedDB) by
   the message's id, so they stay in the conversation after a reload: a
   later question can be about them, and Retry and Edit can send them
   again. ChatStore uses this database too when a chat list grows too
   large for localStorage.
   Each account's files are its own (keyed by user id). prune() lets go of
   the files of messages no longer kept, then, past MAX_BYTES, the oldest
   of those the account has a copy of.
   Where IndexedDB can't open (private windows in some browsers, tests),
   every call answers as if nothing were kept, and the user is told once
   that pictures and files last only as long as the page.
   When the account syncs chats, FileSync keeps a copy in the account too:
   put() sends a file up, and getMany() fetches one this device lacks.
   takeSignedOut() gives the files kept while signed out to the account
   that signs in, with the chats they belong to (ChatStore).
   clearAll() lets go of the whole store, every account's (Delete Account).
═══════════════════════════════════════════════════════════════════ */
const FileStore = (() => {
  const MAX_BYTES = 200 * 1024 * 1024;
  const _db = Utils.bigStore('nice-files', 'files', (db) => db.createObjectStore('files', { keyPath: 'key' }).createIndex('user', 'user'));
  const _tx = _db.run;

  function _user() {
    const u = typeof State !== 'undefined' ? State.get('user') : null;
    return (u && u.id) || 'guest';
  }
  const _key = (user, msgId) => user + ':' + msgId;

  function _req(r) {
    return new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  }

  // Said once: a file kept neither here nor in the account goes with the page.
  let _told = false;
  function _sayNotKept() {
    if (_told || typeof Notify === 'undefined') return;
    _told = true;
    Notify.send({ title: 'Pictures and files not saved', message: `This ${Utils.here()} has no room to keep them. Download the ones you want before you close the page.`, type: 'error', persistent: true });
  }

  const _size = (files) => files.reduce((n, f) => n + String(f.dataUrl || '').length + String(f.text || '').length, 0);

  /** Keeps a message's files: { kind, name, text | dataUrl } each.
      { synced: true }: they came from the account, so don't go back up. */
  async function put(msgId, files, opts) {
    if (!msgId || !Array.isArray(files) || !files.length) return false;
    const user = _user();
    const kept = files.map(f => ({ kind: f.kind, name: f.name, ...(f.text != null ? { text: String(f.text) } : {}), ...(f.dataUrl ? { dataUrl: String(f.dataUrl) } : {}) }));
    const done = await _tx('readwrite', (os) => _req(os.put({ key: _key(user, msgId), user, msg: msgId, at: Date.now(), size: _size(kept), files: kept })));
    if (!(opts && opts.synced)) {
      const up = typeof FileSync !== 'undefined' ? FileSync.upload(msgId, kept) : false;
      if (done === null) Promise.resolve(up).then((ok) => { if (!ok) _sayNotKept(); });
    }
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

  /** Lets go of this account's files for messages not in keepIds (kept over
      an hour), then, past MAX_BYTES, of the oldest the account has a copy
      of (getMany brings one back). One kept nowhere else stays. */
  async function prune(keepIds) {
    const keep = new Set(keepIds || []);
    const user = _user();
    // A message just sent in another tab may not be in this tab's copy
    // of the chats yet: files kept in the last hour stay.
    const recent = Date.now() - 60 * 60 * 1000;
    const live = [];
    // One row at a time: together they can be more than the page has memory for.
    await _tx('readwrite', (os) => new Promise((resolve, reject) => {
      const r = os.index('user').openCursor(user);
      r.onerror = () => reject(r.error);
      r.onsuccess = () => {
        const at = r.result;
        if (!at) { resolve(); return; }
        const row = at.value;
        if (keep.has(row.msg) || row.at > recent) live.push({ key: row.key, msg: row.msg, at: row.at, size: row.size || 0, files: (row.files || []).length });
        else os.delete(row.key);
        at.continue();
      };
    }));
    let total = live.reduce((n, r) => n + r.size, 0);
    if (total <= MAX_BYTES || typeof FileSync === 'undefined') return;
    const safe = await FileSync.kept();
    const go = [];
    for (const row of live.sort((a, b) => a.at - b.at)) {
      if (total <= MAX_BYTES) break;
      if ((safe.get(row.msg) || 0) < row.files) continue;
      go.push(row.key);
      total -= row.size;
    }
    if (go.length) await _tx('readwrite', (os) => Promise.all(go.map(k => _req(os.delete(k)))));
  }

  /** The files kept while signed out go to the account now signed in, as
      its chats did (ChatStore): each is kept under the account instead, and
      the guest's copy goes. One the account already has under the same
      message stays the account's. With sync on, each goes up as a new
      file does (put). Resolves to the message ids moved. */
  async function takeSignedOut(user = _user()) {
    // ChatStore captures the owner at sign-in. Another account could be
    // active by the time an asynchronous save completes.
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

  // One overflow record per chat list. Attachment keys always contain a
  // colon, and their user index holds an account id or 'guest'. Use neither
  // of those namespaces: pruning, file sync and guest file moves must never
  // see these records. Deleting the database still clears both kinds.
  const COPIES = ':chat-lists:';
  const chatCopies = () => _tx('readonly', os => _req(os.index('user').getAll(COPIES)));
  const chatCopy = key => _tx('readonly', os => _req(os.get(key)));
  function putChatCopy(row) {
    return _tx('readwrite', os => {
      const written = _req(os.put({ ...row, user: COPIES }));
      // Submit the transaction immediately. A reload can tear down this
      // document before the success callback that normally starts commit.
      os.transaction?.commit?.();
      return written;
    });
  }
  const removeChatCopy = key => _tx('readwrite', os => _req(os.delete(key)));

  /** Lets go of every file kept on this device, for every account (Delete
      Account). True once they are gone (Utils.bigStore). */
  async function clearAll() {
    if (typeof ChatStore !== 'undefined') ChatStore.clearCopies?.();
    // A tab that won't close can block deleteDatabase and queue subsequent
    // opens behind it. Empty the store first, including chat overflow rows.
    let empty = await _tx('readwrite', async os => {
      await _req(os.clear());
      return (await _req(os.count())) === 0;
    });
    if (empty !== true) {
      // A failed clear can abort its transaction. Try the keys in a fresh
      // transaction, without loading any attachment data into memory.
      empty = await _tx('readwrite', async os => {
        const keys = await _req(os.getAllKeys());
        for (const key of keys) {
          try { os.delete(key); } catch { /* verify what remains below */ }
        }
        return (await _req(os.count())) === 0;
      });
    }
    // A pending database deletion queues every subsequent open behind
    // it, including chat restoration at startup. A verified clear is final.
    return empty === true || await _db.drop();
  }

  function _reset() { _db.reset(); _told = false; }

  return { put, getMany, remove, prune, takeSignedOut, clearAll, chatCopies, chatCopy, putChatCopy, removeChatCopy, MAX_BYTES, _reset };
})();

if (typeof window !== 'undefined') window.FileStore = FileStore;
