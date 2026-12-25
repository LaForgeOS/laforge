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

  function _read() {
    try {
      const d = JSON.parse(localStorage.getItem(_key()) || 'null');
      if (d && Array.isArray(d.items)) return { on: d.on !== false, items: d.items.filter(x => x && typeof x.text === 'string' && x.id), ..._gone(d.removed) };
    } catch { /* a broken record starts empty */ }
    return { on: true, items: [] };
  }

  // False when storage is full. Nothing is kept then, not even for this
  // visit (every read is from storage), so the user is told; a write that
  // came from another device (sync) is tried again by ChatSync instead.
  function _write(d, change) {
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
    const item = { id: _id(), text: t, source: source === 'nice' ? 'nice' : 'user', created_at: new Date().toISOString() };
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
  function syncData() { return _read(); }

  /** Notes from another device: kept if shaped like notes, capped, written
      as one change. False if they were not notes, or could not be saved. */
  function applySync(d) {
    if (!d || !Array.isArray(d.items)) return false;
    const seen = new Set();
    const items = d.items
      .filter(x => x && typeof x.id === 'string' && typeof x.text === 'string' && _clean(x.text) && !seen.has(x.id) && seen.add(x.id))
      .slice(0, MAX_ITEMS)
      .map(x => ({ id: x.id, text: _clean(x.text), source: x.source === 'nice' ? 'nice' : 'user', ...(x.created_at ? { created_at: String(x.created_at) } : {}), ...(x.updated_at ? { updated_at: String(x.updated_at) } : {}) }));
    return _write({ on: d.on !== false, items, ..._gone(d.removed) }, { type: 'sync' });
  }

  // The notes of `from` that `d` hasn't (by id or by words) put with its
  // own: how many it took, and how many had no room.
  function _join(d, from) {
    const ids = new Set(d.items.map(x => x.id));
    const words = new Set(d.items.map(x => x.text.toLowerCase()));
    let took = 0, left = 0;
    for (const x of (from && Array.isArray(from.items) ? from.items : [])) {
      const t = x && typeof x.id === 'string' && typeof x.text === 'string' ? _clean(x.text) : '';
      if (!t || ids.has(x.id) || words.has(t.toLowerCase())) continue;
      ids.add(x.id);
      words.add(t.toLowerCase());
      if (d.items.length >= MAX_ITEMS) { left++; continue; }
      // One deleted here goes by a new id: under its own, sync takes it out again.
      const id = d.removed && d.removed[x.id] ? _id() : x.id;
      d.items.push({ id, text: t, source: x.source === 'nice' ? 'nice' : 'user', ...(x.created_at ? { created_at: String(x.created_at) } : {}), ...(x.updated_at ? { updated_at: String(x.updated_at) } : {}) });
      took++;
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
    const { took, left } = _join(d, from);
    if (had === null && from && from.on === false) d.on = false;
    return { text: JSON.stringify(d), took, left, room: MAX_ITEMS };
  }

  /* ── Notes made signed out ──
     The guest's notes (Utils.KEYS.memory(null)) go to the account that
     signs in, as its chats do (ChatStore): each joins the account's notes
     unless the account has it already (the same id or the same words), up
     to MAX_ITEMS. The account's switch stays; an account with no notes on
     this device yet takes the guest's. The guest's record goes once the
     account's is saved, so a second account signing in later doesn't get
     them; with storage full it stays for a later sign-in. With sync on,
     they go up as any change to the notes does (ChatSync). ChatStore calls
     it at each sign-in, with the chats. True when notes were moved. */
  function takeSignedOut() {
    const u = typeof State !== 'undefined' ? State.get('user') : null;
    if (!u || !u.id) return false;
    const guestKey = Utils.KEYS.memory(null);
    let raw = null, had = null;
    try { raw = localStorage.getItem(guestKey); had = localStorage.getItem(_key()); } catch { return false; }
    if (raw === null) return false;
    let g = null;
    try { g = JSON.parse(raw); } catch { g = null; }
    const d = _read();
    const { took } = _join(d, g);
    const off = had === null && g && g.on === false;
    if (off) d.on = false;
    if ((took || off) && !_write(d, { type: 'account' })) return false;
    try { localStorage.removeItem(guestKey); } catch { /* left for the next sign-in */ }
    return took > 0;
  }

  return { EVENT, MAX_ITEMS, ITEM_MAX, list, enabled, setEnabled, add, update, remove, promptBlock, syncData, applySync, withBackup, takeSignedOut };
})();

if (typeof window !== 'undefined') window.MemoryStore = MemoryStore;
