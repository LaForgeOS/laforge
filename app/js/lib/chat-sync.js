/* ═══════════════════════════════════════════════════════════════════
   NICE — ChatSync
   A signed-in account's projects, chats and memory notes on every device.
   Each project, each chat with its messages, and the notes (MemoryStore)
   are one row each in chat_sync_items (ChatStore.syncItems); ChatSync reads the rows other devices changed
   and writes the items this one changed, a moment after each change, when
   the page comes back into view and once a minute while it is open.

   What this device last synced of each item is kept (its hash, and the
   row's time), so it knows what changed here and what changed elsewhere.
   An item changed on one side only goes to the other. A chat changed on
   both keeps the messages of both, by id, and notes changed on both keep
   the notes of both; a project changed on both keeps this device's. A reply still being written waits until it is done.
   The files of synced chats go with them, in the account's storage (FileSync).

   Off until the account turns it on, on each device (Settings › Chats):
   until then nothing about a chat leaves the device.
═══════════════════════════════════════════════════════════════════ */
const ChatSync = (() => {
  const TABLE = 'chat_sync_items';
  const PUSH_WAIT = 2000;
  const PULL_EVERY = 60000;
  // Rows are stamped when their write begins, so one committed a little
  // late can carry an earlier time than one already read: each read looks
  // back this far, and rows it already has are passed over.
  const OVERLAP_MS = 120000;
  const PAGE = 500;
  const BATCH_CHARS = 2000000;

  let _uid = null;
  let _timer = 0;
  let _poll = 0;
  let _running = null;
  let _again = false;
  let _applying = false;
  let _started = false;

  const _client = () => (typeof SB !== 'undefined' && SB.client) || null;
  const _userId = () => { const u = typeof State !== 'undefined' ? State.get('user') : null; return (u && u.id) || null; };
  const _key = (it) => it.kind + ':' + it.id;

  function _readState(uid) {
    try {
      const s = JSON.parse(localStorage.getItem(Utils.KEYS.chatSync(uid)) || 'null');
      if (s && typeof s === 'object' && s.items && typeof s.items === 'object') return s;
    } catch { /* a fresh start */ }
    return { pulled: null, items: {} };
  }
  function _writeState(uid, s) {
    try { localStorage.setItem(Utils.KEYS.chatSync(uid), JSON.stringify(s)); } catch { /* next time */ }
  }

  // FNV-1a over the item's JSON: enough to tell a changed item from the same one.
  function hash(v) {
    const s = JSON.stringify(v);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16) + ':' + s.length;
  }

  const _pending = (it) => it.kind === 'chat' && it.data.messages.some(m => m.status === 'pending');

  // Everything synced: ChatStore's projects and chats, and the memory notes
  // (MemoryStore) as one item.
  const MEMORY_ITEM = 'notes';
  const _hasMemory = () => typeof MemoryStore !== 'undefined' && typeof MemoryStore.syncData === 'function';
  function _items() {
    const out = ChatStore.syncItems();
    if (_hasMemory()) out.push({ kind: 'memory', id: MEMORY_ITEM, data: MemoryStore.syncData() });
    return out;
  }
  function _apply(changes) {
    const chats = changes.filter(x => x.kind !== 'memory');
    if (chats.length) ChatStore.applySync(chats);
    const notes = changes.find(x => x.kind === 'memory' && !x.deleted);
    if (notes && _hasMemory()) MemoryStore.applySync(notes.data);
  }

  // A chat changed here and elsewhere: the messages of both, by id (this
  // device's copy of one both have), in order; the chat's newer details.
  function merge(local, remote) {
    const byId = new Map(remote.data.messages.map(m => [m.id, m]));
    for (const m of local.data.messages) byId.set(m.id, m);
    const messages = [...byId.values()].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    const newer = String(local.data.chat.updated_at || '') >= String(remote.data.chat.updated_at || '') ? local.data.chat : remote.data.chat;
    return { kind: 'chat', id: local.id, data: { chat: { ...newer, id: local.id }, messages } };
  }

  // Notes changed here and elsewhere: the notes of both, by id (this
  // device's copy of one both have), this device's switch.
  function mergeMemory(local, remote) {
    const byId = new Map(((remote.data && remote.data.items) || []).map(x => [x.id, x]));
    for (const x of local.data.items) byId.set(x.id, x);
    const items = [...byId.values()].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    return { kind: 'memory', id: local.id, data: { on: local.data.on, items } };
  }

  // The rows other devices wrote since the last read, in pages.
  async function _pullRows(c, since) {
    const rows = [];
    let cursor = since ? new Date(new Date(since).getTime() - OVERLAP_MS).toISOString() : null;
    let first = true;
    for (;;) {
      let q = c.from(TABLE).select('kind,item_id,data,deleted,updated_at').order('updated_at', { ascending: true }).limit(PAGE);
      if (cursor) q = first ? q.gte('updated_at', cursor) : q.gt('updated_at', cursor);
      const { data, error } = await q;
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < PAGE) break;
      cursor = data[data.length - 1].updated_at;
      first = false;
    }
    return rows;
  }

  async function _pull(c, st) {
    const rows = await _pullRows(c, st.pulled);
    if (!rows.length) return;
    const local = new Map(_items().map(it => [_key(it), it]));
    const changes = [];
    const taken = new Set(); // items taken as they came, not merged
    for (const r of rows) {
      const key = r.kind + ':' + r.item_id;
      if (r.updated_at > (st.pulled || '')) st.pulled = r.updated_at;
      const had = st.items[key];
      if (had && had.at === r.updated_at) continue; // this device's own write, or one it has
      const mine = local.get(key);
      const dirty = mine ? (!had || had.hash !== hash(mine) || _pending(mine)) : !!(had && !had.deleted);
      if (r.deleted) {
        // Gone elsewhere: gone here too, unless this device changed it since.
        if (!(dirty && mine)) changes.push({ kind: r.kind, id: r.item_id, deleted: true });
        st.items[key] = { hash: null, deleted: true, at: r.updated_at };
        continue;
      }
      const theirs = { kind: r.kind, id: r.item_id, data: r.data };
      st.items[key] = { hash: hash(theirs), at: r.updated_at };
      if (!dirty) { changes.push(theirs); taken.add(key); }
      else if (mine && r.kind === 'chat') changes.push(merge(mine, theirs));
      else if (mine && r.kind === 'memory') changes.push(mergeMemory(mine, theirs));
      // Otherwise this device's change (or its delete) goes out next.
    }
    if (changes.length) {
      _applying = true;
      try { _apply(changes); } finally { _applying = false; }
      // An item taken as it came is now what this device last synced, as
      // this device keeps it; a merged one differs, so it goes out next.
      for (const it of _items()) if (taken.has(_key(it))) st.items[_key(it)].hash = hash(it);
    }
  }

  async function _push(c, uid, st) {
    const out = [];
    const seen = new Set();
    for (const it of _items()) {
      const k = _key(it);
      seen.add(k);
      if (_pending(it)) continue;
      const h = hash(it);
      const had = st.items[k];
      if (had && !had.deleted && had.hash === h) continue;
      // No notes, never synced: nothing to tell the other devices.
      if (it.kind === 'memory' && !it.data.items.length && !had) continue;
      out.push({ k, h, row: { user_id: uid, kind: it.kind, item_id: it.id, data: it.data, deleted: false } });
    }
    for (const [k, had] of Object.entries(st.items)) {
      if (seen.has(k) || had.deleted) continue;
      const at = k.indexOf(':');
      out.push({ k, h: null, row: { user_id: uid, kind: k.slice(0, at), item_id: k.slice(at + 1), data: {}, deleted: true } });
    }
    // In batches of about BATCH_CHARS, so one long chat never holds up the rest.
    let batch = [], size = 0;
    const send = async () => {
      if (!batch.length) return;
      const { data, error } = await c.from(TABLE).upsert(batch.map(b => b.row), { onConflict: 'user_id,kind,item_id' }).select('kind,item_id,updated_at');
      if (error) throw error;
      for (const r of data || []) {
        const b = batch.find(x => x.row.kind === r.kind && x.row.item_id === r.item_id);
        if (b) st.items[b.k] = b.h ? { hash: b.h, at: r.updated_at } : { hash: null, deleted: true, at: r.updated_at };
      }
      batch = []; size = 0;
    };
    for (const b of out) {
      if (b.row.kind === 'memory') continue;
      const n = JSON.stringify(b.row.data).length;
      if (n > 4900000) continue; // over a row's limit: kept on this device only
      if (size + n > BATCH_CHARS) await send();
      batch.push(b); size += n;
    }
    await send();
    // The notes on their own: if they can't go, the chats still went.
    const notes = out.find(b => b.row.kind === 'memory');
    if (notes) { batch = [notes]; try { await send(); } catch { batch = []; } }
  }

  /** Whether this device syncs the signed-in account's chats. */
  function enabled() { const uid = _userId(); return !!uid && _readState(uid).on === true; }

  /** Turns sync on or off on this device. Off forgets what was synced, so
      turning it on again starts afresh (and merges). */
  function setEnabled(on) {
    const uid = _userId();
    if (!uid) return false;
    _writeState(uid, on ? { ..._readState(uid), on: true } : { pulled: null, items: {} });
    if (on) sync();
    return true;
  }

  /** One round: read what changed elsewhere, then send what changed here. */
  async function sync() {
    if (_running) { _again = true; return _running; }
    const uid = _userId();
    const c = _client();
    if (!uid || !c || !enabled() || (typeof SB !== 'undefined' && SB.isOnline && !SB.isOnline())) return false;
    _running = (async () => {
      const st = _readState(uid);
      try {
        await _pull(c, st);
        if (_userId() !== uid) return false;
        await _push(c, uid, st);
        // With this device's chats now up to date, its files are tidied too.
        if (typeof FileSync !== 'undefined') FileSync.tidy();
        return true;
      } catch (e) {
        // Offline, signed out, or the table not there yet: the next round tries again.
        return false;
      } finally {
        // Turned off meanwhile: what this round learnt is not kept.
        if (_userId() === uid && enabled()) _writeState(uid, st);
      }
    })();
    try { return await _running; }
    finally {
      _running = null;
      if (_again) { _again = false; _soon(); }
    }
  }

  function _soon() {
    clearTimeout(_timer);
    _timer = setTimeout(() => { _timer = 0; sync(); }, PUSH_WAIT);
  }

  function _onChange(e) {
    if (_applying || (e && e.detail && e.detail.type === 'sync')) return;
    if (enabled()) _soon();
  }

  function _onUser(user) {
    const uid = (user && user.id) || null;
    if (uid === _uid) return;
    _uid = uid;
    if (uid) sync();
  }

  function start() {
    if (_started || typeof document === 'undefined') return;
    _started = true;
    document.addEventListener(ChatStore.EVENT, _onChange);
    if (typeof MemoryStore !== 'undefined') document.addEventListener(MemoryStore.EVENT, _onChange);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
    if (typeof window !== 'undefined') window.addEventListener('online', () => sync());
    _poll = setInterval(() => { if (document.visibilityState !== 'hidden') sync(); }, PULL_EVERY);
    if (typeof State !== 'undefined') State.on('user', _onUser);
  }

  function _reset() {
    clearTimeout(_timer); clearInterval(_poll);
    _timer = 0; _poll = 0; _running = null; _again = false; _applying = false; _uid = null;
    if (_started && typeof document !== 'undefined') {
      document.removeEventListener(ChatStore.EVENT, _onChange);
      if (typeof MemoryStore !== 'undefined') document.removeEventListener(MemoryStore.EVENT, _onChange);
    }
    if (_started && typeof State !== 'undefined' && State.off) State.off('user', _onUser);
    _started = false;
  }

  return { start, sync, enabled, setEnabled, hash, merge, mergeMemory, TABLE, _reset };
})();

if (typeof window !== 'undefined') window.ChatSync = ChatSync;
