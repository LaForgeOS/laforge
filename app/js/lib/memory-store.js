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

  function _read() {
    try {
      const d = JSON.parse(localStorage.getItem(_key()) || 'null');
      if (d && Array.isArray(d.items)) return { on: d.on !== false, items: d.items.filter(x => x && typeof x.text === 'string' && x.id) };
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
      if ((!change || change.type !== 'sync') && typeof Notify !== 'undefined') {
        Notify.send({ title: 'Memory not saved', message: 'This browser is out of storage, so the change to memory was not kept.', type: 'error' });
      }
    }
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent(EVENT, { detail: change || {} }));
    return saved;
  }

  const _clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, ITEM_MAX);
  const _id = () => 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function list() { return _read().items; }
  function enabled() { return _read().on; }

  function setEnabled(on) {
    const d = _read();
    if (d.on === !!on) return;
    d.on = !!on;
    _write(d, { type: 'enabled' });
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
    item.text = t;
    return _write(d, { type: 'update', id }) ? item : null;
  }

  function remove(id) {
    const d = _read();
    if (!d.items.some(x => x.id === id)) return false;
    d.items = d.items.filter(x => x.id !== id);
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
      .map(x => ({ id: x.id, text: _clean(x.text), source: x.source === 'nice' ? 'nice' : 'user', ...(x.created_at ? { created_at: String(x.created_at) } : {}) }));
    return _write({ on: d.on !== false, items }, { type: 'sync' });
  }

  return { EVENT, MAX_ITEMS, ITEM_MAX, list, enabled, setEnabled, add, update, remove, promptBlock, syncData, applySync };
})();

if (typeof window !== 'undefined') window.MemoryStore = MemoryStore;
