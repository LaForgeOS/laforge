/* ═══════════════════════════════════════════════════════════════════
   NICE — MemoryStore
   What the user wants every chat to know about them ("I write in UK
   English", "my shop is in Leeds"): short notes, kept on this device per
   account, that go with every chat's system prompt while memory is on.
   The user keeps them in Settings → Memory; NICE (the conductor) can
   remember and forget one when asked (Conductor's tools).
═══════════════════════════════════════════════════════════════════ */
const MemoryStore = (() => {
  const EVENT = 'nice:memory';
  const MAX_ITEMS = 50;
  const ITEM_MAX = 300;

  function _key() {
    const u = typeof State !== 'undefined' ? State.get('user') : null;
    return (Utils.KEYS.memory ? Utils.KEYS.memory((u && u.id) || null) : 'nice-memory-' + ((u && u.id) || 'guest'));
  }

  // The notes removed, by id, with when: another device's copy still has
  // them (ChatSync). The latest REMOVED_MAX. { removed } or, with none, {}.
  const REMOVED_MAX = 100;
  function _gone(all) {
    const list = all && typeof all === 'object' ? Object.entries(all).filter(([, at]) => typeof at === 'string') : [];
    if (!list.length) return {};
    return { removed: Object.fromEntries(list.sort((a, b) => a[1].localeCompare(b[1])).slice(-REMOVED_MAX)) };
  }

  const _pending = () => _key() === Utils.KEYS.memory(null) && Utils.guestOwner(_key());
  function _read() {
    if (_pending()) return { on: true, items: [], waiting: [] };
    try {
      const d = JSON.parse(localStorage.getItem(_key()) || 'null');
      const notes = all => Array.isArray(all) ? all.filter(x => x && typeof x.text === 'string' && x.id) : [];
      if (d && Array.isArray(d.items)) return { on: d.on !== false, items: notes(d.items), waiting: notes(d.waiting), ..._gone(d.removed) };
    } catch { /* a broken record starts empty */ }
    return { on: true, items: [], waiting: [] };
  }

  // False when storage is full. Nothing is kept then, not even for this
  // visit (every read is from storage), so the user is told; a write that
  // came from another device (sync) is tried again by ChatSync instead.
  function _write(d, change) {
    if (_pending()) {
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Memory not saved', message: 'Finish the pending transfer in the original account before adding guest notes.', type: 'warning' });
      return false;
    }
    Utils.reserveGuest(_key());
    if (!d.waiting.length) delete d.waiting;
    let saved = true;
    try { localStorage.setItem(_key(), JSON.stringify(d)); }
    catch {
      saved = false;
      if ((!change || (change.type !== 'sync' && change.type !== 'account')) && typeof Notify !== 'undefined') {
        Notify.send({ title: 'Memory not saved', message: 'This browser is out of storage, so the change to memory was not kept.', type: 'error' });
      }
    }
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent(EVENT, { detail: change || {} }));
    return saved;
  }

  // Cut at a whole character: an emoji is two, and the account can't keep half of one.
  const _clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, ITEM_MAX).replace(/[\uD800-\uDBFF]$/, '');
  const _id = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function list() { return _read().items; }
  // Overflow belongs to this account on this device. It stays out of
  // prompts and sync until the user makes room and chooses a note.
  function waiting() { return _read().waiting; }
  function enabled() { return _read().on; }

  /** False when the switch could not be saved (the user is told). */
  function setEnabled(on) {
    const d = _read();
    if (d.on === !!on) return true;
    d.on = !!on;
    return _write(d, { type: 'enabled' });
  }

  /** Adds a note: { item } or { error: 'empty' | 'full' | 'storage' } ('storage':
      the device had no room to save it). The same note twice is kept once. */
  function add(text, source) {
    const t = _clean(text);
    if (!t) return { error: 'empty' };
    const d = _read();
    const same = d.items.find(x => x.text.toLowerCase() === t.toLowerCase());
    if (same) return { item: same };
    if (d.items.length >= MAX_ITEMS) return { error: 'full' };
    const held = d.waiting.find(x => x.text.toLowerCase() === t.toLowerCase());
    if (held) d.waiting = d.waiting.filter(x => x.id !== held.id);
    const item = held || { id: _id(), text: t, source: source === 'nice' ? 'nice' : 'user', created_at: new Date().toISOString() };
    d.items.push(item);
    if (!_write(d, { type: 'add', id: item.id })) return { error: 'storage' };
    return { item };
  }

  function update(id, text) {
    const t = _clean(text);
    const d = _read();
    const item = d.items.find(x => x.id === id);
    if (!item || !t) return null;
    if (item.text !== t) { item.text = t; item.updated_at = new Date().toISOString(); }
    return _write(d, { type: 'update', id }) ? item : null;
  }

  function remove(id) {
    const d = _read();
    if (d.waiting.some(x => x.id === id)) {
      d.waiting = d.waiting.filter(x => x.id !== id);
      return _write(d, { type: 'remove', id });
    }
    if (!d.items.some(x => x.id === id)) return false;
    d.items = d.items.filter(x => x.id !== id);
    Object.assign(d, _gone({ ...(d.removed || {}), [id]: new Date().toISOString() }));
    return _write(d, { type: 'remove', id });
  }

  /** What the system prompt says of the user's notes, or '' with memory off or empty. */
  function promptBlock() {
    const d = _read();
    if (!d.on || !d.items.length) return '';
    return '\n\nWhat the user asked to be remembered in every chat (use it when it bears on the question; do not bring it up otherwise):\n<user_memory>\n'
      + d.items.map(x => `- [${x.id}] ${x.text}`).join('\n')
      + '\n</user_memory>';
  }

  /* ── Sync (ChatSync) ── */
  /** The notes and the switch, as one item for another device. */
  function syncData() {
    const d = _read();
    delete d.waiting;
    return d;
  }

  function _sayWaiting() {
    if (typeof Notify !== 'undefined') Notify.send({
      title: 'Memory is full',
      message: 'Extra notes are saved only on this device. Go to Memory in Settings to choose which notes to use in chats.',
      type: 'warning',
    });
  }

  /** Notes from another device: kept if shaped like notes, capped, written
      as one change. False if they were not notes, or could not be saved. */
  function applySync(d) {
    if (!d || !Array.isArray(d.items)) return false;
    const seen = new Set();
    const items = d.items
      .filter(x => x && typeof x.id === 'string' && typeof x.text === 'string' && _clean(x.text) && !seen.has(x.id) && seen.add(x.id))
      .slice(0, MAX_ITEMS * 2) // A merge can include two full sets of notes.
      .map(x => ({ id: x.id, text: _clean(x.text), source: x.source === 'nice' ? 'nice' : 'user', ...(x.created_at ? { created_at: String(x.created_at) } : {}), ...(x.updated_at ? { updated_at: String(x.updated_at) } : {}) }));
    const next = { on: d.on !== false, items: items.slice(0, MAX_ITEMS), waiting: [], ..._gone(d.removed) };
    _join(next, waiting(), { inactive: true });
    // The account may be full only after the first pull on this device.
    const extra = _join(next, items.slice(MAX_ITEMS), { inactive: true });
    const saved = _write(next, { type: 'sync' });
    if (saved && extra.took) _sayWaiting();
    return saved;
  }

  // Add notes once, by id or words. Backups can leave overflow in the
  // file. A guest record is removed after handoff, so retain its overflow.
  function _join(d, notes, { inactive = false, keepExtra = false } = {}) {
    const all = d.items.concat(d.waiting);
    const ids = new Set(all.map(x => x.id));
    const words = new Set(all.map(x => x.text.toLowerCase()));
    let took = 0, left = 0;
    for (const x of (Array.isArray(notes) ? notes : [])) {
      const t = x && typeof x.id === 'string' && typeof x.text === 'string' ? _clean(x.text) : '';
      if (!t || ids.has(x.id) || words.has(t.toLowerCase())) continue;
      ids.add(x.id);
      words.add(t.toLowerCase());
      const full = !inactive && d.items.length >= MAX_ITEMS;
      if (full) { left++; if (!keepExtra) continue; }
      else took++;
      // One deleted here goes by a new id: under its own, sync takes it out again.
      const id = d.removed && d.removed[x.id] ? _id() : x.id;
      const target = inactive || full ? d.waiting : d.items;
      target.push({ id, text: t, source: x.source === 'nice' ? 'nice' : 'user', ...(x.created_at ? { created_at: String(x.created_at) } : {}), ...(x.updated_at ? { updated_at: String(x.updated_at) } : {}) });
    }
    return { took, left };
  }

  /** The notes of a backup (DataIO) added to the ones here: { text, took,
      left, room }, the record to keep, how many were added, how many didn't
      fit and how many do. The switch stays as it is here; with no record here
      it is the file's. */
  function withBackup(text) {
    let from = null, had = null;
    try { from = JSON.parse(text); } catch { /* none in it */ }
    try { had = localStorage.getItem(_key()); } catch { /* none here */ }
    const d = _read();
    const { took, left } = _join(d, from?.items);
    const held = _join(d, from?.waiting, { inactive: true });
    if (had === null && from && from.on === false) d.on = false;
    if (!d.waiting.length) delete d.waiting;
    return { text: JSON.stringify(d), took: took + held.took, left, room: MAX_ITEMS };
  }

  /* ── Notes made signed out ──
     The guest's notes (Utils.KEYS.memory(null)) go to the account that
     signs in, as its chats do (ChatStore): each joins the account's notes
     unless the account has it already (the same id or the same words), up
     to MAX_ITEMS. The account's switch stays; an account with no notes on
     this device yet takes the guest's. The guest's record goes once the
     account's is saved, so a second account signing in later doesn't get
     them; with storage full it stays for a later sign-in. Only active
     notes go up with ChatSync. ChatStore calls this at each sign-in, with
     the chats. True when notes were moved. */
  let _closeGuestWarning = null;
  function takeSignedOut() {
    const u = typeof State !== 'undefined' ? State.get('user') : null;
    if (!u || !u.id) return false;
    const guestKey = Utils.KEYS.memory(null);
    let raw = null, had = null;
    try { raw = localStorage.getItem(guestKey); had = localStorage.getItem(_key()); } catch { return false; }
    if (raw === null || !Utils.claimGuest(guestKey, u.id)) return false;
    let g = null;
    try { g = JSON.parse(raw); } catch { g = null; }
    const d = _read();
    const { took, left } = _join(d, g?.items, { keepExtra: true });
    const held = _join(d, g?.waiting, { inactive: true });
    const moved = took + left + held.took;
    const off = had === null && g && g.on === false;
    if (off) d.on = false;
    if ((moved || off) && !_write(d, { type: 'account' })) {
      if (moved && !_closeGuestWarning && typeof Notify !== 'undefined') {
        _closeGuestWarning = Notify.send({
          title: 'Guest notes could not move',
          message: 'Storage is full. Keep this tab open, free up space and reload with this account to finish moving your notes.',
          type: 'warning', persistent: true,
        });
      }
      return false;
    }
    if (_closeGuestWarning) { _closeGuestWarning(); _closeGuestWarning = null; }
    Utils.finishGuest(guestKey, u.id);
    if (left || held.took) _sayWaiting();
    return moved > 0;
  }

  return { EVENT, MAX_ITEMS, ITEM_MAX, list, waiting, enabled, setEnabled, add, update, remove, promptBlock, syncData, applySync, withBackup, takeSignedOut };
})();

if (typeof window !== 'undefined') window.MemoryStore = MemoryStore;
