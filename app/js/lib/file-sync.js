/* ═══════════════════════════════════════════════════════════════════
   NICE — FileSync
   The files of synced chats on every device: pictures NICE made, files
   sent with a message, and a project's images and PDFs. FileStore keeps
   them on this device; when the account syncs chats (ChatSync), each is
   also kept in the account's own folder of the chat-files bucket, as
   <user id>/<key>.<n>.json holding { kind, name, text | dataUrl }, so
   another device can read it when it needs it.

   - A file kept here goes up as it's kept (FileStore.put).
   - A file this device doesn't have comes down when it's asked for
     (FileStore.getMany), and is kept here from then on.
   - After a sync round, tidy() sends up the kept files the account
     doesn't have yet, and lets go of the account's files no chat or
     project uses any more, a day on, so another device's new chat has
     time to arrive first.
   Off, nothing about a file leaves the device.
═══════════════════════════════════════════════════════════════════ */
const FileSync = (() => {
  const BUCKET = 'chat-files';
  // The bucket's own limits (migration 20261210010000): a file of up to
  // 30 MB of JSON, and about 1 GB for the account.
  const MAX_FILE = 30 * 1024 * 1024;
  const MAX_TOTAL = 1024 * 1024 * 1024;
  const LIST_PAGE = 1000;
  const LIST_FRESH = 60 * 1000;
  const TIDY_EVERY = 10 * 60 * 1000;
  const UNUSED_FOR = 24 * 60 * 60 * 1000;

  let _list = null;   // { uid, at, keys: Map key → { names: [name], size, at } }
  let _tidied = 0;
  let _tidying = null;
  const _sent = new Set(); // keys sent up this session
  // Keys whose files did not all go up, and why: 'again' (it failed, and
  // tidy() tries again), 'full' (the account) or 'large' (for the bucket).
  let _left = { uid: null, why: new Map() };

  const _userId = () => { const u = typeof State !== 'undefined' ? State.get('user') : null; return (u && u.id) || null; };
  const _bucket = () => {
    const c = typeof SB !== 'undefined' ? SB.client : null;
    return c && c.storage ? c.storage.from(BUCKET) : null;
  };
  /** Whether this device keeps its files in the account: signed in, with sync on. */
  const on = () => !!_userId() && typeof ChatSync !== 'undefined' && ChatSync.enabled() && !!_bucket()
    && !(typeof SB !== 'undefined' && SB.isOnline && !SB.isOnline());

  const _name = (key, n) => `${key}.${n}.json`;
  function _parse(name) {
    const m = /^(.+)\.(\d+)\.json$/.exec(String(name || ''));
    return m ? { key: m[1], n: Number(m[2]) } : null;
  }

  // What a stored file may hold: a known kind, a name, and its text or a data URL.
  const KINDS = ['image', 'pdf', 'text', 'audio', 'video'];
  function _valid(f) {
    if (!f || typeof f !== 'object' || !KINDS.includes(f.kind) || typeof f.name !== 'string') return null;
    const out = { kind: f.kind, name: f.name.slice(0, 200) };
    if (typeof f.text === 'string') out.text = f.text;
    else if (typeof f.dataUrl === 'string' && /^data:[\w.+-]+\/[\w.+-]+;base64,/.test(f.dataUrl)) out.dataUrl = f.dataUrl;
    else return null;
    return out;
  }

  /** The account's files, by key (read again after a minute, or when asked). */
  async function _listed(force) {
    const uid = _userId();
    if (!force && _list && _list.uid === uid && Date.now() - _list.at < LIST_FRESH) return _list;
    const b = _bucket();
    const keys = new Map();
    for (let offset = 0; offset < 20 * LIST_PAGE; offset += LIST_PAGE) {
      const { data, error } = await b.list(uid, { limit: LIST_PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw new Error(error.message || 'list');
      for (const o of data || []) {
        const p = _parse(o.name);
        if (!p) continue;
        const k = keys.get(p.key) || { names: [], size: 0, at: 0 };
        k.names[p.n] = o.name;
        k.size += Number(o.metadata && o.metadata.size) || 0;
        k.at = Math.max(k.at, Date.parse(o.updated_at || o.created_at || '') || 0);
        keys.set(p.key, k);
      }
      if (!data || data.length < LIST_PAGE) break;
    }
    _list = { uid, at: Date.now(), keys };
    return _list;
  }
  const _total = (list) => [...list.keys.values()].reduce((n, k) => n + k.size, 0);

  /** How many files of each key the account has, by key: none while off,
      or when it can't be asked. */
  async function kept() {
    if (!on()) return new Map();
    try { return new Map([...(await _listed()).keys].map(([key, k]) => [key, k.names.filter(Boolean).length])); } catch { return new Map(); }
  }

  function _note(uid, key, why) {
    if (_left.uid !== uid) _left = { uid, why: new Map() };
    if ((_left.why.get(key) || '') === why) return;
    if (why) _left.why.set(key, why); else _left.why.delete(key);
    // Settings asks again what is behind.
    if (typeof ChatSync !== 'undefined' && ChatSync.EVENT) document.dispatchEvent(new CustomEvent(ChatSync.EVENT));
  }

  /** What of the files is only on this device, though sync is on, in words
      for Settings (ChatSync.behind). '' when all of them went up. */
  function behind() {
    if (!_left.why.size || _left.uid !== _userId()) return '';
    const used = new Set(typeof ChatStore !== 'undefined' ? ChatStore.fileMessageIds() : []);
    const why = [..._left.why].filter(([key]) => used.has(key)).map(([, w]) => w);
    if (why.includes('again')) return 'Some of your files are only on this device so far. La Forge keeps trying.';
    if (why.includes('full')) return 'Your account has no room for more files, so your newest ones are only on this device.';
    return !why.length ? '' : why.length === 1 ? 'A file is too large to copy to your account, so it is only on this device.'
      : 'Some of your files are too large to copy to your account, so they are only on this device.';
  }

  /** Sends a key's files up. Those too large for the bucket stay on this
      device. The first goes last: a key without it is not all there yet.
      What a key holds never changes, so a file already there is left as it is. */
  async function upload(key, files) {
    if (!key || !Array.isArray(files) || !files.length || !on()) return false;
    const uid = _userId();
    const b = _bucket();
    let why = '';
    try {
      const list = await _listed();
      let room = MAX_TOTAL - _total(list);
      const had = list.keys.get(key) || { names: [], size: 0 };
      const names = [];
      let size = had.size;
      for (let n = files.length - 1; n >= 0; n--) {
        if (had.names[n]) { names[n] = had.names[n]; continue; }
        const f = _valid(files[n]);
        if (!f) continue;
        const body = JSON.stringify(f);
        if (body.length > MAX_FILE || body.length > room) { why = body.length > MAX_FILE ? 'large' : 'full'; continue; }
        const { error } = await b.upload(`${uid}/${_name(key, n)}`, new Blob([body], { type: 'application/json' }), { upsert: true, contentType: 'application/json' });
        if (error) { why = 'again'; return false; }
        room -= body.length;
        size += body.length;
        names[n] = _name(key, n);
      }
      if (_list && _list.uid === uid && names.length) _list.keys.set(key, { names, size, at: Date.now() });
      _sent.add(key);
      return names.length > 0;
    } catch { why = 'again'; return false; }
    finally { _note(uid, key, why); }
  }

  /** The files of these keys kept in the account, by key, each kept on this device too. */
  async function fetch(keys) {
    const out = new Map();
    const want = [...new Set((keys || []).filter(Boolean))];
    if (!want.length || !on()) return out;
    const uid = _userId();
    const b = _bucket();
    try {
      let list = await _listed();
      // Asked for one the list doesn't have: it may have just gone up elsewhere.
      if (want.some(k => !list.keys.has(k)) && Date.now() - list.at > 5000) list = await _listed(true);
      await Promise.all(want.map(async (key) => {
        const k = list.keys.get(key);
        if (!k) return;
        const files = [];
        for (const name of k.names) {
          if (!name) continue;
          const { data, error } = await b.download(`${uid}/${name}`);
          if (error || !data) return;
          let f;
          try { f = _valid(JSON.parse(await data.text())); } catch { f = null; }
          if (f) files.push(f);
        }
        if (!files.length || _userId() !== uid) return;
        // Only a part so far (upload): shown, and asked for again next time.
        if (typeof FileStore !== 'undefined' && k.names[0]) await FileStore.put(key, files, { synced: true });
        out.set(key, files);
      }));
    } catch { /* offline, or the bucket not there yet: next time */ }
    return out;
  }

  /** After a sync round: send up what the account lacks, and let go of what nothing uses. */
  function tidy(force) {
    if (_tidying) return _tidying;
    if (!on() || (!force && Date.now() - _tidied < TIDY_EVERY)) return Promise.resolve(false);
    const uid = _userId();
    _tidying = (async () => {
      try {
        const list = await _listed(true);
        const keep = new Set(typeof ChatStore !== 'undefined' ? ChatStore.fileMessageIds() : []);
        // By the server's clock, as the dates are: one a day ahead would let
        // go of a file another device has just sent.
        const old = (SB.now ? SB.now() : Date.now()) - UNUSED_FOR;
        const gone = [];
        for (const [key, k] of list.keys) if (!keep.has(key) && k.at && k.at < old) gone.push(...k.names.filter(Boolean).map(n => `${uid}/${n}`));
        for (let i = 0; i < gone.length; i += 100) {
          const { error } = await _bucket().remove(gone.slice(i, i + 100));
          if (error) break;
        }
        for (const p of gone) list.keys.delete(_parse(p.slice(uid.length + 1)).key);
        const missing = [...keep].filter(k => !(list.keys.has(k) && list.keys.get(k).names[0]) && !_sent.has(k));
        if (missing.length && typeof FileStore !== 'undefined') {
          const here = await FileStore.getMany(missing, { local: true });
          for (const [key, files] of here) { if (_userId() !== uid) break; await upload(key, files); }
        }
        _tidied = Date.now();
        return true;
      } catch { return false; }
      finally { _tidying = null; }
    })();
    return _tidying;
  }

  /** Takes every file of the account out of it, for a user who wants no copy
      there. False when some are left. */
  async function clear() {
    const uid = _userId();
    const b = _bucket();
    if (!uid || !b) return false;
    forget();
    try {
      for (let last = ''; ;) {
        const { data, error } = await b.list(uid, { limit: LIST_PAGE, offset: 0, sortBy: { column: 'name', order: 'asc' } });
        if (error) return false;
        if (!data || !data.length) return true;
        // Still the same first file: it was not taken out, though no error said so.
        if (data[0].name === last) return false;
        last = data[0].name;
        for (let i = 0; i < data.length; i += 100) {
          const { error: no } = await b.remove(data.slice(i, i + 100).map(o => `${uid}/${o.name}`));
          if (no) return false;
        }
      }
    } catch { return false; }
  }

  /** The account's files were taken out: the next tidy() sends them all again. */
  function forget() { _list = null; _tidied = 0; _sent.clear(); _left.why.clear(); }

  function _reset() { forget(); _tidying = null; }

  return { on, kept, upload, fetch, tidy, behind, clear, forget, BUCKET, MAX_FILE, MAX_TOTAL, UNUSED_FOR, _reset };
})();

if (typeof window !== 'undefined') window.FileSync = FileSync;
