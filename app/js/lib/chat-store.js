/* ═══════════════════════════════════════════════════════════════════
   NICE — ChatStore
   The NICE chat app's data: projects, the chats in them (or loose ones,
   outside any project) and each chat's messages. One record per account
   on this device (Utils.KEYS.chats(userId)), so a shared computer never
   shows one person's chats to another. Every change fires EVENT; a change
   made in another tab arrives through the storage event and fires it too.
═══════════════════════════════════════════════════════════════════ */

const ChatStore = (() => {
  const EVENT = 'nice:chats';
  const VERSION = 1;
  const TITLE_MAX = 60;
  const NAME_MAX = 80;
  // A project's instructions go with every message in its chats, so they
  // are kept to about 1,500 tokens.
  const INSTRUCTIONS_MAX = 6000;
  const CONDUCTOR_NAME_MAX = 24;
  // A project's files go with every message too, as text: up to ten, of
  // about 25,000 tokens in all.
  const PROJECT_FILES_MAX = 10;
  const PROJECT_FILES_CHARS = 100000;
  // Of those, images and PDFs: they go with every message as they are,
  // kept on the device that added them (FileStore, as 'pfile-' + their id).
  const PROJECT_MEDIA_MAX = 4;

  let _cache = null;
  let _cacheKey = null;
  // The record last read, kept when the cache is let go (another tab's
  // change), so this tab's temporary chats come back on the next read.
  let _held = null;
  let _heldKey = null;
  // 0 while storage holds what this tab holds. When storage is full and a
  // change stays in memory only, the number of that stretch of unsaved
  // changes, a new one each time: ChatSync must not record as synced what
  // a reload would lose, and tells one stretch from the next by it.
  let _unsaved = 0;
  let _stretches = 0;
  // A record that is there but can't be read: { key, raw }, or, when a newer
  // LaForge wrote it (another tab's, after an update), { key, newer: true }.
  let _unread = null;

  function _userId() {
    const user = typeof State !== 'undefined' ? State.get('user') : null;
    return (user && user.id) || null;
  }

  function _key() { return Utils.KEYS.chats(_userId()); }

  // Readers (including the first sync) are synchronous. Restore only the
  // overflow records before boot. Keep the bytes private and resolve them
  // by the exact account key, never by a pointer supplied by another list.
  const _copies = new Map();
  const _writing = new Map();
  const _tasks = new Set();
  let _adopting = null;
  function _track(promise) {
    _tasks.add(promise);
    promise.finally(() => _tasks.delete(promise));
  }
  async function pending() {
    while (_tasks.size) await Promise.all([..._tasks]);
  }
  async function restore() {
    if (typeof FileStore === 'undefined' || !FileStore.chatCopies) return;
    for (const row of await FileStore.chatCopies() || []) _copies.set(row.key, row);
  }
  function clearCopies() {
    _hideRecovery();
    _recovery.clear();
    _copies.clear();
    _writing.clear();
    _adopting = null;
    _cache = _cacheKey = _held = _heldKey = _unread = null;
    _unsaved = 0;
  }
  // A browser crash can roll localStorage back several writes while the
  // IndexedDB transaction survives. Give each run of overflow saves one
  // id. A revision change notifies other tabs. An older revision still
  // refers to the latest committed copy under the same account key.
  function _pointer(raw) {
    if (!raw || raw.length > 160) return null;
    try {
      const p = JSON.parse(raw);
      return p?.v === VERSION + 1 && typeof p.overflow === 'string' ? p : null;
    } catch { return null; }
  }
  // Even the first pointer may not fit. Recognize the previous list using
  // the same change detector as sync, without keeping its deleted messages.
  const _base = raw => raw && typeof ChatSync !== 'undefined' && ChatSync.hash ? ChatSync.hash(raw) : raw;
  function _matching(key, raw) {
    const copy = _writing.get(key) || _copies.get(key);
    if (!copy) return null;
    const p = _pointer(raw);
    const matches = p ? p.overflow === _pointer(copy.marker)?.overflow : copy.base === _base(raw);
    return matches ? copy : null;
  }
  function _raw(key) {
    if (_recovery.has(key)) return (_writing.get(key) || _recovery.get(key)).text;
    const raw = localStorage.getItem(key);
    return _matching(key, raw)?.text ?? raw;
  }
  function overflow() {
    return _copies.has(_key()) || _writing.has(_key());
  }
  function _forgetCopy(key) {
    _retire(key);
    const writing = _writing.delete(key);
    if (_copies.delete(key) || writing) _track(FileStore.removeChatCopy(key));
  }
  // The import already replaced the local record. A delayed commit must
  // not publish its pointer over the import, even if the bytes are equal.
  function imported() {
    _forgetCopy(_key());
    _cache = null;
  }
  function _saved(key) {
    _retire(key, true);
    _finishAdoption(key);
    if (key !== _key() || key !== _cacheKey) return;
    if (_unsaved && typeof ChatSync !== 'undefined') ChatSync.localSaved?.(_unsaved);
    _unsaved = 0;
    Utils.toDisk();
  }
  function _spill(key, text) {
    if (typeof FileStore === 'undefined' || !FileStore.putChatCopy || typeof indexedDB === 'undefined') return false;
    let raw;
    try { raw = localStorage.getItem(key); } catch { return false; }
    const previous = _matching(key, raw);
    const pointer = _pointer(previous?.marker);
    const marker = JSON.stringify({ v: VERSION + 1, overflow: pointer?.overflow || _id(), revision: (pointer?.revision || 0) + 1 });
    const row = { key, text, base: previous ? previous.base : _base(raw), marker };
    _writing.set(key, row);
    // IndexedDB serializes writes to one object store. Only the most
    // recent request may publish, and only against its original record.
    // Several changes in one event (such as adding a message and naming
    // its chat) need only the final snapshot, especially during pagehide.
    const write = () => _writing.get(key) === row ? FileStore.putChatCopy(row) : null;
    _track(Promise.resolve().then(write).catch(() => null).then(done => {
      if (_writing.get(key) !== row) return;
      _writing.delete(key);
      if (done === null) {
        _failed(key, text);
        return;
      }
      try {
        if (localStorage.getItem(key) !== raw) return;
        localStorage.setItem(key, row.marker);
      } catch { /* the copy also matches the original value */ }
      _copies.set(key, row);
      _saved(key);
      if (key === _key() && key === _cacheKey) _emit({ type: 'stored' });
    }));
    return true;
  }

  // `born` names this list. ChatSync tells by it a list that began again
  // from one whose chats the user deleted.
  function _empty() { return { v: VERSION, born: _id(), projects: [], chats: [], messages: {} }; }

  function _read() {
    const key = _key();
    if (!_userId() && Utils.guestOwner(key)) {
      if (_cacheKey === key && _unread?.pending) return _cache;
      _hideRecovery();
      _unread = { key, newer: true, pending: true };
      _unsaved = 0;
      _cacheKey = key;
      _cache = _empty();
      _tell({ title: 'Guest chats paused', message: 'Sign in to finish a pending transfer. New guest messages will not be saved.' });
      return _cache;
    }
    if (_cache && _cacheKey === key && !_unread?.pending) return _cache;
    if (_active && _active.key !== key) _hideRecovery();
    let raw = null, data = null, say = null;
    try { raw = _raw(key); data = JSON.parse(raw || 'null'); } catch { data = null; }
    // An account switch can come back before its transaction commits.
    _unsaved = _writing.has(key) || _recovery.has(key) ? ++_stretches : 0;
    if (!data || data.v !== VERSION || !Array.isArray(data.projects) || !Array.isArray(data.chats) || typeof data.messages !== 'object' || !data.messages) {
      const known = _unread && _unread.key === key;
      _unread = raw && raw !== 'null' ? { key, ...(data && data.v > VERSION ? { newer: true, overflow: !!data.overflow } : { raw }) } : null;
      say = _unread && !known ? _unread : null;
      data = _empty();
    } else _unread = null;
    // Temporary chats live only in this tab's memory: back in from the
    // record held before, the same account's.
    if (_held && _heldKey === key) {
      for (const c of _held.chats) {
        if (!c.temporary || data.chats.some(x => x.id === c.id)) continue;
        data.chats.push(c);
        data.messages[c.id] = _held.messages[c.id] || [];
      }
    }
    _cache = _held = data;
    _cacheKey = _heldKey = key;
    if (_recovery.has(key)) _showRecovery(_recovery.get(key));
    if (say) _sayUnread(say);
    return data;
  }

  // The record as storage keeps it: without temporary chats.
  function _persisted(data) {
    if (!data.chats.some(c => c.temporary)) return data;
    const messages = { ...data.messages };
    const chats = data.chats.filter(c => {
      if (!c.temporary) return true;
      delete messages[c.id];
      return false;
    });
    return { ...data, chats, messages };
  }

  const _syncing = () => typeof ChatSync !== 'undefined' && typeof ChatSync.enabled === 'function' && ChatSync.enabled();
  const _tell = (n) => (typeof Notify !== 'undefined' ? Notify.send({ persistent: true, type: 'error', ...n }) : null);

  function _sayUnread(u) {
    if (u.overflow) _tell({ title: 'Chats could not be opened', message: 'Local storage is unavailable. Sync is paused and new messages won’t be saved. Check your storage and reload.', actionLabel: 'Reload', undo: () => window.location.reload() });
    else if (u.newer) _tell({ title: 'LaForge was updated', message: 'Reload this window to see your chats.', actionLabel: 'Reload', undo: () => window.location.reload() });
    else if (_syncing()) _tell({ title: 'Chats could not be read', message: `The copy in this ${Utils.here()} is damaged. Getting them back from your account.` });
    else _tell({ title: 'Chats could not be read', message: `The copy in this ${Utils.here()} is damaged. It is kept, and new chats start a new list.` });
  }

  // An empty substitute for an unreadable pointer must never be synced.
  function unavailable() { _read(); return !!(_unread?.newer || _active?.conflict); }

  // The list was damaged, and its copy is all there is of it: what its
  // chats use (FileStore) must not be tidied away as no longer needed.
  function damaged() {
    _read();
    return !!_unread || localStorage.getItem(_key() + '-damaged') !== null;
  }

  // A damaged record is kept under a name of its own before a new list
  // takes its place. Not when there is no room for it: the new one matters
  // more then.
  function _putAside(key) {
    if (!_unread || _unread.key !== key || !_unread.raw) return;
    const { raw } = _unread;
    _unread = null;
    try {
      localStorage.removeItem(key);
      // Of two, the one that holds more.
      if ((localStorage.getItem(key + '-damaged') || '').length < raw.length) localStorage.setItem(key + '-damaged', raw);
    } catch { /* no room */ }
  }

  // False when storage has no room, even without what LaForge can do
  // without (Utils.makeRoom).
  function _save(key, text, retry) {
    try { localStorage.setItem(key, text); return true; } catch { /* full */ }
    if (retry) return false; // background checks never evict more data
    try { if (Utils.makeRoom()) { localStorage.setItem(key, text); return true; } } catch { /* still full */ }
    return false;
  }

  function _write(data, change) {
    const key = _key();
    // A newer LaForge's chats are never written over by an older one.
    const newer = !!_unread && _unread.key === key && !!_unread.newer;
    if (!newer) _putAside(key);
    if (!newer && !_userId()) Utils.reserveGuest(key);
    const saved = !newer && _attempt(key, JSON.stringify(_persisted(data)));
    if (!saved && !_unsaved) _unsaved = ++_stretches;
    _cache = _held = data;
    _cacheKey = _heldKey = key;
    _emit(change);
  }

  // A retry is a storage operation, not another edit. Failed attempts
  // must not trigger sync or any view's change handlers.
  function _attempt(key, text, retry = false) {
    const state = _recovery.get(key);
    if (state) {
      state.text = text;
      if (_changedElsewhere(state)) { _showRecovery(state); return false; }
    }
    if (_save(key, text, retry)) {
      _saved(key);
      _forgetCopy(key);
      return true;
    }
    if (_spill(key, text)) return false; // waiting for the database commit
    return _failed(key, text);
  }

  // Failed snapshots live in memory only. A timer must never write one
  // into a different account, a newly imported list or another tab's edit.
  const _recovery = new Map();
  let _active = null, _warning = null, _retryTimer = 0, _banners = null;
  function _changedElsewhere(state) {
    try {
      const raw = localStorage.getItem(state.key);
      // Access was blocked altogether. Once restored, an empty slot is
      // safe to use, but an unfamiliar list must be left alone.
      if (state.raw === undefined && raw === null) state.raw = null;
      state.conflict = state.raw !== raw;
    } catch { /* still blocked */ }
    return state.conflict;
  }
  function _failed(key, text) {
    let state = _recovery.get(key);
    if (!state) {
      let raw, stored, previous;
      try {
        raw = localStorage.getItem(key);
        stored = _matching(key, raw)?.text ?? raw;
        previous = JSON.parse(stored);
      } catch { /* no readable baseline */ }
      // A temporary chat can cause a write of the unchanged list. No
      // persistent content is at risk, even on a brand new device.
      if (stored === text || (stored === null && _emptyRecord(text))) {
        _saved(key);
        return true;
      }
      state = { key, raw, previous, delay: 5000, conflict: false };
      _recovery.set(key, state);
    }
    state.text = text;
    if (key === _key() && key === _cacheKey) _showRecovery(state);
    return false;
  }
  function _emptyRecord(text) {
    const { v, born, projects, chats, messages, ...other } = JSON.parse(text);
    return !projects.length && !chats.length && !Object.keys(other).length;
  }

  function _leave(e) {
    if (!_active || _active.key !== _key()) return;
    e.preventDefault();
    e.returnValue = true;
  }
  function _hideRecovery() {
    clearTimeout(_retryTimer);
    _retryTimer = 0;
    if (!_active) return;
    window.removeEventListener('beforeunload', _leave);
    window.removeEventListener('focus', _retry);
    window.removeEventListener('online', _retry);
    document.removeEventListener('visibilitychange', _visible);
    _warning?.close();
    _warning = _active = null;
  }
  function _retire(key, saved = false) {
    _recovery.delete(key);
    if (_active?.key !== key) return;
    _hideRecovery();
    if (saved && key === _key() && typeof Notify !== 'undefined') Notify.toast?.('Chats saved', 'Changes are saved on this device.', 'success');
  }
  function _visible() { if (!document.hidden) _retry(); }
  function _retry() {
    const state = _active;
    if (!state || state.key !== _key() || state.key !== _cacheKey || _writing.has(state.key)) return;
    clearTimeout(_retryTimer);
    _retryTimer = 0;
    state.delay = Math.min(30000, state.delay * 2);
    if (_attempt(state.key, state.text, true)) _emit({ type: 'stored' });
  }
  function _showRecovery(state) {
    if (state.key !== _key() || state.key !== _cacheKey) return;
    if (state !== _active) {
      _hideRecovery();
      _active = state;
      const current = () => _active === state && state.key === _key();
      if (typeof ChatRecovery !== 'undefined') {
        const retry = () => {
          if (!current()) return;
          state.retried = true;
          _retry();
        };
        const backup = () => { if (current()) return DataIO.exportChats(); };
        _warning = ChatRecovery.show(_banners, retry, backup);
      }
      window.addEventListener('beforeunload', _leave);
      window.addEventListener('focus', _retry);
      window.addEventListener('online', _retry);
      document.addEventListener('visibilitychange', _visible);
    }
    _warning?.update(state.previous, state.text, state.conflict, state.retried);
    if (!_retryTimer && !state.conflict) {
      _retryTimer = setTimeout(() => {
        _retryTimer = 0; // a concurrent write will rearm this if it fails
        if (_active === state) _retry();
      }, state.delay);
    }
  }

  // What to do about a nearly full storage. Sync chats is for an account.
  const _way = () => (_userId()
    ? { text: 'Delete some old ones, or turn on Sync chats to keep them in your account.', actionLabel: 'Open Settings', undo: () => { if (typeof Router !== 'undefined') Router.navigate('#/settings'); } }
    : { text: 'Delete some old ones to make room.' });

  // Before that happens: once a week while there is little room left.
  const LITTLE_ROOM = 500000; // characters, about a tenth of the storage (a fifth on an iPhone)
  const SAY_AGAIN = 7 * 24 * 60 * 60 * 1000;
  function _sayNearlyFull() {
    const data = _read();
    if (_syncing() || _unsaved || Date.now() - (Date.parse(data.room_said || '') || 0) < SAY_AGAIN) return;
    if ((localStorage.getItem(_key()) || '').length < LITTLE_ROOM || Utils.hasRoom(LITTLE_ROOM)) return;
    data.room_said = _now();
    _write(data, { type: 'room' });
    const { text, ...way } = _way();
    _tell({ title: 'Chats are almost out of room', message: `This ${Utils.here()} can keep only a few more. ${text}`, type: 'warning', ...way });
  }

  /** The name of this tab's list of chats (see _empty), '' for one made
      before lists had names. */
  function born() { return _read().born || ''; }

  /** The signed-in account's chats as storage would keep them: what this
      tab holds, saved or not (DataIO's export). */
  function exportRecord() { return JSON.stringify(_persisted(_read())); }

  /** 0 when storage holds this tab's chats; otherwise the number of the
      stretch of changes it could not save (storage full). */
  function unsaved() { return _cache && _cacheKey === _key() ? _unsaved : 0; }

  function _emit(change) {
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent(EVENT, { detail: change || {} }));
  }

  function _id() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return 'c' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  const _now = () => new Date().toISOString();
  // Never through the middle of a character: an emoji is two, and the
  // account can't keep half of one (ChatSync).
  const _cut = (s, max) => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
  const _clean = (s, max) => _cut(String(s == null ? '' : s).replace(/\s+/g, ' ').trim(), max);
  // A title made from a message: one too long ends at a word, with "…".
  const _short = (s, max = TITLE_MAX) => {
    const whole = _clean(s);
    if (whole.length <= max) return whole;
    const at = whole.lastIndexOf(' ', max - 1);
    return (at > max / 2 ? whole.slice(0, at) : _cut(whole, max - 1)).replace(/[\s.,;:!?–—-]+$/, '') + '…';
  };
  // When the user set a detail of a chat or project. Changed on two devices
  // at once, each detail then comes from the one that set it last (ChatSync).
  const _set = (x, detail) => { x.set_at = { ...(x.set_at || {}), [detail]: _now() }; };
  // So does what was taken out, a chat's messages or a project's files:
  // another device's copy still has them. The latest GONE_MAX of each.
  const GONE_MAX = 100;
  function _noteGone(x, list) {
    if (!x || !list.length || !_syncing()) return;
    list.forEach(y => _set(x, 'gone:' + y.id));
    const marks = Object.keys(x.set_at).filter(k => k.startsWith('gone:')).sort((a, b) => String(x.set_at[a]).localeCompare(String(x.set_at[b])));
    marks.slice(0, -GONE_MAX).forEach(k => { delete x.set_at[k]; });
  }
  const _byRecent = (a, b) => String(b.updated_at || b.created_at).localeCompare(String(a.updated_at || a.created_at));

  /* ── Projects ── */
  // Archived projects and chats leave the lists; archived() lists them.
  function projects() {
    return _read().projects.filter(p => !p.archived_at).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  }

  function project(id) { return _read().projects.find(p => p.id === id) || null; }

  function createProject(name) {
    const data = _read();
    const p = { id: _id(), name: _clean(name, NAME_MAX) || 'New project', created_at: _now() };
    data.projects.push(p);
    _write(data, { type: 'project', id: p.id });
    return p;
  }

  function renameProject(id, name) {
    const data = _read();
    const p = data.projects.find(x => x.id === id);
    const clean = _clean(name, NAME_MAX);
    if (!p || !clean || clean === p.name) return p || null;
    p.name = clean;
    _set(p, 'name');
    _write(data, { type: 'project', id });
    return p;
  }

  // What every chat in the project is told before the user's messages.
  // Line breaks stay (a list of rules reads as one); spaces at the ends and
  // runs of blank lines go. Empty takes them away.
  function setProjectInstructions(id, text) {
    const data = _read();
    const p = data.projects.find(x => x.id === id);
    if (!p) return null;
    const clean = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
    const kept = _cut(clean, INSTRUCTIONS_MAX);
    if (kept === (p.instructions || '')) return p;
    if (kept) p.instructions = kept; else delete p.instructions;
    _set(p, 'instructions');
    _write(data, { type: 'project', id });
    return p;
  }

  /** Characters a project's files hold in all. */
  function projectFilesChars(p) { return ((p && p.files) || []).reduce((n, f) => n + (typeof f.text === 'string' ? f.text.length : 0), 0); }
  /** Whether a project file is an image or a PDF (its bytes on a device), not text. */
  const isProjectMedia = (f) => !!f && (f.kind === 'image' || f.kind === 'pdf');

  // A text file every chat in the project reads, or a reason it can't be
  // added: { file } or { error: 'count' | 'size' | 'empty' | 'missing' }.
  // A file of the same name takes the old one's place.
  function addProjectFile(id, file) {
    const data = _read();
    const p = data.projects.find(x => x.id === id);
    if (!p) return { error: 'missing' };
    const name = _clean(file && file.name, 120) || 'file.txt';
    const text = String((file && file.text) || '').replace(/\r\n?/g, '\n');
    if (!text.trim()) return { error: 'empty' };
    const files = (p.files || []).filter(f => f.name !== name);
    if (files.length >= PROJECT_FILES_MAX) return { error: 'count' };
    if (projectFilesChars({ files }) + text.length > PROJECT_FILES_CHARS) return { error: 'size' };
    const f = { id: _id(), name, text, added_at: _now() };
    _noteGone(p, (p.files || []).filter(x => !files.includes(x)));
    p.files = [...files, f];
    _write(data, { type: 'project', id });
    return { file: f };
  }

  // An image or PDF every chat in the project gets: its name, kind and size
  // here, its bytes in FileStore. { file } or { error: 'count' | 'media' | 'missing' }.
  function addProjectMedia(id, file) {
    const data = _read();
    const p = data.projects.find(x => x.id === id);
    if (!p) return { error: 'missing' };
    const kind = file && (file.kind === 'image' || file.kind === 'pdf') ? file.kind : null;
    if (!kind) return { error: 'media' };
    const name = _clean(file.name, 120) || (kind === 'pdf' ? 'file.pdf' : 'image');
    const files = (p.files || []).filter(f => f.name !== name);
    if (files.length >= PROJECT_FILES_MAX) return { error: 'count' };
    if (files.filter(isProjectMedia).length >= PROJECT_MEDIA_MAX) return { error: 'media' };
    const f = { id: _id(), name, kind, size: Math.max(0, Math.floor(Number(file.size) || 0)), added_at: _now() };
    _noteGone(p, (p.files || []).filter(x => !files.includes(x)));
    p.files = [...files, f];
    _write(data, { type: 'project', id });
    return { file: f };
  }

  function removeProjectFile(id, fileId) {
    const data = _read();
    const p = data.projects.find(x => x.id === id);
    if (!p || !(p.files || []).some(f => f.id === fileId)) return false;
    _noteGone(p, p.files.filter(f => f.id === fileId));
    p.files = p.files.filter(f => f.id !== fileId);
    if (!p.files.length) delete p.files;
    _write(data, { type: 'project', id });
    return true;
  }

  // Keep signed-in keys stable. A guest database belongs to this particular
  // local list, never a shared "guest" account or an id supplied by a build.
  const _appScope = (owner, chatId, id) => JSON.stringify([owner, chatId, id]);
  const _hasDatabase = m => m?.role === 'assistant' && m.appBuild?.passed === true && m.appBuild.files;
  function appStorageScope(chatId, id) {
    const c = chat(chatId);
    if (!c || c.temporary || unavailable()) return null;
    const uid = _userId(), guestKey = Utils.KEYS.chats(null);
    // The account chat may be visible in another window before the transfer
    // commits. Never let that window seed an empty database over saved rows.
    if (uid && Utils.guestOwner(guestKey) === uid) {
      const guest = _readGuest(guestKey);
      if (!guest || guest.chats.some(g => (g?.id === chatId || (g?.conductor && c.conductor)) &&
          Array.isArray(guest.messages[g.id]) && guest.messages[g.id].some(m => m?.id === id && _hasDatabase(m)))) {
        throw new Error('This app’s data is still moving. Allow local storage and reload before reopening it.');
      }
    }
    return _appScope(uid || [null, born()], chatId, id);
  }

  // Capture the owner and reply before loading the workbench, even if
  // sign-out follows immediately. Deletion stays synchronous.
  function _dropDatabases(chat, list) {
    if (!chat || chat.temporary || !Array.isArray(list)) return;
    const uid = _userId();
    const owner = uid || [null, born()];
    const apps = list.filter(_hasDatabase).map(({ id, appBuild }) => ({ id, appBuild }));
    if (!apps.length) return;
    async function clear() {
      if (typeof AppData === 'undefined') await LazyViews.load('AppWorkbench');
      await Promise.all(apps.map(async ({ id, appBuild }) => {
        const scope = _appScope(owner, chat.id, id);
        await AppData.clear(await AppData.key(appBuild.files, appBuild.packages || {}, scope));
      }));
    }
    _track(clear().catch(() => {
      if (_userId() === uid) _tell({ title: 'App data may remain on this device', message: 'Could not clear the local database. Check site storage permissions.' });
    }));
  }

  function _dropMessages(data, chat) {
    _dropDatabases(chat, data.messages[chat.id]);
    delete data.messages[chat.id];
  }

  // A project goes with its chats and their messages.
  function deleteProject(id) {
    const data = _read();
    if (!data.projects.some(p => p.id === id)) return false;
    data.projects = data.projects.filter(p => p.id !== id);
    const gone = data.chats.filter(c => c.project_id === id);
    _dropDraftsOf([id, ...gone.map(c => c.id)], data);
    gone.forEach(c => _dropMessages(data, c));
    data.chats = data.chats.filter(c => c.project_id !== id);
    _write(data, { type: 'project', id, deleted: true });
    return true;
  }

  /* ── Chats ── */
  // projectId null lists the loose chats; undefined lists every chat.
  // A chat whose project is no longer here counts as loose, so it stays
  // in a list: sync can take a project away (deleted on another device)
  // and leave a chat this device had changed. The chat itself is not
  // touched, so it is back in its project if the project comes back.
  function chats(projectId) {
    const data = _read();
    const all = data.chats;
    const live = new Set(data.projects.map(p => p.id));
    const of = (c) => (c.project_id && live.has(c.project_id) ? c.project_id : null);
    const list = projectId === undefined ? all : all.filter(c => of(c) === (projectId || null));
    return list.filter(c => !c.archived_at && !c.conductor && !c.temporary).sort(_byRecent);
  }

  /* ── The conductor ── */
  // The account's one conversation with its conductor (NICE, or the name
  // it was given): a chat like the others, but in no list, since its own
  // button opens it. Made the first time it is asked for with create.
  function conductorChat(create) {
    const data = _read();
    const have = data.chats.find(c => c.conductor);
    if (have || !create) return have || null;
    const now = _now();
    const c = { id: _id(), project_id: null, title: '', model: null, conductor: true, created_at: now, updated_at: now };
    data.chats.push(c);
    data.messages[c.id] = [];
    _write(data, { type: 'chat', id: c.id });
    return c;
  }

  // The name this account gave its conductor, or '' for the default.
  function conductorName() { return _clean(_read().conductor_name, CONDUCTOR_NAME_MAX); }

  // The voice this account chose for its conductor in each theme, by the
  // voice's name in the on-device model's catalog, or '' for the theme's
  // own. `theme` is the theme's id (the light one of a pair of looks). A
  // choice made before choices were kept per theme (conductor_voice) was
  // made on NICE, and stays NICE's.
  const VOICE_THEME_MAX = 60, VOICE_CHOICES_MAX = 50;
  const _voiceKey = (theme) => _clean(theme, VOICE_THEME_MAX) || 'nice';
  const _voiceChoices = (data) => {
    const all = data.conductor_voices;
    return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
  };

  function conductorVoice(theme) {
    const data = _read(), key = _voiceKey(theme), all = _voiceChoices(data);
    if (Object.prototype.hasOwnProperty.call(all, key)) return _clean(all[key], NAME_MAX);
    return key === 'nice' ? _clean(data.conductor_voice, NAME_MAX) : '';
  }

  function setConductorVoice(name, theme) {
    const data = _read(), key = _voiceKey(theme);
    const clean = _clean(name, NAME_MAX);
    if (clean === conductorVoice(theme)) return clean;
    const all = Object.fromEntries(Object.entries(_voiceChoices(data)).filter(([k]) => k !== key));
    if (clean) {
      // The oldest choices make room past the limit.
      Object.keys(all).slice(0, Math.max(0, Object.keys(all).length - (VOICE_CHOICES_MAX - 1))).forEach(k => { delete all[k]; });
      Object.defineProperty(all, key, { value: clean, enumerable: true, writable: true, configurable: true });
    }
    if (key === 'nice') delete data.conductor_voice;
    if (Object.keys(all).length) data.conductor_voices = all; else delete data.conductor_voices;
    _write(data, { type: 'conductor-voice' });
    return clean;
  }

  // The chats shown beside the conductor's conversation: the ones it has
  // written in, latest first, until the user hides them. Only chats that
  // are still there and not put away.
  const CONDUCTOR_PANES_MAX = 3;
  function conductorPanes() {
    const data = _read();
    const own = data.chats.find(c => c.conductor);
    if (!own || !Array.isArray(own.panes)) return [];
    return own.panes.map(id => data.chats.find(c => c.id === id)).filter(c => c && !c.archived_at && !c.conductor);
  }

  // Every chat the conductor has read or written in, for the tabs over its
  // conversation: in the order it came to them, so a tab holds its place,
  // the oldest making room past the limit. One archived or deleted is left
  // out. The chats beside it always have one, from before this was kept too.
  const CONDUCTOR_CHATS_MAX = 12;
  function conductorChats() {
    const data = _read();
    const own = data.chats.find(c => c.conductor);
    if (!own) return [];
    const list = (v) => Array.isArray(v) ? v : [];
    return [...new Set([...list(own.worked), ...list(own.panes)])]
      .map(id => data.chats.find(c => c.id === id)).filter(c => c && !c.archived_at && !c.conductor);
  }
  function noteConductorChat(chatId) {
    const data = _read();
    const own = data.chats.find(c => c.conductor);
    const c = data.chats.find(x => x.id === chatId);
    if (!own || !c || c.conductor) return;
    const worked = Array.isArray(own.worked) ? own.worked : [];
    if (worked.includes(chatId)) return;
    // Those gone for good give up their place first.
    own.worked = [...worked.filter(id => data.chats.some(x => x.id === id)), chatId].slice(-CONDUCTOR_CHATS_MAX);
    _write(data, { type: 'conductor-panes' });
  }

  function _setPanes(next) {
    const data = _read();
    const own = data.chats.find(c => c.conductor);
    if (!own) return;
    const had = JSON.stringify(own.panes || []);
    const ids = next(Array.isArray(own.panes) ? own.panes : []).slice(0, CONDUCTOR_PANES_MAX);
    if (JSON.stringify(ids) === had) return;
    if (ids.length) own.panes = ids; else delete own.panes;
    _write(data, { type: 'conductor-panes' });
  }
  function showConductorPane(chatId) {
    const c = _read().chats.find(x => x.id === chatId);
    if (!c || c.conductor) return;
    noteConductorChat(chatId);
    _setPanes(list => [chatId, ...list.filter(id => id !== chatId)]);
  }
  function hideConductorPane(chatId) { _setPanes(list => list.filter(id => id !== chatId)); }

  function setConductorName(name) {
    const data = _read();
    const clean = _clean(name, CONDUCTOR_NAME_MAX);
    if (clean === (data.conductor_name || '')) return clean;
    if (clean) data.conductor_name = clean; else delete data.conductor_name;
    _write(data, { type: 'conductor' });
    return clean;
  }

  /* ── Archive ── */
  // A project archives whole: its chats go with it and come back with it.
  function _setArchived(kind, id, on) {
    const data = _read();
    const list = kind === 'project' ? data.projects : data.chats;
    const x = list.find(y => y.id === id);
    if (!x || x.temporary || !!x.archived_at === !!on) return false;
    if (on) x.archived_at = _now(); else delete x.archived_at;
    _set(x, 'archived_at');
    _write(data, { type: kind, id, archived: !!on });
    return true;
  }
  function archiveProject(id, on = true) { return _setArchived('project', id, on); }
  function archiveChat(id, on = true) { return _setArchived('chat', id, on); }

  // What the user archived, most recent first.
  function archived() {
    const data = _read();
    const byArchived = (a, b) => String(b.archived_at).localeCompare(String(a.archived_at));
    return {
      projects: data.projects.filter(p => p.archived_at).sort(byArchived),
      chats: data.chats.filter(c => c.archived_at).sort(byArchived),
    };
  }

  function chat(id) { return _read().chats.find(c => c.id === id) || null; }

  // A temporary chat is in no project and no list, is never written to
  // storage or synced, and is gone on a reload or a sign-out (see _read).
  function createChat({ projectId = null, model = null, title = '', temporary = false } = {}) {
    const data = _read();
    const pid = !temporary && projectId && data.projects.some(p => p.id === projectId) ? projectId : null;
    const now = _now();
    const c = { id: _id(), project_id: pid, title: _clean(title, TITLE_MAX), model: model || null, created_at: now, updated_at: now, ...(temporary ? { temporary: true } : {}) };
    data.chats.push(c);
    data.messages[c.id] = [];
    _write(data, { type: 'chat', id: c.id });
    return c;
  }

  // A chat still empty, and in no project, may be made temporary or kept
  // again (see createChat).
  function setChatTemporary(id, on) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    if (!c || c.conductor || c.project_id || c.archived_at || (data.messages[id] || []).length) return false;
    if (!!c.temporary === !!on) return true;
    if (on) c.temporary = true; else delete c.temporary;
    _write(data, { type: 'chat', id });
    return true;
  }

  // This tab's temporary chats.
  function temporaryChats() { return _read().chats.filter(c => c.temporary); }

  function renameChat(id, title) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    const clean = _clean(title, TITLE_MAX);
    if (!c || !clean || clean === c.title) return c || null;
    c.title = clean;
    _set(c, 'title');
    _write(data, { type: 'chat', id });
    return c;
  }

  function setChatModel(id, model) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    if (!c || !model || c.model === model) return c || null;
    c.model = model;
    _set(c, 'model');
    _write(data, { type: 'chat', id });
    return c;
  }

  // How hard this chat's model thinks (TokenConfig effort level); null for
  // the model's own default.
  function setChatEffort(id, level) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    const next = level || null;
    if (!c || (c.effort || null) === next) return c || null;
    if (next) c.effort = next; else delete c.effort;
    _set(c, 'effort');
    _write(data, { type: 'chat', id });
    return c;
  }

  // Web search and page reading for this chat (ChatBrowse), off by default.
  function setChatBrowse(id, on) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    if (!c || !!c.browse === !!on) return c || null;
    if (on) c.browse = true; else delete c.browse;
    _set(c, 'browse');
    _write(data, { type: 'chat', id });
    return c;
  }

  // Research: each reply searches the web several times and writes a
  // report with its sources. Off by default.
  function setChatResearch(id, on) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    if (!c || !!c.research === !!on) return c || null;
    if (on) c.research = true; else delete c.research;
    _set(c, 'research');
    _write(data, { type: 'chat', id });
    return c;
  }

  // Image: each message makes a picture (ChatImage) instead of a reply in
  // words. Off by default.
  function setChatImage(id, on) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    if (!c || !!c.image === !!on) return c || null;
    if (on) c.image = true; else delete c.image;
    _set(c, 'image');
    _write(data, { type: 'chat', id });
    return c;
  }

  // The connected accounts (mcp_connections ids) this chat's model may use,
  // up to CONNECTORS_MAX; none by default.
  const CONNECTORS_MAX = 10;
  function setChatConnectors(id, ids) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    if (!c) return null;
    const next = [...new Set((Array.isArray(ids) ? ids : []).filter(x => typeof x === 'string' && x))].slice(0, CONNECTORS_MAX);
    const was = Array.isArray(c.connectors) ? c.connectors : [];
    if (next.length === was.length && next.every((x, i) => x === was[i])) return c;
    if (next.length) c.connectors = next; else delete c.connectors;
    _set(c, 'connectors');
    _write(data, { type: 'chat', id });
    return c;
  }

  // Into a project, or out of any (null).
  function moveChat(id, projectId) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    if (!c || c.temporary) return null;
    const pid = projectId && data.projects.some(p => p.id === projectId) ? projectId : null;
    if (c.project_id === pid) return c;
    c.project_id = pid;
    _set(c, 'project_id');
    _write(data, { type: 'chat', id, moved: true });
    return c;
  }

  // A new chat with this one's conversation so far, to take another way.
  // A reply still being written stays behind. Linked pages come along with
  // their text, so the fork's model has what the thread was built on; the
  // account's page-text budget (_trimPages) still holds.
  // Every copied message has a new id, and what a message's files and
  // pictures are kept under is its id (FileStore): `each(fromId, toId)` is
  // told of each copy once the fork is saved, so the caller can keep them
  // under the new one too.
  function forkChat(id, each) {
    const data = _read();
    const c = data.chats.find(x => x.id === id);
    if (!c || c.temporary) return null;
    const now = _now();
    const copy = ' (fork)';
    const title = c.title ? _short(c.title, TITLE_MAX - copy.length) + copy : '';
    const f = { id: _id(), project_id: c.project_id || null, title, model: c.model || null, created_at: now, updated_at: now, ...(c.browse ? { browse: true } : {}), ...(c.research ? { research: true } : {}), ...(c.image ? { image: true } : {}), ...(c.effort ? { effort: c.effort } : {}), ...(Array.isArray(c.connectors) && c.connectors.length ? { connectors: c.connectors.slice() } : {}) };
    data.chats.push(f);
    const pairs = [];
    data.messages[f.id] = (data.messages[id] || [])
      .filter(m => m.status !== 'pending')
      .map(m => {
        const copy = JSON.parse(JSON.stringify(m));
        copy.id = _id();
        pairs.push([m.id, copy.id]);
        // Its own time, so the page-text budget trims the fork before the
        // chat it came from.
        copy.created_at = now;
        return copy;
      });
    _trimPages(data);
    _write(data, { type: 'chat', id: f.id });
    if (typeof each === 'function') pairs.forEach(([from, to]) => each(from, to));
    return f;
  }

  function deleteChat(id) {
    const data = _read();
    const chat = data.chats.find(c => c.id === id);
    if (!chat) return false;
    data.chats = data.chats.filter(c => c.id !== id);
    _dropDraftsOf([id], data);
    _dropMessages(data, chat);
    _write(data, { type: 'chat', id, deleted: true });
    return true;
  }

  /* ── Messages ── */
  function messages(chatId) { return (_read().messages[chatId] || []).slice(); }

  // A chat with no title takes its first prompt as one.
  function addMessage(chatId, msg) {
    const data = _read();
    const c = data.chats.find(x => x.id === chatId);
    if (!c) return null;
    const m = {
      id: _id(),
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      text: String(msg.text == null ? '' : msg.text),
      model: msg.model || null,
      created_at: _now(),
      ...(msg.status ? { status: msg.status } : {}),
      // Only the submitted message opts in. Editing or retrying it keeps that choice.
      ...((msg.verify === true || msg.verify === 'app') && msg.role === 'user' && !msg.from ? { verify: msg.verify } : {}),
      // Written by the conductor, not typed by the user.
      ...(msg.from === 'conductor' && msg.role !== 'assistant' ? { from: 'conductor' } : {}),
      // Files go by name only: their contents stay with the send.
      ...(Array.isArray(msg.files) && msg.files.length
        ? { files: msg.files.map(f => ({ name: _clean(f && f.name, NAME_MAX * 2) || 'File', kind: (f && f.kind) || null })) }
        : {}),
    };
    (data.messages[chatId] = data.messages[chatId] || []).push(m);
    if (m.role === 'user' && !c.title) c.title = _short(m.text || (m.files && m.files[0].name));
    c.updated_at = m.created_at;
    _write(data, { type: 'message', chatId, id: m.id });
    return m;
  }

  // What a reply did on the way (searched, read a page, ran code):
  // { kind, title, url, code, output }.
  const _steps = (list) => (Array.isArray(list) ? list : []).slice(0, 40).map(s => ({
    kind: String((s && s.kind) || 'other').slice(0, 20),
    title: _clean(s && s.title, 200),
    ...(s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url) ? { url: s.url.slice(0, 2000) } : {}),
    ...(s && typeof s.code === 'string' ? { code: _cut(s.code, 5000) } : {}),
    ...(s && typeof s.output === 'string' && s.output ? { output: _cut(s.output, 3000) } : {}),
  }));

  // The chats the conductor read or wrote in for a reply, one entry each, in
  // the order it came to them: { id, asked }, asked being its own message
  // there (whose answer it got), left out for a chat it only read.
  const _used = (list) => {
    const out = [];
    for (const u of Array.isArray(list) ? list : []) {
      if (!u || typeof u.id !== 'string' || !u.id) continue;
      const have = out.find(x => x.id === u.id);
      const asked = typeof u.asked === 'string' && u.asked ? { asked: u.asked } : {};
      if (have) Object.assign(have, asked); else if (out.length < CONDUCTOR_CHATS_MAX) out.push({ id: u.id, ...asked });
    }
    return out;
  };

  // The pages a reply's web search cited: { url, title }, http(s) only.
  const SOURCES_MAX = 12;
  const _sources = (list) => (Array.isArray(list) ? list : [])
    .filter(c => c && typeof c.url === 'string' && /^https?:\/\//i.test(c.url))
    .slice(0, SOURCES_MAX)
    .map(c => ({ url: c.url.slice(0, 2000), title: _clean(c.title, 200) }));
  // Google's Search suggestions for a grounded reply: its own HTML, which
  // the chat shows only in a sandboxed frame.
  const SUGGEST_MAX = 20000;

  // The pages a user's message linked, as read for it: { url, title, text }
  // or { url, error }. Kept so a follow-up question still has them; text
  // is cut to what was sent with the prompt.
  // A message keeps at most PAGES_MAX pages, and an account at most
  // PAGES_TEXT_TOTAL of their text: past that the oldest pages keep their
  // address and title only, so the account's one record stays well inside
  // the browser's storage.
  const PAGES_MAX = 3;
  const PAGE_TEXT_MAX = 6000;
  const PAGES_TEXT_TOTAL = 600000;
  const _http = (u) => typeof u === 'string' && /^https?:\/\//i.test(u);
  const _pages = (list) => (Array.isArray(list) ? list : [])
    .filter(p => p && _http(p.url))
    .slice(0, PAGES_MAX)
    .map(p => ({
      url: p.url.slice(0, 2000),
      ...(_http(p.from) && p.from !== p.url ? { from: p.from.slice(0, 2000) } : {}),
      ...(p.error ? { error: _clean(p.error, 300) } : { title: _clean(p.title, 200), text: _cut(String(p.text == null ? '' : p.text), PAGE_TEXT_MAX) }),
    }));
  function _trimPages(data) {
    const all = [];
    Object.values(data.messages || {}).forEach(list => (list || []).forEach(m => (m.pages || []).forEach(p => { if (p.text) all.push({ m, p }); })));
    let total = all.reduce((n, x) => n + x.p.text.length, 0);
    all.sort((a, b) => String(a.m.created_at).localeCompare(String(b.m.created_at)));
    for (const x of all) {
      if (total <= PAGES_TEXT_TOTAL) break;
      total -= x.p.text.length;
      delete x.p.text;
    }
  }

  // Only a reply's text, status, model, steps, chats and search results, and the
  // pages a user's message linked, change after it is written.
  function updateMessage(chatId, id, patch) {
    const data = _read();
    const m = (data.messages[chatId] || []).find(x => x.id === id);
    // Gone (deleted, maybe in another tab): a reply ending here lets its draft go.
    if (!m) { if ('status' in patch && patch.status !== 'pending') _dropDraft(id); return null; }
    if ('text' in patch) m.text = String(patch.text == null ? '' : patch.text);
    if ('model' in patch) m.model = patch.model || null;
    if ('status' in patch) {
      if (patch.status) m.status = patch.status; else delete m.status;
      // Finished, stopped or failed: its draft has served.
      if (patch.status !== 'pending') _dropDraft(id);
    }
    if ('steps' in patch) { const st = _steps(patch.steps); if (st.length) m.steps = st; else delete m.steps; }
    // Preview data and saved SQLite databases never become chat state.
    if ('appBuild' in patch && m.role === 'assistant') {
      if (!patch.appBuild && _hasDatabase(m)) _dropDatabases(chat(chatId), [m]);
      if (patch.appBuild) m.appBuild = patch.appBuild;
      else delete m.appBuild;
    }
    // The chats the conductor used for this reply (see _used).
    if ('chats' in patch) { const u = _used(patch.chats); if (u.length) m.chats = u; else delete m.chats; }
    if ('sources' in patch) { const so = _sources(patch.sources); if (so.length) m.sources = so; else delete m.sources; }
    if ('suggest' in patch) {
      if (typeof patch.suggest === 'string' && patch.suggest && patch.suggest.length <= SUGGEST_MAX) m.suggest = patch.suggest;
      else delete m.suggest;
    }
    if ('pages' in patch) { const pg = _pages(patch.pages); if (pg.length) m.pages = pg; else delete m.pages; _trimPages(data); }
    // No cost (null) clears it: Number(null) is 0, which would read "Free".
    if ('cost' in patch) { const n = patch.cost == null ? NaN : Math.floor(Number(patch.cost)); if (n >= 0 && n < 1e6) m.cost = n; else delete m.cost; }
    // Billing by real tokens: what the reply cost in micros, and the tokens it used.
    for (const k of ['costMicros', 'tokensIn', 'tokensOut']) {
      if (!(k in patch)) continue;
      const n = patch[k] == null ? NaN : Math.floor(Number(patch[k]));
      if (n >= 0 && n < 1e12) m[k] = n; else delete m[k];
    }
    // The input its provider counted: how full the model's context window was (ContextMeter).
    if ('inputTokens' in patch) { const n = Math.floor(Number(patch.inputTokens)); if (n > 0 && n < 1e8) m.inputTokens = n; else delete m.inputTokens; }
    // The pictures a reply made, by name: they stay on this device (FileStore).
    if ('images' in patch) {
      const im = (Array.isArray(patch.images) ? patch.images : []).filter(x => x && x.name).slice(0, 4).map(x => ({ name: _clean(x.name, NAME_MAX * 2) }));
      if (im.length) m.images = im; else delete m.images;
    }
    if ('searchNote' in patch) { if (patch.searchNote) m.searchNote = String(patch.searchNote).slice(0, 20); else delete m.searchNote; }
    // The model picked, when it was unavailable and another answered.
    if ('insteadOf' in patch) { if (patch.insteadOf) m.insteadOf = String(patch.insteadOf); else delete m.insteadOf; }
    // The reply ran into its model's length limit, or ('credit') into what the
    // balance could pay for: it stops part-way.
    if ('cut' in patch) { if (patch.cut) m.cut = patch.cut === 'credit' ? 'credit' : true; else delete m.cut; }
    _write(data, { type: 'message', chatId, id });
    return m;
  }

  // A message of the user's, edited to be sent again: its new text, and
  // everything after it (the reply it had, and later turns) gone. The pages
  // it linked go too, to be read again from its new text.
  function rewriteMessage(chatId, id, text) {
    const data = _read();
    const list = data.messages[chatId] || [];
    const at = list.findIndex(m => m.id === id);
    if (at < 0 || list[at].role !== 'user') return null;
    const m = list[at];
    m.text = String(text == null ? '' : text).trim();
    m.edited_at = _now();
    delete m.pages;
    const removed = list.slice(at + 1);
    for (const x of removed) _dropDraft(x.id);
    data.messages[chatId] = list.slice(0, at + 1);
    const chat = data.chats.find(c => c.id === chatId);
    if (chat) chat.updated_at = _now();
    _noteGone(chat, removed);
    _dropDatabases(chat, removed);
    _write(data, { type: 'message', chatId, id, edited: true });
    return m;
  }

  /** Every message, in any chat of this account's (archived too), that came with files or made pictures. */
  function fileMessageIds() {
    const data = _read();
    const ids = [];
    for (const list of Object.values(data.messages || {})) for (const m of list || []) if ((m.files || []).length || (m.images || []).length) ids.push(m.id);
    // A project's images and PDFs are kept the same way.
    for (const p of data.projects || []) for (const f of p.files || []) if (isProjectMedia(f)) ids.push('pfile-' + f.id);
    return ids;
  }

  function removeMessage(chatId, id) {
    const data = _read();
    const list = data.messages[chatId];
    if (!list || !list.some(m => m.id === id)) return false;
    data.messages[chatId] = list.filter(m => m.id !== id);
    const chat = data.chats.find(c => c.id === chatId);
    const removed = list.filter(m => m.id === id);
    _noteGone(chat, removed);
    _dropDatabases(chat, removed);
    _dropDraft(id);
    _write(data, { type: 'message', chatId, id, deleted: true });
    return true;
  }

  /* ── Drafts: the text of a reply still streaming ──
     Kept apart from the chats (Utils.KEYS.chatDrafts, small, one per
     account), written at most every DRAFT_MS and when the page is hidden,
     so a reload or a closed page keeps what had streamed in. Each draft
     names the tab that writes it (sessionStorage, which a reload keeps), so
     a tab still streaming in another window is told apart from this one's
     last page. A draft goes when its reply finishes, stops or fails. */
  const DRAFT_MS = 500;
  const DRAFT_BEAT_MS = 2000;  // an open reply's draft is refreshed this often, text or not
  const DRAFT_STALE_MS = 6000; // a draft this old has no tab writing it
  const DRAFT_MAX = 200000;
  const _open = new Map();     // reply id → { chatId, text, key, chats }: this tab's replies on their way
  let _draftTimer = 0, _beat = 0, _recheck = 0;
  let _tab = null;
  function _tabId() {
    if (_tab) return _tab;
    try { _tab = sessionStorage.getItem(Utils.KEYS.chatTab); } catch {}
    if (!_tab) {
      _tab = _id();
      try { sessionStorage.setItem(Utils.KEYS.chatTab, _tab); } catch {}
    }
    return _tab;
  }
  const _draftKey = () => Utils.KEYS.chatDrafts(_userId());
  function _readDrafts(key = _draftKey()) {
    try {
      const d = JSON.parse(localStorage.getItem(key) || '{}');
      return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
    } catch { return {}; }
  }
  function _writeDrafts(d, key = _draftKey()) {
    try {
      if (Object.keys(d).length) localStorage.setItem(key, JSON.stringify(d));
      else localStorage.removeItem(key);
    } catch { /* storage full: the draft is lost, the reply still finishes */ }
  }
  // The reply as stored under the account it began in, or null.
  function _storedReply(v, id, seen) {
    let data;
    if (v.chats === _key()) data = _read();
    else if (seen && seen.has(v.chats)) data = seen.get(v.chats);
    else {
      try { data = JSON.parse(_raw(v.chats) || 'null'); } catch { data = null; }
      if (seen) seen.set(v.chats, data);
    }
    const list = data && data.messages && data.messages[v.chatId];
    return (Array.isArray(list) && list.find(m => m.id === id)) || null;
  }
  // Writes this tab's open replies, each under the account it began in.
  // One no longer on its way (finished, or its chat or message deleted,
  // here or in another tab) is let go, so nothing writes it again.
  function _flushDrafts() {
    if (_draftTimer) { clearTimeout(_draftTimer); _draftTimer = 0; }
    if (!_open.size) return;
    const at = Date.now(), tab = _tabId();
    const byKey = new Map();
    const drafts = (key) => { if (!byKey.has(key)) byKey.set(key, _readDrafts(key)); return byKey.get(key); };
    const seen = new Map(); // another account's record, read once a pass
    for (const [id, v] of [..._open]) {
      const m = _storedReply(v, id, seen);
      if (!m || m.status !== 'pending') { _open.delete(id); delete drafts(v.key)[id]; continue; }
      // A temporary chat's reply is open here, but nothing of it is written.
      if (v.temp) continue;
      drafts(v.key)[id] = { chatId: v.chatId, text: v.text, at, tab, ...(typeof v.costMicros === 'number' ? { costMicros: v.costMicros } : {}), ...(v.model ? { model: v.model } : {}) };
    }
    for (const [key, d] of byKey) _writeDrafts(d, key);
    if (!_open.size) _stopBeat();
  }
  function _stopBeat() { if (_beat) { clearInterval(_beat); _beat = 0; } }
  /** The text so far of a reply on its way ('' before any), kept so a reload finds it and other tabs leave it be. `extra.costMicros`: what it cost, once known (0 when moved to the free model); `extra.model`: the model that answered, when a downgrade changed it. */
  function saveDraft(chatId, id, text, extra = {}) {
    if (!id || typeof text !== 'string') return;
    const was = _open.get(id);
    const costMicros = typeof extra.costMicros === 'number' ? extra.costMicros : (was ? was.costMicros : undefined);
    const model = typeof extra.model === 'string' ? extra.model : (was ? was.model : undefined);
    const temp = was ? !!was.temp : !!(chat(chatId) || {}).temporary;
    _open.set(id, { chatId, text: _cut(text, DRAFT_MAX), key: was ? was.key : _draftKey(), chats: was ? was.chats : _key(), ...(temp ? { temp: true } : {}), ...(typeof costMicros === 'number' ? { costMicros } : {}), ...(model ? { model } : {}) });
    if (!was) _flushDrafts(); // at once: other tabs see it is open
    else if (!_draftTimer && typeof setTimeout === 'function') _draftTimer = setTimeout(_flushDrafts, DRAFT_MS);
    if (!_beat && typeof setInterval === 'function') _beat = setInterval(_flushDrafts, DRAFT_BEAT_MS);
  }
  function _dropDraft(id) {
    const was = _open.get(id);
    _open.delete(id);
    if (!_open.size) _stopBeat();
    const key = was ? was.key : _draftKey();
    const d = _readDrafts(key);
    if (id in d) { delete d[id]; _writeDrafts(d, key); }
  }
  // The drafts of chats that go, and of their project: replies on their way,
  // and what was typed and not sent (NiceChatView's, by place: 'chat:' + id,
  // or 'code:' + the message whose code was changed). Called while their
  // messages are still in `data`.
  function _dropDraftsOf(goneIds, data) {
    const ids = new Set(goneIds.flatMap(id => [id, ...(data.messages[id] || []).map(m => m.id)]));
    for (const [id, v] of _open) if (ids.has(v.chatId)) _open.delete(id);
    if (!_open.size) _stopBeat();
    const d = _readDrafts();
    const kept = Object.fromEntries(Object.entries(d).filter(([, v]) => !ids.has(v && v.chatId)));
    if (Object.keys(kept).length !== Object.keys(d).length) _writeDrafts(kept);
    try {
      const key = Utils.KEYS.chatUnsent(_userId()), all = JSON.parse(localStorage.getItem(key));
      for (const place of Object.keys(all)) if (ids.has(place.split(':')[1])) delete all[place];
      localStorage.setItem(key, JSON.stringify(all));
    } catch { /* none kept */ }
  }

  // A reply still on its way when the page went away never comes back:
  // it reads as stopped next time instead of waiting forever, with the text
  // it had streamed. One another tab is still writing (a fresh draft of
  // another tab's) is left to it; a later pass looks again.
  function _settleStale(data) {
    let changed = false, waiting = false;
    const drafts = _readDrafts();
    const now = Date.now(), tab = _tabId();
    // The desktop app has one window, so no other tab can be writing: a
    // reply left by the run before is settled at once, not after a wait
    // that showed "Thinking" over text already there.
    const alone = typeof window !== 'undefined' && !!(window.NiceDesktop && window.NiceDesktop.isDesktop);
    const pending = new Set();
    Object.values(data.messages).forEach(list => (list || []).forEach(m => {
      if (m.status !== 'pending') return;
      // This tab's own reply still on its way (an account switched back): not stale.
      if (_open.has(m.id)) { pending.add(m.id); return; }
      const d = drafts[m.id];
      if (!alone && d && d.tab !== tab && now - (Number(d.at) || 0) < DRAFT_STALE_MS) { pending.add(m.id); waiting = true; return; }
      m.status = 'stopped';
      if (d && typeof d.text === 'string' && d.text.trim()) m.text = d.text.slice(0, DRAFT_MAX);
      // A cost known before the page went (a reply moved to the free model)
      // comes back with it; one charged in dollars is on the ledger.
      const n = d ? Math.floor(Number(d.costMicros)) : NaN;
      if (n >= 0 && n < 1e12) m.costMicros = n;
      const t = d ? Math.floor(Number(d.cost)) : NaN;
      if (t >= 0 && t < 1e6) m.cost = t;
      // The model that answered, when a downgrade changed it.
      if (d && typeof d.model === 'string' && d.model) m.model = d.model.slice(0, 120);
      changed = true;
    }));
    // What's left is a draft of a reply that is gone or settled.
    const kept = Object.fromEntries(Object.entries(drafts).filter(([id]) => pending.has(id)));
    if (Object.keys(kept).length !== Object.keys(drafts).length) _writeDrafts(kept);
    if (waiting && !_recheck && typeof setTimeout === 'function') {
      _recheck = setTimeout(() => {
        _recheck = 0;
        // From storage, not this tab's copy: the other tab may have finished.
        _cache = null;
        const again = _read();
        if (_settleStale(again)) _write(again, { type: 'external' });
      }, DRAFT_STALE_MS + 500);
    }
    return changed;
  }

  // Puts messages in, together, after the last one no newer than they are.
  // None that is there moves: a device's clock can be minutes off, and a
  // reply stays after what it answers.
  function _putIn(list, ...add) {
    const t = String(add[0].created_at || '');
    let at = list.length;
    while (at && String(list[at - 1].created_at || '') > t) at--;
    list.splice(at, 0, ...add);
  }

  /* ── Scheduled chats (ChatSchedules) ──
     Each schedule's answers go in one chat, whose id comes from the
     schedule's, and each run in two messages, the prompt and its answer,
     whose ids come from the run's: two devices that both put a run in
     have one chat and one copy of it once they sync. */
  const scheduleChatId = (scheduleId) => 'schedule-' + scheduleId;
  function addScheduledRun(schedule, run) {
    if (!schedule || !run || typeof schedule.id !== 'string' || typeof run.id !== 'string') return null;
    if (run.status !== 'done' && run.status !== 'error') return null;
    const data = _read();
    const id = scheduleChatId(schedule.id);
    const iso = (t) => { const d = new Date(t); return t && !isNaN(d) ? d.toISOString() : null; };
    const asked = iso(run.queued_at) || _now();
    const ended = iso(run.finished_at) || asked;
    let c = data.chats.find(x => x.id === id);
    if (!c) {
      const conns = (Array.isArray(schedule.connectors) ? schedule.connectors : []).filter(x => typeof x === 'string' && x).slice(0, CONNECTORS_MAX);
      c = { id, project_id: null, title: _short(schedule.title) || 'Scheduled chat', model: run.model || schedule.model || null, created_at: asked, updated_at: asked, schedule: schedule.id, ...(conns.length ? { connectors: conns } : {}) };
      data.chats.push(c);
    }
    const list = data.messages[id] = data.messages[id] || [];
    if (list.some(m => m.id === run.id + ':a')) return c;
    const failed = run.status === 'error';
    const steps = _steps((Array.isArray(run.steps) ? run.steps : []).map(st => ({ kind: 'connector', title: String((st && st.title) || '') + (st && st.ok === false ? ' (not done)' : '') })));
    const n = (v) => { const x = Math.floor(Number(v)); return x >= 0 && x < 1e12 ? x : 0; };
    _putIn(list, { id: run.id + ':q', role: 'user', text: String(run.prompt || ''), model: null, created_at: asked }, {
      id: run.id + ':a', role: 'assistant',
      text: String((failed ? run.error : run.reply) || (failed ? 'It failed.' : '')),
      model: run.model || null, created_at: ended,
      ...(failed ? { status: 'error' } : {}),
      ...(steps.length ? { steps } : {}),
      ...(!failed || n(run.cost_micros) ? { costMicros: n(run.cost_micros), tokensIn: n(run.tokens_in), tokensOut: n(run.tokens_out) } : {}),
    });
    if (String(ended) > String(c.updated_at || '')) c.updated_at = ended;
    _write(data, { type: 'message', chatId: id, id: run.id + ':a' });
    return c;
  }

  /* ── Sync (ChatSync) ──
     The account's projects, and its chats each with its messages, as
     items another device can take: { kind, id, data }. The conductor's
     conversation is one per account, so it is the item 'conductor' on
     every device, whatever its id on each. */
  const CONDUCTOR_ITEM = 'conductor';
  function syncItems() {
    const data = _read();
    const out = data.projects.map(p => ({ kind: 'project', id: p.id, data: p }));
    for (const c of data.chats) {
      if (c.temporary) continue;
      const id = c.conductor ? CONDUCTOR_ITEM : c.id;
      out.push({ kind: 'chat', id, data: { chat: { ...c, id }, messages: data.messages[c.id] || [] } });
    }
    return out;
  }

  // Items from another device, written as one change: { kind, id, data },
  // or { kind, id, deleted: true }. Anything not shaped like an item is left out.
  function applySync(items) {
    const data = _read();
    let changed = false;
    for (const it of items || []) {
      if (!it || typeof it.id !== 'string') continue;
      if (it.kind === 'project') {
        const i = data.projects.findIndex(p => p.id === it.id);
        if (it.deleted) { if (i >= 0) { data.projects.splice(i, 1); changed = true; } continue; }
        const p = it.data;
        if (!p || typeof p !== 'object' || p.id !== it.id || typeof p.name !== 'string') continue;
        if (i >= 0) data.projects[i] = p; else data.projects.push(p);
        changed = true;
      } else if (it.kind === 'chat') {
        const conductor = it.id === CONDUCTOR_ITEM;
        const local = conductor ? data.chats.find(c => c.conductor) : data.chats.find(c => c.id === it.id);
        if (it.deleted) {
          if (local) { _dropDraftsOf([local.id], data); data.chats = data.chats.filter(c => c !== local); _dropMessages(data, local); changed = true; }
          continue;
        }
        const d = it.data;
        if (!d || !d.chat || typeof d.chat !== 'object' || !Array.isArray(d.messages) || d.chat.id !== it.id) continue;
        const id = local ? local.id : (conductor ? _id() : it.id);
        const chat = { ...d.chat, id, ...(conductor ? { conductor: true } : {}) };
        if (!conductor) delete chat.conductor;
        if (local) data.chats[data.chats.indexOf(local)] = chat; else data.chats.push(chat);
        data.messages[id] = d.messages.filter(m => m && typeof m.id === 'string' && (m.role === 'user' || m.role === 'assistant'));
        changed = true;
      }
    }
    if (changed) _write(data, { type: 'sync' });
    return changed;
  }

  /* ── Chats made signed out ──
     The guest's record (Utils.KEYS.chats(null)) is let go to the account
     that signs in: its projects and chats join the account's, and the
     guest's record goes, so a second account signing in later doesn't get
     them too. A chat or project the account already has (the same id) stays
     as the account's. The account has one conversation with its conductor,
     so the guest's messages with it join that one, and the name and voice
     the guest gave it come too when the account has none. Temporary chats are not
     in the record, and are not kept. With sync on, the chats moved are new
     here, and go to the account as any new chat does (ChatSync). The files
     and pictures of their messages follow (FileStore). */
  function _readGuest(key) {
    let g = null;
    try { g = JSON.parse(_raw(key) || 'null'); } catch { g = null; }
    if (!g || g.v !== VERSION || !Array.isArray(g.projects) || !Array.isArray(g.chats) || typeof g.messages !== 'object' || !g.messages) return null;
    return g;
  }

  // Puts the guest's projects and chats into `data`, the signed-in
  // account's record. Return only local transfer instructions, never SQLite bytes.
  function _takeSignedOut(data) {
    if (!_userId()) return false;
    const key = Utils.KEYS.chats(null);
    const guest = _readGuest(key);
    if (!guest) return false;
    const retry = Utils.guestOwner(key) === _userId();
    if (!Utils.claimGuest(key, _userId())) return false;
    const moves = [];
    function remember(from, to, list) {
      for (const m of list.filter(_hasDatabase)) {
        moves.push({ build: m.appBuild, from: _appScope([null, guest.born || ''], from, m.id),
          to: _appScope(_userId(), to, m.id) });
      }
    }
    const projects = new Set(data.projects.map(p => p.id));
    const chats = new Set(data.chats.map(c => c.id));
    let conductor = data.chats.find(c => c.conductor) || null;
    let took = false;
    for (const p of guest.projects) {
      if (!p || typeof p.id !== 'string' || projects.has(p.id)) continue;
      data.projects.push(p);
      projects.add(p.id);
      took = true;
    }
    for (const c of guest.chats) {
      if (!c || typeof c.id !== 'string' || c.temporary) continue;
      const list = (Array.isArray(guest.messages[c.id]) ? guest.messages[c.id] : []).filter(m => m && typeof m.id === 'string');
      if (c.conductor && conductor) {
        const mine = data.messages[conductor.id] = data.messages[conductor.id] || [];
        const have = new Set(mine.map(m => m.id));
        const add = list.filter(m => !have.has(m.id));
        remember(c.id, conductor.id, retry ? list.filter(m => !have.has(m.id) ||
          mine.some(old => old.id === m.id && _hasDatabase(old))) : add);
        if (!add.length) continue;
        add.forEach(m => _putIn(mine, m));
        const last = add.reduce((t, m) => (String(m.created_at || '') > t ? String(m.created_at) : t), String(conductor.updated_at || ''));
        if (last) conductor.updated_at = last;
        took = true;
        continue;
      }
      if (chats.has(c.id)) {
        if (retry) {
          const saved = new Set((data.messages[c.id] || []).filter(_hasDatabase).map(m => m.id));
          remember(c.id, c.id, list.filter(m => saved.has(m.id)));
        }
        continue;
      }
      remember(c.id, c.id, list);
      data.chats.push(c);
      data.messages[c.id] = list;
      chats.add(c.id);
      if (c.conductor) conductor = c;
      took = true;
    }
    // The name and voice given to the conductor signed out, when the
    // account has given it none of its own.
    const name = _clean(guest.conductor_name, CONDUCTOR_NAME_MAX);
    if (name && !_clean(data.conductor_name, CONDUCTOR_NAME_MAX)) { data.conductor_name = name; took = true; }
    const voice = _clean(guest.conductor_voice, NAME_MAX);
    const voices = Object.entries(_voiceChoices(guest))
      .map(([k, v]) => [_voiceKey(k), _clean(v, NAME_MAX)])
      .filter(([, v]) => v)
      .slice(-VOICE_CHOICES_MAX);
    if ((voice || voices.length) && !_clean(data.conductor_voice, NAME_MAX) && !Object.keys(_voiceChoices(data)).length) {
      if (voice) data.conductor_voice = voice;
      if (voices.length) data.conductor_voices = Object.fromEntries(voices);
      took = true;
    }
    return { key, took, moves };
  }

  // Moves the guest's chats into the signed-in account's record (`data`,
  // the record just read), writes it, and lets the guest's go once the
  // account's is saved. True when it wrote the account's record.
  function _adoptSignedOut(data, change) {
    if (_adopting && _adopting.owner !== _key() && (_writing.has(_adopting.owner) || _recovery.has(_adopting.owner))) return false;
    const t = _takeSignedOut(data);
    if (!t) return false;
    _adopting = { owner: _key(), uid: _userId(), guest: t.key, raw: _raw(t.key), moves: t.moves };
    if (t.took) _write(data, change);
    else if (!_unsaved) _finishAdoption(_key());
    return t.took;
  }

  function _finishAdoption(key) {
    if (!_adopting || _adopting.owner !== key) return;
    const { uid, guest, raw, moves } = _adopting;
    _adopting = null;
    if (!moves.length) return _releaseGuest(uid, guest, raw);
    // The account record is durable. Keep the guest claim until the local
    // snapshots have moved too, so a restart can safely resume the transfer.
    async function transfer() {
      if (typeof AppData === 'undefined') await LazyViews.load('AppWorkbench');
      for (const { build, from, to } of moves) {
        const source = await AppData.key(build.files, build.packages, from);
        const target = await AppData.key(build.files, build.packages, to);
        if (_raw(guest) !== raw || Utils.guestOwner(guest) !== uid) return;
        await AppData.move(source, target);
      }
      _releaseGuest(uid, guest, raw);
    }
    _track(transfer().catch(() => {
      if (_userId() === uid) _tell({ title: 'App data transfer paused', message: 'Allow local storage and reload to finish moving saved app data on this device.' });
    }));
  }

  function _releaseGuest(uid, guest, raw) {
    try {
      if (_raw(guest) !== raw) return;
      if (!Utils.finishGuest(guest, uid)) return;
      _forgetCopy(guest);
    } catch { return; } // left for the next sign-in
    if (typeof FileStore !== 'undefined' && FileStore.takeSignedOut) _track(FileStore.takeSignedOut(uid).catch(() => {}));
    if (_cacheKey === guest) {
      _cache = null;
      _emit({ type: 'external' });
    }
  }

  /* The rest kept signed out goes with the chats: the memory notes
     (MemoryStore.takeSignedOut) and the text typed and not sent
     (Utils.KEYS.chatUnsent, NiceChatView's, by place). A place where the
     account has text of its own keeps the account's. Each guest record goes
     once the account's is saved, so a second account signing in later
     doesn't get it; with storage full it stays for a later sign-in. */
  function _takeUnsent(uid) {
    const guestKey = Utils.KEYS.chatUnsent(null), key = Utils.KEYS.chatUnsent(uid);
    const read = (k) => {
      let d = null;
      try { d = JSON.parse(localStorage.getItem(k) || 'null'); } catch { d = null; }
      return d && typeof d === 'object' && !Array.isArray(d) ? d : null;
    };
    let had;
    try { had = localStorage.getItem(guestKey); } catch { return; }
    if (had === null || !Utils.claimGuest(guestKey, uid)) return;
    const guest = read(guestKey) || {};
    const all = read(key) || {};
    let took = false;
    for (const [place, d] of Object.entries(guest)) {
      if (Object.prototype.hasOwnProperty.call(all, place) || !d || typeof d.text !== 'string' || !d.text.trim()) continue;
      Object.defineProperty(all, place, { value: { text: d.text, at: Number(d.at) || 0 }, enumerable: true, writable: true, configurable: true });
      took = true;
    }
    try {
      if (took) localStorage.setItem(key, JSON.stringify(all));
      Utils.finishGuest(guestKey, uid);
    } catch { /* retry with the same account */ }
  }
  function _adoptOthers() {
    const uid = _userId();
    if (!uid) return;
    if (typeof MemoryStore !== 'undefined' && typeof MemoryStore.takeSignedOut === 'function') MemoryStore.takeSignedOut();
    _takeUnsent(uid);
  }

  // Another tab publishes the pointer only after its write commits. Wait
  // for that copy before redrawing, and ignore an already superseded read.
  function _storage(e) {
    const key = e.key;
    if (key === null) { clearCopies(); return; }
    if (_recovery.has(key)) {
      const state = _recovery.get(key);
      _changedElsewhere(state);
      _showRecovery(state);
      return;
    }
    if (!key.startsWith('nice-chats-')) return;
    const refresh = () => {
      if (key !== _key()) return;
      _cache = null;
      _emit({ type: 'external' });
    };
    const raw = localStorage.getItem(key);
    if (_pointer(raw) && typeof FileStore !== 'undefined' && FileStore.chatCopy) {
      _track(FileStore.chatCopy(key).then(row => {
        if (localStorage.getItem(key) !== raw || _writing.has(key)) return;
        if (row) _copies.set(key, row);
        refresh();
      }));
    } else {
      _copies.delete(key);
      refresh();
    }
  }

  function init({ banners } = {}) {
    _banners = banners;
    if (typeof window !== 'undefined') {
      // Closing, reloading or put away (a phone may end a hidden page
      // without pagehide): the latest streamed text is written now.
      window.addEventListener('pagehide', _flushDrafts);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') _flushDrafts(); });
      window.addEventListener('storage', _storage);
    }
    if (typeof State !== 'undefined') {
      State.on('user', () => {
        _adoptOthers();
        // The record may have been read already for this account (a view
        // drew first): the chats made signed out still join it.
        const same = _cacheKey === _key();
        if (!same) _cache = null;
        const data = _read();
        const settled = !same && _settleStale(data);
        if (_adoptSignedOut(data, { type: 'account' })) return;
        if (settled) _write(data, { type: 'external' });
        else if (!same) _emit({ type: 'account' });
      });
    }
    _adoptOthers();
    const data = _read();
    const settled = _settleStale(data);
    if (!_adoptSignedOut(data, { type: 'account' }) && settled) _write(data, { type: 'external' });
    if (typeof window !== 'undefined') setTimeout(_sayNearlyFull, 15000); // not while the page is opening
  }

  function _reset() {
    clearCopies();
    _banners = null;
    _open.clear(); _tab = null;
    if (_draftTimer) { clearTimeout(_draftTimer); _draftTimer = 0; }
    if (_recheck) { clearTimeout(_recheck); _recheck = 0; }
    _stopBeat();
  }

  return {
    EVENT, TITLE_MAX, NAME_MAX, INSTRUCTIONS_MAX, CONDUCTOR_NAME_MAX, PROJECT_FILES_MAX, PROJECT_FILES_CHARS,
    conductorChat, conductorName, setConductorName, conductorVoice, setConductorVoice, conductorPanes, showConductorPane, hideConductorPane, CONDUCTOR_PANES_MAX,
    conductorChats, noteConductorChat, CONDUCTOR_CHATS_MAX,
    init, projects, project, createProject, renameProject, setProjectInstructions, addProjectFile, addProjectMedia, removeProjectFile, projectFilesChars, isProjectMedia, PROJECT_MEDIA_MAX, deleteProject,
    archiveProject, archiveChat, archived,
    chats, chat, createChat, addScheduledRun, scheduleChatId, setChatTemporary, temporaryChats, renameChat, setChatModel, setChatEffort, setChatBrowse, setChatResearch, setChatImage, setChatConnectors, CONNECTORS_MAX, moveChat, forkChat, deleteChat,
    messages, addMessage, updateMessage, rewriteMessage, removeMessage, fileMessageIds, saveDraft, appStorageScope,
    syncItems, applySync, unsaved, born, exportRecord, damaged, unavailable,
    restore, pending, overflow, imported, clearCopies,
    _reset, _flushDrafts, _sayNearlyFull,
  };
})();
