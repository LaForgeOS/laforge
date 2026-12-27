/* ═══════════════════════════════════════════════════════════════════
   NICE — ChatSync
   A signed-in account's projects, chats and memory notes on every device.
   Each project, each chat with its messages, and the notes (MemoryStore)
   are one row each in chat_sync_items (ChatStore.syncItems); ChatSync reads the rows other devices changed
   and writes the items this one changed, a moment after each change (at
   once when the page goes out of view), when the page comes back into view
   and once a minute while it is open.

   What this device last synced of each item is kept (its hash, and the
   row's time), so it knows what changed here and what changed elsewhere.
   An item changed on one side only goes to the other. One changed on both
   is merged: a chat keeps the messages of both, a project the files of
   both, the notes those of both, all by id, but what either took out
   stays out; and each name, model, folder and so on comes from the side
   that set it last (set_at). A reply still being written waits until it
   is done.
   A row is only written while it is still the one this device last saw.
   When another device wrote it first, it is read, merged and sent again,
   so neither device's change is written over.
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
  // The table keeps a row under 5,000,000 bytes.
  const ROW_BYTES = 4900000;
  // So does a row it can't take at all: text that isn't valid (class 22),
  // another check (23), or one over the database's own limits (54).
  const _refusal = (e) => /^(22|23|54)/.test(String((e && e.code) || ''));
  const GONE = 'deleted'; // what _refused keeps for a refused delete
  const TRIES = 4;        // how often a round merges and sends again
  const AT_ONCE = 5;      // rows written at the same time

  let _uid = null;
  let _timer = 0;
  let _poll = 0;
  let _running = null;
  let _again = false;
  let _applying = false;
  let _started = false;
  // What sync could not yet record: { uid, st, run }. A nonzero run is
  // ChatStore's stretch of unsaved changes. Zero means only the sync
  // record itself did not fit.
  let _held = null;
  let _active = null; // a round that may still be awaiting a write
  // Rows the table refused, by item, with the hash refused: not sent again
  // until the item changes.
  let _refused = new Map();
  // The last round could not be finished.
  let _failed = false;
  const EVENT = 'nice:chat-synced'; // a round has ended, well or not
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
  // The little room held back (Utils.holdRoom) is there for this too: when
  // the chats fill the storage, turning sync on is the way out.
  function _writeState(uid, s) {
    const key = Utils.KEYS.chatSync(uid), text = JSON.stringify(s);
    try { localStorage.setItem(key, text); return true; } catch { /* full */ }
    Utils.freeRoom();
    try { localStorage.setItem(key, text); return true; } catch { return false; /* next time */ }
    finally { Utils.holdRoom(); }
  }

  // ChatStore has just committed this exact stretch, including any later
  // edits or deletions. Keep the hashes the account acknowledged, never
  // hashes of the newer local contents. Otherwise an uploaded chat deleted
  // as space returns looks like a new chat on the next pull.
  function localSaved(run) {
    const record = _active || _held;
    if (!run || !record || record.run !== run || run !== _unsaved()) return;
    const { uid, st } = record;
    if (uid !== _userId() || ChatStore.unavailable?.() || st.of !== ChatStore.born()) return;
    const current = _readState(uid);
    if (current.on !== true || current.born !== st.born) return;
    // In flight, let the round finish and check its owner and epoch as
    // usual. Its outgoing request may not have been accepted yet.
    record.run = 0;
    if (record === _held && _writeState(uid, st)) _held = null;
  }

  // FNV-1a over the item's JSON: enough to tell a changed item from the same one.
  function hash(v) {
    const s = JSON.stringify(v);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16) + ':' + s.length;
  }

  // Text the table can keep: half an emoji and the NUL character are turned
  // away, and with them everything sent along.
  const _fit = (s) => s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]|\u0000/g, (m) => (m.length === 2 ? m : m === '\u0000' ? '' : '\uFFFD'));
  const _plain = (v) => (typeof v === 'string' ? _fit(v)
    : Array.isArray(v) ? v.map(_plain)
    : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [_fit(k), _plain(x)]))
    : v);
  // The same content, whatever order the table gives its keys in.
  const _sorted = (v) => (Array.isArray(v) ? v.map(_sorted)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, _sorted(v[k])]))
    : v);
  const _same = (a, b) => JSON.stringify(_sorted(_plain(a))) === JSON.stringify(_sorted(_plain(b)));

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

  const _byTime = (key) => (a, b) => String(a[key] || '').localeCompare(String(b[key] || ''));
  const _times = (x) => (x && x.set_at && typeof x.set_at === 'object' ? x.set_at : {});

  // `base` with each detail as the side that set it last left it: ChatStore
  // notes when the user set one (set_at). One neither side has a time for
  // stays base's.
  const CHAT_DETAILS = ['title', 'project_id', 'archived_at', 'model', 'effort', 'browse', 'research', 'image', 'connectors'];
  const PROJECT_DETAILS = ['name', 'instructions', 'archived_at'];
  function _details(base, mine, theirs, fields) {
    const out = { ...base }, at = {};
    const a = _times(mine), b = _times(theirs);
    for (const f of fields) {
      if (!a[f] && !b[f]) continue;
      const from = String(a[f] || '') >= String(b[f] || '') ? mine : theirs;
      at[f] = from === mine ? a[f] : b[f];
      if (from[f] === undefined) delete out[f]; else out[f] = from[f];
    }
    for (const t of [a, b]) for (const k of Object.keys(t)) if (k.startsWith('gone:')) at[k] = t[k];
    delete out.set_at;
    return Object.keys(at).length ? { ...out, set_at: at } : out;
  }

  // The messages, files or notes of both sides, by id, but those taken out
  // on either; of one both have, the one changed last (this device's when
  // neither was), as `changed` tells the time.
  function _both(mine, theirs, gone, changed) {
    const byId = new Map(theirs.map(x => [x.id, x]));
    for (const x of mine) {
      const other = byId.get(x.id);
      if (!other || String(x[changed] || '') >= String(other[changed] || '')) byId.set(x.id, x);
    }
    return [...byId.values()].filter(x => !gone(x.id));
  }

  // The ids of both lists as one, each list's own order kept: a device's
  // clock can be minutes off, and a message never goes before one its
  // writer had read. Only what neither list says goes by the time.
  function _woven(mine, theirs) {
    const here = new Set(mine.map(x => x.id)), there = new Set(theirs.map(x => x.id));
    const out = new Set(); // in the order put in
    let i = 0, j = 0;
    while (i < mine.length && j < theirs.length) {
      const a = mine[i], b = theirs[j];
      if (out.has(a.id)) i++;
      else if (there.has(a.id)) { out.add(b.id); j++; } // up to the one both have
      else if (here.has(b.id) || _byTime('created_at')(a, b) < 0) { out.add(a.id); i++; }
      else { out.add(b.id); j++; }
    }
    for (const x of [...mine.slice(i), ...theirs.slice(j)]) out.add(x.id);
    return [...out];
  }

  // A chat changed here and elsewhere: the messages of both, in order, and
  // each detail as set last.
  function merge(local, remote) {
    const mine = local.data.chat, theirs = remote.data.chat;
    const newer = String(mine.updated_at || '') >= String(theirs.updated_at || '') ? mine : theirs;
    const chat = _details(newer, mine, theirs, CHAT_DETAILS);
    const kept = new Map(_both(local.data.messages, remote.data.messages, (id) => _times(chat)['gone:' + id], 'edited_at').map(m => [m.id, m]));
    const messages = _woven(local.data.messages, remote.data.messages).filter(id => kept.has(id)).map(id => kept.get(id));
    return { kind: 'chat', id: local.id, data: { chat: { ...chat, id: local.id }, messages } };
  }

  // A project changed here and elsewhere: the files of both, and its name
  // and instructions as set last.
  function mergeProject(local, remote) {
    const mine = local.data, theirs = remote.data || {};
    const out = _details(mine, mine, theirs, PROJECT_DETAILS);
    const list = (p) => (Array.isArray(p.files) ? p.files.filter(f => f && typeof f.id === 'string') : []);
    const files = _both(list(mine), list(theirs), (id) => _times(out)['gone:' + id]).sort(_byTime('added_at'));
    if (files.length) out.files = files; else delete out.files;
    return { kind: 'project', id: local.id, data: { ...out, id: local.id } };
  }

  // Notes changed here and elsewhere: the notes of both, and this device's
  // switch.
  function mergeMemory(local, remote) {
    const theirs = remote.data || {};
    const removed = { ...(theirs.removed || {}), ...(local.data.removed || {}) };
    const items = _both(local.data.items, theirs.items || [], (id) => removed[id], 'updated_at').sort(_byTime('created_at'));
    return { kind: 'memory', id: local.id, data: { on: local.data.on, items, ...(Object.keys(removed).length ? { removed } : {}) } };
  }
  const MERGE = { chat: merge, project: mergeProject, memory: mergeMemory };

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

  // These rows as they stand now, by their names (kind:id).
  async function _rowsOf(c, keys) {
    const want = new Set(keys), rows = [];
    for (let i = 0; i < keys.length; i += 50) {
      const ids = keys.slice(i, i + 50).map(k => k.slice(k.indexOf(':') + 1));
      const { data, error } = await c.from(TABLE).select('kind,item_id,data,deleted,updated_at').in('item_id', ids);
      if (error) throw error;
      rows.push(...(data || []).filter(r => want.has(r.kind + ':' + r.item_id)));
    }
    return rows;
  }

  // Puts rows read from the table into this device's chats. `round.notes`
  // is set false when the notes read could not be written here. `named`:
  // they were read by name (_rowsOf), so others as new may be waiting.
  function _take(rows, st, round, named) {
    if (!rows.length) return;
    const was = { pulled: st.pulled, notes: st.items[NOTES_KEY] };
    const local = new Map(_items().map(it => [_key(it), it]));
    const changes = [];
    const taken = new Set(); // items taken as they came, not merged
    for (const r of rows) {
      const key = r.kind + ':' + r.item_id;
      if (!named && r.updated_at > (st.pulled || '')) st.pulled = r.updated_at;
      const had = st.items[key];
      // This device's own write, or one it has; or an answer from before
      // that, which is no news.
      if (had && (had.at === r.updated_at || (!named && r.updated_at < had.at))) continue;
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
      else if (mine && MERGE[r.kind]) {
        const both = MERGE[r.kind](mine, theirs);
        // Nothing of this device's that the row lacks (its own write, whose
        // answer was lost, or another tab's): settled, not sent again.
        if (_same(both.data, theirs.data) && !_pending(mine)) taken.add(key);
        if (!_same(both.data, mine.data)) changes.push(both);
      }
      // Otherwise this device's change (or its delete) goes out next.
    }
    if (changes.length || taken.size) {
      let kept = true;
      _applying = true;
      try { if (changes.length) kept = _apply(changes); } finally { _applying = false; }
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

  /** Sends what changed here. Gives back the names of the rows that are no
      longer as this device last saw them: nothing of those was sent. */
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
      out.push({ k, h, at: had && had.at, row: { user_id: uid, kind: it.kind, item_id: it.id, data: _plain(it.data), deleted: false } });
    }
    for (const [k, had] of Object.entries(st.items)) {
      if (seen.has(k) || had.deleted || _refused.get(k) === GONE) continue;
      const at = k.indexOf(':');
      out.push({ k, h: null, at: had.at, row: { user_id: uid, kind: k.slice(0, at), item_id: k.slice(at + 1), data: {}, deleted: true } });
    }
    const passed = [];
    const sent = (b, at) => { st.items[b.k] = b.h ? { hash: b.h, at } : { hash: null, deleted: true, at }; };
    // Rows this device has never seen: each only where the table has none
    // of its name.
    const write = async (list) => {
      const { data, error } = await c.from(TABLE).upsert(list.map(b => b.row), { onConflict: 'user_id,kind,item_id', ignoreDuplicates: true }).select('kind,item_id,updated_at');
      if (error) throw error;
      const put = new Map((data || []).map(r => [r.kind + ':' + r.item_id, r.updated_at]));
      for (const b of list) { if (put.has(b.k)) sent(b, put.get(b.k)); else passed.push(b.k); }
    };
    // A row it has seen: only while it is still that one.
    const replace = async (b) => {
      const { data, error } = await c.from(TABLE).update({ data: b.row.data, deleted: b.row.deleted })
        .eq('user_id', uid).eq('kind', b.row.kind).eq('item_id', b.row.item_id).eq('updated_at', b.at).select('kind,item_id,updated_at');
      if (error) throw error;
      if (data && data.length) sent(b, data[0].updated_at); else passed.push(b.k);
    };
    // New rows go in batches of about BATCH_CHARS, so one long chat never
    // holds up the rest.
    let batch = [], size = 0;
    // One row the table will not take fails the whole request: its rows
    // then go one at a time, so only that one stays behind, and it is not
    // sent again as it is. Any other failure (offline, signed out) ends
    // the round, as before.
    const alone = async (b) => {
      try { await (b.at ? replace(b) : write([b])); }
      catch (e) {
        if (!_refusal(e)) throw e;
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
        if (!_refusal(e)) throw e;
        for (const b of list) await alone(b);
      }
    };
    const seenBefore = [];
    for (const b of out) {
      if (b.row.kind === 'memory') continue;
      const json = JSON.stringify(b.row.data);
      if (_bytes(json) > ROW_BYTES) continue; // over a row's limit: kept on this device only
      if (b.at) { seenBefore.push(b); continue; }
      const n = json.length;
      if (size + n > BATCH_CHARS) await send();
      batch.push(b); size += n;
    }
    await send();
    for (let i = 0; i < seenBefore.length; i += AT_ONCE) {
      const done = await Promise.allSettled(seenBefore.slice(i, i + AT_ONCE).map(alone));
      const bad = done.find(d => d.status === 'rejected');
      if (bad) throw bad.reason;
    }
    // The notes on their own: if they can't go, the chats still went.
    const notes = out.find(b => b.row.kind === 'memory');
    if (notes) { try { await alone(notes); } catch { /* next round */ } }
    return passed;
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
    _writeState(uid, on ? { ..._readState(uid), on: true, asked: true } : { pulled: null, items: {}, born: _born(), asked: true, told: true });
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

  /** Whether the account holds anything synced, from this device or another. */
  async function hasCopy() {
    const c = _client();
    if (!c || !_userId()) return false;
    try {
      const { data, error } = await c.from(TABLE).select('item_id').eq('deleted', false).limit(1);
      return !error && !!data && data.length > 0;
    } catch { return false; }
  }

  /** Takes the account's copy away, its files first: while they can't go the
      rows stay, and with them the offer to remove it. Nothing on a device
      changes. Not while this one syncs, or it would send it all again.
      False when some of it is left. */
  async function removeCopy() {
    const uid = _userId(), c = _client();
    if (!uid || !c || enabled()) return false;
    if (typeof FileSync !== 'undefined' && !await FileSync.clear()) return false;
    try { return !(await c.from(TABLE).delete().eq('user_id', uid)).error; } catch { return false; }
  }

  // Asking a device once: an account that syncs on another device is asked,
  // on a device where sync is off, whether this one should sync too. The
  // answer is kept on the device, so it is asked once; Settings › Chats
  // still turns it on or off.
  //
  // It stands in the app's strip of banners (nice.js: _banners), which moves
  // the page down. As a pop-up it stayed over the first lines of every page.
  //
  // Where chats can be cleared from the device by itself, it is asked once
  // more, when it has some that are kept nowhere else (_offerCopy).
  const ASK_ID = 'chat-sync-ask';
  const _ask = () => (typeof document === 'undefined' ? null : document.getElementById(ASK_ID));
  let _asking = false;
  let _banners = null;
  function _closeAsk() {
    const el = _ask();
    if (!el) return;
    if (_banners) _banners.remove(ASK_ID); else el.remove();
  }
  // `once`: what the device's record calls this question, once answered.
  function _showAsk(uid, words, once) {
    const el = document.createElement('div');
    el.id = ASK_ID;
    el.className = 'app-banner update-banner chat-sync-ask';
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', 'Sync chats');
    el.innerHTML = `
      <span>${Utils.esc(words)}</span>
      <button type="button" class="btn btn-xs btn-primary" data-answer="yes">Sync</button>
      <button type="button" class="btn btn-xs" data-answer="no">Not now</button>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-answer]');
      if (!b) return;
      if (_userId() !== uid) { _closeAsk(); return; }
      if (b.dataset.answer === 'yes') setEnabled(true);
      else { _writeState(uid, { ..._readState(uid), [once]: true }); _closeAsk(); }
    });
    (_banners ? _banners.stack() : document.body).appendChild(el);
    if (_banners) _banners.resized();
  }

  /** Safari, and every browser on an iPhone or iPad, clears what a site keeps
      after a week of browsing without a visit to it (not one opened from the
      Home Screen), and iOS may clear the app's when space runs low. That in
      words, or '' where nothing is cleared. */
  function clears() {
    if (Utils.here() === 'app') return typeof NativeApp !== 'undefined' && NativeApp.platform() === 'ios' ? 'This device may clear chats when it is low on space.' : '';
    if (!/^Apple/.test((typeof navigator !== 'undefined' && navigator.vendor) || '') || navigator.standalone) return '';
    return typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches ? '' : 'This browser clears chats after a week away.';
  }

  // Three questions with their answers: enough to miss.
  const FEW = 6;
  const _hasFew = () => {
    let n = 0;
    for (const c of [ChatStore.conductorChat(), ...ChatStore.chats()]) if (c && (n += ChatStore.messages(c.id).filter(m => m.status !== 'pending').length) >= FEW) return true;
    return false;
  };
  function _offerCopy() {
    const uid = _userId();
    if (!uid || _ask() || !clears()) return false;
    const st = _readState(uid);
    if (st.on === true || st.told === true || !_hasFew()) return false;
    _showAsk(uid, clears() + ' Keep a copy in your account?', 'told');
    return true;
  }

  // Asks the browser, once there are chats, to clear this site's storage
  // last. Firefox would put a question of its own to the user, so not there.
  let _kept = false;
  function _keepStorage() {
    const s = typeof navigator !== 'undefined' && navigator.vendor && navigator.storage;
    if (_kept || !s || !s.persist || !ChatStore.chats().length) return;
    _kept = true;
    s.persist().catch(() => { /* cleared as any other site's */ });
  }

  /** Asks this device once whether to sync, when sync is off here and the
      account has synced on another device. True when it asked. */
  async function offerOnce() {
    const uid = _userId();
    const c = _client();
    if (_asking || !uid || !c || typeof document === 'undefined') return false;
    const st = _readState(uid);
    if (st.on === true || _ask()) return false;
    if (st.asked === true) return _offerCopy();
    if (typeof SB !== 'undefined' && SB.isOnline && !SB.isOnline()) return false;
    _asking = true;
    try {
      const { data, error } = await c.from(TABLE).select('item_id').limit(1);
      if (error || !data) return false;
      // Signed out, turned on or answered while the read was on its way.
      const now = _readState(uid);
      if (_userId() !== uid || now.on === true || now.asked === true || _ask()) return false;
      if (!data.length) return _offerCopy();
      _showAsk(uid, 'Sync your chats to this device?', 'asked');
      return true;
    } catch { return false; } finally { _asking = false; }
  }

  /** One round: read what changed elsewhere, then send what changed here. */
  async function sync() {
    if (_running) { _again = true; return _running; }
    const uid = _userId();
    const c = _client();
    if (!uid || !c || !enabled() || (typeof SB !== 'undefined' && SB.isOnline && !SB.isOnline())) return false;
    if (ChatStore.unavailable?.()) return false;
    _running = (async () => {
      const epoch = _epoch;
      // An online event can arrive during an IndexedDB commit. Start from
      // its result so that the commit cannot invalidate this very round.
      if (_unsaved() && ChatStore.overflow?.()) {
        await ChatStore.pending();
        if (_userId() !== uid || _epoch !== epoch || !enabled() || ChatStore.unavailable()) return false;
      }
      // Reuse a held record only for this account and stretch, and only
      // if another tab has not forgotten it or imported a backup.
      const run = _unsaved();
      const disk = _readState(uid);
      const st = _held && _held.uid === uid && _held.run === run && _held.st.born === disk.born ? _held.st : disk;
      _held = null;
      // The list of chats here began again since (it was gone, or could not
      // be read): what was synced was another list's. Every chat missing now
      // would be sent as deleted, so the round starts afresh instead, and
      // takes them back from the account.
      const list = typeof ChatStore.born === 'function' ? ChatStore.born() : '';
      if ((st.of || '') !== list) { st.pulled = null; st.items = {}; _refused = new Map(); }
      st.of = list;
      // The stretch of unsaved changes this round counts on: the one it
      // began with, or the first that begins while it runs (a change made
      // while the read was on its way, or chats read with no room to save).
      const round = { notes: true, uid, st, run };
      _active = round;
      // The account changed, what was synced was forgotten, or the unsaved
      // chats this round counts on left memory (another tab's took their
      // place): the round stops, and keeps nothing.
      const gone = () => {
        const now = _unsaved();
        if (!round.run) round.run = now;
        return _userId() !== uid || _epoch !== epoch || (round.run !== 0 && now !== round.run) || ChatStore.unavailable?.();
      };
      // Another tab forgot what was synced (it imported a file, or turned
      // sync off): this round's record is of chats that tab replaced.
      const reborn = () => _readState(uid).born !== st.born;
      try {
        // What was read is let go when the round no longer stands: the
        // stores now belong to whoever is signed in, and the rows may be
        // another account's.
        const news = await _pullRows(c, st.pulled);
        if (gone()) return false;
        // The rows seen last are always read again. One that is not there:
        // another device took the account's copy away (removeCopy), and all
        // that is here is new to it.
        const read = new Set(news.map(r => r.kind + ':' + r.item_id));
        if (Object.keys(st.items).some(k => st.items[k].at >= (st.pulled || '') && !read.has(k))) {
          st.pulled = null;
          for (const it of _items()) delete st.items[_key(it)];
          if (typeof FileSync !== 'undefined') FileSync.forget();
        }
        _take(news, st, round);
        if (gone() || reborn()) return false;
        for (let i = 1; ; i++) {
          const passed = await _push(c, uid, st, round);
          if (!passed.length || i === TRIES) break;
          if (gone() || reborn()) return false;
          const rows = await _rowsOf(c, passed);
          if (gone() || reborn()) return false;
          // One no longer in the table at all is new to it again.
          const there = new Set(rows.map(r => r.kind + ':' + r.item_id));
          for (const k of passed) if (!there.has(k)) delete st.items[k];
          _take(rows, st, round, true);
        }
        // With this device's chats now up to date, its files are tidied too.
        if (typeof FileSync !== 'undefined') FileSync.tidy();
        _failed = false;
        st.at = Date.now();
        return true;
      } catch (e) {
        // Offline, signed out, or the table not there yet: the next round tries again.
        _failed = true;
        return false;
      } finally {
        _active = null;
        // Turned off meanwhile: what this round learnt is not kept.
        if (!gone() && enabled() && !reborn()) {
          const now = _unsaved();
          // Written down only while the chats it speaks of are saved: a
          // restart must never find more marked as synced than it has.
          if (now || !_writeState(uid, st)) _held = { uid, st, run: now };
        }
      }
    })();
    try { return await _running; }
    finally {
      _running = null;
      if (_again) { _again = false; if (document.visibilityState === 'hidden') sync(); else _soon(); }
      document.dispatchEvent(new CustomEvent(EVENT));
    }
  }

  /** What is here and not in the account, though sync is on, in words for
      Settings. '' when all is copied, or about to be. */
  function behind() {
    const uid = _userId();
    if (!uid || !enabled()) return '';
    const st = _held && _held.uid === uid ? _held.st : _readState(uid);
    const left = _items().filter(it => !_pending(it) && (it.kind !== 'memory' || it.data.items.length) && (st.items[_key(it)] || {}).hash !== hash(it));
    // The chats first. A chat's files go up apart from it.
    const files = () => (typeof FileSync !== 'undefined' && FileSync.behind ? FileSync.behind() : '');
    if (!left.length) return files();
    if (_failed || (SB.isOnline && !SB.isOnline())) {
      return st.at ? `Your newest chats are only on this device. The last copy was ${Utils.timeAgo(st.at)}, and LaForge keeps trying.`
        : 'Your chats are only on this device so far. LaForge keeps trying.';
    }
    const never = left.filter(it => _refused.get(_key(it)) === hash(it) || _bytes(JSON.stringify(it.data)) > ROW_BYTES);
    if (!never.length) return files();
    const it = never[0], chat = it.data.chat;
    const name = it.kind === 'memory' ? 'What NICE remembers' : chat && chat.conductor ? 'Your chat with NICE'
      : `"${chat ? chat.title || 'New chat' : it.data.name}"`;
    return never.length === 1 ? `${name} can't be copied to your account, so it is only on this device.`
      : `${name} and ${never.length - 1} more can't be copied to your account, so they are only on this device.`;
  }

  function _soon() {
    clearTimeout(_timer);
    _timer = setTimeout(() => { _timer = 0; sync(); }, PUSH_WAIT);
  }

  function _onChange(e) {
    if (_applying || (e && e.detail && e.detail.type === 'sync')) return;
    if (e?.type === ChatStore.EVENT && ['external', 'account'].includes(e.detail?.type)) _held = null;
    _keepStorage();
    if (enabled()) _soon(); else _offerCopy();
  }

  function _onUser(user) {
    const uid = (user && user.id) || null;
    if (uid === _uid) return;
    _uid = uid;
    _closeAsk();
    _keepStorage();
    if (uid) { if (enabled()) sync(); else offerOnce(); }
  }

  /** banners: { stack(), remove(id), resized() }, the app's strip of them. */
  function start({ banners } = {}) {
    if (_started || typeof document === 'undefined') return;
    _started = true;
    _banners = banners || null;
    document.addEventListener(ChatStore.EVENT, _onChange);
    if (typeof MemoryStore !== 'undefined') document.addEventListener(MemoryStore.EVENT, _onChange);
    document.addEventListener('visibilitychange', () => {
      // Out of view, a change still waiting goes at once: a phone stops the
      // page within seconds.
      const waiting = _timer;
      clearTimeout(_timer); _timer = 0;
      if (waiting || document.visibilityState === 'visible') sync();
    });
    if (typeof window !== 'undefined') window.addEventListener('online', () => sync());
    _poll = setInterval(() => { if (document.visibilityState !== 'hidden') sync(); }, PULL_EVERY);
    if (typeof State !== 'undefined') State.on('user', _onUser);
  }

  function _reset() {
    clearTimeout(_timer); clearInterval(_poll);
    _timer = 0; _poll = 0; _running = null; _again = false; _failed = false; _applying = false; _uid = null;
    _held = null; _active = null; _refused = new Map(); _asking = false; _banners = null; _kept = false;
    if (_started && typeof document !== 'undefined') {
      document.removeEventListener(ChatStore.EVENT, _onChange);
      if (typeof MemoryStore !== 'undefined') document.removeEventListener(MemoryStore.EVENT, _onChange);
    }
    if (_started && typeof State !== 'undefined' && State.off) State.off('user', _onUser);
    _started = false;
  }

  return { start, sync, localSaved, behind, EVENT, enabled, setEnabled, hasCopy, removeCopy, offerOnce, clears, forget, hash, merge, mergeProject, mergeMemory, TABLE, _reset };
})();

if (typeof window !== 'undefined') window.ChatSync = ChatSync;
