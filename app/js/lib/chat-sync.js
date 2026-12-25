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

   What was synced is only written down while the chats themselves are
   saved. On a device whose storage is full (ChatStore.unsaved) it is kept
   in memory instead, so a restart finds the record as it was when the
   chats were last saved, and takes the rest back from the account.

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
  // The table keeps a row under 5,000,000 bytes, and turns away a write
  // that breaks one of its checks with this code.
  const ROW_BYTES = 4900000;
  const REFUSED = '23514';
  const GONE = 'deleted'; // what _refused keeps for a refused delete

  let _uid = null;
  let _timer = 0;
  let _poll = 0;
  let _running = null;
  let _again = false;
  let _applying = false;
  let _started = false;
  // What was synced while the chats could not be saved: { uid, st, run },
  // run being ChatStore's number for that stretch of unsaved changes.
  let _held = null;
  // Rows the table refused, by item, with the hash refused: not sent again
  // until the item changes.
  let _refused = new Map();
  // Goes up when what was synced is forgotten (sync turned on or off, an
  // import): a round begun before then keeps nothing.
  let _epoch = 0;

  const _client = () => (typeof SB !== 'undefined' && SB.client) || null;
  const _userId = () => { const u = typeof State !== 'undefined' ? State.get('user') : null; return (u && u.id) || null; };
  const _key = (it) => it.kind + ':' + it.id;
  const _unsaved = () => (typeof ChatStore.unsaved === 'function' ? ChatStore.unsaved() : 0);

  function _readState(uid) {
    try {
      const s = JSON.parse(localStorage.getItem(Utils.KEYS.chatSync(uid)) || 'null');
      if (s && typeof s === 'object' && s.items && typeof s.items === 'object') return s;
    } catch { /* a fresh start */ }
    return { pulled: null, items: {} };
  }
  function _writeState(uid, s) {
    try { localStorage.setItem(Utils.KEYS.chatSync(uid), JSON.stringify(s)); return true; } catch { return false; /* next time */ }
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
  const NOTES_KEY = 'memory:' + MEMORY_ITEM;
  const _hasMemory = () => typeof MemoryStore !== 'undefined' && typeof MemoryStore.syncData === 'function';
  function _items() {
    const out = ChatStore.syncItems();
    if (_hasMemory()) out.push({ kind: 'memory', id: MEMORY_ITEM, data: MemoryStore.syncData() });
    return out;
  }
  // False when the notes could not be written (storage full).
  function _apply(changes) {
    const chats = changes.filter(x => x.kind !== 'memory');
    if (chats.length) ChatStore.applySync(chats);
    // Only notes shaped like notes, so a no from MemoryStore means storage.
    const notes = changes.find(x => x.kind === 'memory' && !x.deleted && x.data && Array.isArray(x.data.items));
    if (notes && _hasMemory()) return MemoryStore.applySync(notes.data) !== false;
    return true;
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

  // `gone` says whether the round no longer stands (the account changed
  // while the rows were on their way). `round.notes` is set false when the
  // notes read could not be written here.
  async function _pull(c, st, gone, round) {
    const rows = await _pullRows(c, st.pulled);
    // Before anything is read or written: the stores now belong to whoever
    // is signed in, and these rows may be another account's.
    if (gone()) return;
    if (!rows.length) return;
    const was = { pulled: st.pulled, notes: st.items[NOTES_KEY] };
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
      let kept = true;
      _applying = true;
      try { kept = _apply(changes); } finally { _applying = false; }
      // An item taken as it came is now what this device last synced, as
      // this device keeps it; a merged one differs, so it goes out next.
      for (const it of _items()) if (taken.has(_key(it))) st.items[_key(it)].hash = hash(it);
      // The notes could not be written: they are read again next round, and
      // this device's are not sent over the ones it could not take.
      if (!kept) {
        st.pulled = was.pulled;
        if (was.notes) st.items[NOTES_KEY] = was.notes; else delete st.items[NOTES_KEY];
        round.notes = false;
      }
    }
  }

  // A row's size as the table counts it: bytes, not characters. No text
  // takes more than three bytes a character, so a short one is not measured.
  function _bytes(s) {
    if (s.length * 3 <= ROW_BYTES || typeof TextEncoder === 'undefined') return s.length;
    return new TextEncoder().encode(s).length;
  }

  async function _push(c, uid, st, round) {
    const out = [];
    const seen = new Set();
    for (const it of _items()) {
      const k = _key(it);
      seen.add(k);
      if (_pending(it)) continue;
      if (it.kind === 'memory' && round.notes === false) continue;
      const h = hash(it);
      const had = st.items[k];
      if (had && !had.deleted && had.hash === h) continue;
      if (_refused.get(k) === h) continue;
      // No notes, never synced: nothing to tell the other devices.
      if (it.kind === 'memory' && !it.data.items.length && !had) continue;
      out.push({ k, h, row: { user_id: uid, kind: it.kind, item_id: it.id, data: it.data, deleted: false } });
    }
    for (const [k, had] of Object.entries(st.items)) {
      if (seen.has(k) || had.deleted || _refused.get(k) === GONE) continue;
      const at = k.indexOf(':');
      out.push({ k, h: null, row: { user_id: uid, kind: k.slice(0, at), item_id: k.slice(at + 1), data: {}, deleted: true } });
    }
    // In batches of about BATCH_CHARS, so one long chat never holds up the rest.
    let batch = [], size = 0;
    const write = async (list) => {
      const { data, error } = await c.from(TABLE).upsert(list.map(b => b.row), { onConflict: 'user_id,kind,item_id' }).select('kind,item_id,updated_at');
      if (error) throw error;
      for (const r of data || []) {
        const b = list.find(x => x.row.kind === r.kind && x.row.item_id === r.item_id);
        if (b) st.items[b.k] = b.h ? { hash: b.h, at: r.updated_at } : { hash: null, deleted: true, at: r.updated_at };
      }
    };
    // One row the table will not take fails the whole request: its rows
    // then go one at a time, so only that one stays behind, and it is not
    // sent again as it is. Any other failure (offline, signed out) ends
    // the round, as before.
    const alone = async (b) => {
      try { await write([b]); }
      catch (e) {
        if (!e || e.code !== REFUSED) throw e;
        _refused.set(b.k, b.h || GONE);
      }
    };
    const send = async () => {
      if (!batch.length) return;
      const list = batch;
      batch = []; size = 0;
      if (list.length === 1) return alone(list[0]);
      try { await write(list); }
      catch (e) {
        if (!e || e.code !== REFUSED) throw e;
        for (const b of list) await alone(b);
      }
    };
    for (const b of out) {
      if (b.row.kind === 'memory') continue;
      const json = JSON.stringify(b.row.data);
      if (_bytes(json) > ROW_BYTES) continue; // over a row's limit: kept on this device only
      const n = json.length;
      if (size + n > BATCH_CHARS) await send();
      batch.push(b); size += n;
    }
    await send();
    // The notes on their own: if they can't go, the chats still went.
    const notes = out.find(b => b.row.kind === 'memory');
    if (notes) { batch = [notes]; try { await send(); } catch { batch = []; } }
  }

  // What was synced is forgotten: nothing held in memory, and a round on
  // its way keeps nothing. The record that starts afresh carries a new
  // `born`, so a round on its way in another tab keeps nothing either.
  function _afresh() { _epoch++; _held = null; _refused = new Map(); }
  const _born = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /** Whether this device syncs the signed-in account's chats. */
  function enabled() { const uid = _userId(); return !!uid && _readState(uid).on === true; }

  /** Turns sync on or off on this device. Off forgets what was synced, so
      turning it on again starts afresh (and merges). False when it could
      not be done (signed out, or the switch could not be saved: the user
      is told, as ChatStore tells of chats it could not save). */
  function setEnabled(on) {
    const uid = _userId();
    if (!uid) return false;
    if (!on) _afresh();
    _writeState(uid, on ? { ..._readState(uid), on: true, asked: true } : { pulled: null, items: {}, born: _born(), asked: true });
    _closeAsk();
    if (on) sync();
    const done = enabled() === !!on;
    if (!done && typeof Notify !== 'undefined') {
      Notify.send({ title: on ? 'Sync chats not turned on' : 'Sync chats not turned off', message: `This ${Utils.here()} is out of storage, so the switch could not be saved.`, type: 'error' });
    }
    return done;
  }

  /** The chats on this device are about to be replaced from a file (DataIO's
      import): what was synced is forgotten, as when sync is turned off and
      on, so the next round merges them with the account's. Otherwise every
      chat the file lacks would be sent as deleted. False if that could not
      be written down, and then the chats must not be replaced. */
  function forget() {
    const uid = _userId();
    _afresh();
    if (!uid || _readState(uid).on !== true) return true;
    return _writeState(uid, { pulled: null, items: {}, on: true, born: _born() });
  }

  // Asking a device once: an account that syncs on another device is asked,
  // on a device where sync is off, whether this one should sync too. The
  // answer is kept on the device, so it is asked once; Settings › Chats
  // still turns it on or off.
  //
  // It stands in the app's strip of banners (nice.js: _banners), which moves
  // the page down. As a pop-up it stayed over the first lines of every page.
  const ASK_ID = 'chat-sync-ask';
  const _ask = () => (typeof document === 'undefined' ? null : document.getElementById(ASK_ID));
  let _asking = false;
  let _banners = null;
  function _closeAsk() {
    const el = _ask();
    if (!el) return;
    if (_banners) _banners.remove(ASK_ID); else el.remove();
  }
  function _showAsk(uid) {
    const el = document.createElement('div');
    el.id = ASK_ID;
    el.className = 'app-banner update-banner chat-sync-ask';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'Sync chats');
    el.innerHTML = `
      <span>Sync your chats to this device? You can change this later in Settings.</span>
      <button type="button" class="btn btn-xs btn-primary" data-answer="yes">Sync</button>
      <button type="button" class="btn btn-xs" data-answer="no">Not now</button>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-answer]');
      if (!b) return;
      if (_userId() !== uid) { _closeAsk(); return; }
      if (b.dataset.answer === 'yes') setEnabled(true);
      else { _writeState(uid, { ..._readState(uid), asked: true }); _closeAsk(); }
    });
    (_banners ? _banners.stack() : document.body).appendChild(el);
    if (_banners) _banners.resized();
  }

  /** Asks this device once whether to sync, when sync is off here and the
      account has synced on another device. True when it asked. */
  async function offerOnce() {
    const uid = _userId();
    const c = _client();
    if (_asking || !uid || !c || typeof document === 'undefined') return false;
    const st = _readState(uid);
    if (st.on === true || st.asked === true || _ask()) return false;
    if (typeof SB !== 'undefined' && SB.isOnline && !SB.isOnline()) return false;
    _asking = true;
    try {
      const { data, error } = await c.from(TABLE).select('item_id').limit(1);
      if (error || !data || !data.length) return false;
      // Signed out, turned on or answered while the read was on its way.
      const now = _readState(uid);
      if (_userId() !== uid || now.on === true || now.asked === true) return false;
      _showAsk(uid);
      return true;
    } catch { return false; } finally { _asking = false; }
  }

  /** One round: read what changed elsewhere, then send what changed here. */
  async function sync() {
    if (_running) { _again = true; return _running; }
    const uid = _userId();
    const c = _client();
    if (!uid || !c || !enabled() || (typeof SB !== 'undefined' && SB.isOnline && !SB.isOnline())) return false;
    _running = (async () => {
      // While the chats cannot be saved, the round goes on from what the
      // last one held in memory, as long as it is the same stretch of
      // unsaved changes; storage has what matches the saved chats.
      const run = _unsaved();
      const epoch = _epoch;
      const st = run && _held && _held.uid === uid && _held.run === run ? _held.st : _readState(uid);
      _held = null;
      const round = { notes: true };
      // The stretch of unsaved changes this round counts on: the one it
      // began with, or the first that begins while it runs (a change made
      // while the read was on its way, or chats read with no room to save).
      let counted = run;
      // The account changed, what was synced was forgotten, or the unsaved
      // chats this round counts on left memory (another tab's took their
      // place): the round stops, and keeps nothing.
      const gone = () => {
        const now = _unsaved();
        if (!counted) counted = now;
        return _userId() !== uid || _epoch !== epoch || (counted !== 0 && now !== counted);
      };
      // Another tab forgot what was synced (it imported a file, or turned
      // sync off): this round's record is of chats that tab replaced.
      const reborn = () => _readState(uid).born !== st.born;
      try {
        await _pull(c, st, gone, round);
        if (gone() || reborn()) return false;
        await _push(c, uid, st, round);
        // With this device's chats now up to date, its files are tidied too.
        if (typeof FileSync !== 'undefined') FileSync.tidy();
        return true;
      } catch (e) {
        // Offline, signed out, or the table not there yet: the next round tries again.
        return false;
      } finally {
        // Turned off meanwhile: what this round learnt is not kept.
        if (!gone() && enabled() && !reborn()) {
          const now = _unsaved();
          // Written down only while the chats it speaks of are saved: a
          // restart must never find more marked as synced than it has.
          if (!now) _writeState(uid, st);
          else _held = { uid, st, run: now };
        }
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
    _closeAsk();
    if (uid) { if (enabled()) sync(); else offerOnce(); }
  }

  /** banners: { stack(), remove(id), resized() }, the app's strip of them. */
  function start({ banners } = {}) {
    if (_started || typeof document === 'undefined') return;
    _started = true;
    _banners = banners || null;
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
    _held = null; _refused = new Map(); _asking = false; _banners = null;
    if (_started && typeof document !== 'undefined') {
      document.removeEventListener(ChatStore.EVENT, _onChange);
      if (typeof MemoryStore !== 'undefined') document.removeEventListener(MemoryStore.EVENT, _onChange);
    }
    if (_started && typeof State !== 'undefined' && State.off) State.off('user', _onUser);
    _started = false;
  }

  return { start, sync, enabled, setEnabled, offerOnce, forget, hash, merge, mergeMemory, TABLE, _reset };
})();

if (typeof window !== 'undefined') window.ChatSync = ChatSync;
