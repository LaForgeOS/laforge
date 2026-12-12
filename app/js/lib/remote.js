/* ═══════════════════════════════════════════════════════════════════
   La Forge — Remote
   A phone or iPad works Code on the user's computer: it sends messages,
   follows the work and answers Code's questions, while everything runs
   on the computer.

   Pairing: the desktop app makes a random 256-bit key and shows it in a
   QR code (a com.laforgeos.app://pair#… link, so the iPhone's Camera opens
   the app with it). Both sides keep the key; nothing else learns it.

   Messages: each side seals its message with AES-GCM under that key and
   sends it on a Supabase Realtime broadcast channel named after a hash of
   the key. The server passes along ciphertext it can't read or forge. A
   message carries which side sent it, when, and a one-time id, so an old,
   repeated or echoed one is dropped. The desktop also checks that the phone is
   signed in to the same La Forge account.
═══════════════════════════════════════════════════════════════════ */

const Remote = (() => {
  const PAIRS_KEY = 'nice-remote-pairs';
  const PAIR_LINK = 'com.laforgeos.app://pair#';
  const PAIR_MS = 10 * 60 * 1000;      // how long a pairing code works
  const SKEW_MS = 2 * 60 * 1000;       // how old (or early) a message may be
  const SEEN_MAX = 500;                // one-time ids remembered per pair
  const MAX_CHARS = 120000;            // a sealed message stays well under the channel's limit
  const EVENT = 'm';

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  /* ── Bytes ── */

  function b64u(bytes) {
    let s = '';
    const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(s) {
    const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  const randomId = (n = 16) => b64u(crypto.getRandomValues(new Uint8Array(n)));
  async function sha256hex(text) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
    return [...h].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /* ── Pairs ──
     Each side keeps the pair under the other side's role: the computer
     keeps a 'remote' (the phone), the phone keeps a 'host' (the computer). */

  function pairs() {
    try {
      const list = JSON.parse(localStorage.getItem(PAIRS_KEY) || '[]');
      return Array.isArray(list) ? list.filter(p => p && p.id && p.key && (p.role === 'host' || p.role === 'remote')) : [];
    } catch { return []; }
  }
  function _savePairs(list) {
    try { localStorage.setItem(PAIRS_KEY, JSON.stringify(list)); } catch { /* storage off */ }
  }
  function savePair(pair) {
    const list = pairs().filter(p => p.id !== pair.id);
    list.push(pair);
    _savePairs(list);
    return pair;
  }
  function updatePair(id, patch) {
    const list = pairs();
    const p = list.find(x => x.id === id);
    if (!p) return null;
    Object.assign(p, patch);
    _savePairs(list);
    return p;
  }
  function removePair(id) {
    _savePairs(pairs().filter(p => p.id !== id));
    _links.forEach((l, key) => { if (key.startsWith(id + ':')) l.close(); });
  }

  /* ── Pairing ── */

  /**
   * On the computer: a new pairing, waiting for a phone to scan it. Its
   * link is what the QR code holds. It's kept as `pending` until a phone
   * says hello with it, and dropped if none does in time.
   */
  function newPairing({ name, userId }) {
    const pair = {
      id: randomId(9), key: randomId(32), role: 'remote', name: '', pending: true,
      expires: Date.now() + PAIR_MS, created: Date.now(),
    };
    savePair(pair);
    const payload = { v: 1, id: pair.id, k: pair.key, n: String(name || 'Computer').slice(0, 60), u: userId || '', e: pair.expires };
    return { pair, link: PAIR_LINK + b64u(enc.encode(JSON.stringify(payload))) };
  }

  /** The pairing a scanned link holds, or null when it isn't one. */
  function readPairLink(url) {
    const s = String(url || '');
    if (!s.startsWith(PAIR_LINK)) return null;
    try {
      const p = JSON.parse(dec.decode(unb64u(s.slice(PAIR_LINK.length))));
      if (!p || p.v !== 1 || typeof p.id !== 'string' || typeof p.k !== 'string' || unb64u(p.k).length !== 32) return null;
      return { id: p.id, key: p.k, name: String(p.n || 'Computer'), userId: String(p.u || ''), expires: Number(p.e) || 0 };
    } catch { return null; }
  }

  /** Drops pairings no phone took up in time. */
  function sweep() {
    const now = Date.now();
    const list = pairs();
    const kept = list.filter(p => !(p.pending && p.expires < now));
    if (kept.length !== list.length) _savePairs(kept);
  }

  /* ── Sealing ── */

  const _keys = new Map();
  async function _cryptoKey(pair) {
    let k = _keys.get(pair.key);
    if (!k) {
      k = await crypto.subtle.importKey('raw', unb64u(pair.key), 'AES-GCM', false, ['encrypt', 'decrypt']);
      _keys.set(pair.key, k);
    }
    return k;
  }

  async function seal(pair, body, now = Date.now()) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = enc.encode(JSON.stringify({ f: pair.role, t: now, n: randomId(9), b: body }));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(pair.id) }, await _cryptoKey(pair), plain));
    const out = new Uint8Array(iv.length + ct.length);
    out.set(iv);
    out.set(ct, iv.length);
    return b64u(out);
  }

  const _seen = new Map();   // pair id → Set of one-time ids
  /** The body of a sealed message, or null: not for this pair, too old, repeated, or from this side. */
  async function open(pair, sealed, now = Date.now()) {
    let msg;
    try {
      const all = unb64u(sealed);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12), additionalData: enc.encode(pair.id) }, await _cryptoKey(pair), all.slice(12));
      msg = JSON.parse(dec.decode(plain));
    } catch { return null; }
    if (!msg || typeof msg.n !== 'string' || typeof msg.t !== 'number' || msg.f === pair.role) return null;
    if (Math.abs(now - msg.t) > SKEW_MS) return null;
    let seen = _seen.get(pair.id);
    if (!seen) { seen = new Set(); _seen.set(pair.id, seen); }
    if (seen.has(msg.n)) return null;
    seen.add(msg.n);
    if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value);
    return msg.b && typeof msg.b === 'object' ? msg.b : null;
  }

  /* ── The channel ── */

  const topic = async (pair) => 'laforge-remote-' + (await sha256hex('laforge-remote:' + pair.key)).slice(0, 32);

  const _links = new Map();   // 'pair id:role' → link
  const _linkKey = (pair) => pair.id + ':' + pair.role;

  /**
   * Joins the pair's channel. onBody(body) for each message from the other
   * side; onStatus('live' | 'down') as the connection comes and goes.
   * Returns { send(body), close() }; send resolves false when it couldn't.
   */
  async function connect(pair, onBody, onStatus) {
    const old = _links.get(_linkKey(pair));
    if (old) old.close();
    const client = typeof SB !== 'undefined' ? SB.client : null;
    if (!client) throw new Error('La Forge can\'t reach its servers right now.');
    const ch = client.channel(await topic(pair), { config: { broadcast: { self: false, ack: true } } });
    let live = false;
    ch.on('broadcast', { event: EVENT }, async ({ payload }) => {
      if (!payload || typeof payload.c !== 'string') return;
      const body = await open(pair, payload.c);
      if (body) onBody(body);
    });
    ch.subscribe((status) => {
      const now = status === 'SUBSCRIBED';
      if (now !== live) { live = now; if (onStatus) onStatus(now ? 'live' : 'down'); }
    });
    const link = {
      async send(body) {
        const c = await seal(pair, body);
        if (c.length > MAX_CHARS) return false;
        try { return (await ch.send({ type: 'broadcast', event: EVENT, payload: { c } })) === 'ok'; }
        catch { return false; }
      },
      close() {
        try { client.removeChannel(ch); } catch { /* already gone */ }
        if (_links.get(_linkKey(pair)) === link) _links.delete(_linkKey(pair));
      },
      get live() { return live; },
    };
    _links.set(_linkKey(pair), link);
    return link;
  }

  return {
    pairs, savePair, updatePair, removePair, newPairing, readPairLink, sweep,
    seal, open, connect, topic, PAIR_MS, MAX_CHARS,
  };
})();

/* ═══════════════════════════════════════════════════════════════════
   RemoteHost — the computer's side, in the desktop app. It listens on
   every paired phone's channel and lets it work Code (CodeView.remote).
═══════════════════════════════════════════════════════════════════ */

const RemoteHost = (() => {
  const _links = new Map();   // pair id → link
  let _offWatch = null;
  const CHANGED = 'nice:remote-pairs';

  const _user = () => (typeof State !== 'undefined' && State.get('user')) || null;
  const _code = () => (typeof CodeView !== 'undefined' && CodeView.remote) ? CodeView.remote : null;
  const _desktop = () => !!(window.NiceDesktop && window.NiceDesktop.isDesktop);

  /* A snapshot as big as fits: the oldest messages go first. */
  function _fit(snap) {
    const s = { ...snap, thread: snap.thread.slice() };
    while (s.thread.length > 1 && JSON.stringify(s).length > Remote.MAX_CHARS * 0.6) s.thread.shift();
    return s;
  }

  async function _sendAll(body) {
    for (const link of _links.values()) link.send(body);
  }

  function _changed() { document.dispatchEvent(new CustomEvent(CHANGED)); }

  async function _onBody(pair, body) {
    const user = _user();
    // Only a phone signed in to this same account works this computer.
    if (!user || body.user !== user.id) {
      const link = _links.get(pair.id);
      if (link) link.send({ t: 'refused', why: user ? 'This phone is signed in to another La Forge account.' : 'Sign in to La Forge on your computer first.' });
      return;
    }
    const link = _links.get(pair.id);
    if (!link) return;
    // The phone unpaired itself: this side forgets it too.
    if (body.t === 'bye') { forget(pair.id); return; }
    if (body.t === 'hello') {
      const first = !!pair.pending;
      const p = Remote.updatePair(pair.id, { pending: false, expires: 0, name: String(body.device || 'Phone').slice(0, 60), last: Date.now() });
      if (p) Object.assign(pair, p);
      if (first && typeof Notify !== 'undefined') Notify.send({ title: 'Remote paired', message: `${pair.name} can now work Code on this computer.`, type: 'success' });
      _changed();
    } else if (!pair.pending) {
      Remote.updatePair(pair.id, { last: Date.now() });
    } else {
      return;   // a pairing not yet taken up only answers hello
    }
    const code = _code();
    if (body.t === 'send') {
      const why = code ? await code.send(body.text) : 'Code isn\'t loaded.';
      if (!why && typeof Notify !== 'undefined') Notify.send({ title: 'Remote', message: `${pair.name} sent Code a message.`, type: 'info' });
      link.send({ t: 'sent', id: body.id || '', why });
    } else if (body.t === 'answer') {
      if (code) code.answer(!!body.ok, !!body.always);
    } else if (body.t === 'stop') {
      if (code) code.stop();
    }
    // hello, get and everything else: the phone sees where things stand.
    if (code) link.send({ t: 'snap', s: _fit(code.snapshot()) });
    else link.send({ t: 'snap', s: { folder: '', busy: false, thread: [], ask: null } });
  }

  async function _join(pair) {
    if (_links.has(pair.id)) return;
    const link = await Remote.connect(pair, (body) => _onBody(pair, body));
    _links.set(pair.id, link);
  }

  /** Listens for every paired phone. Safe to call again after a change. */
  async function start() {
    if (!_desktop() || typeof SB === 'undefined' || !SB.client) return;
    Remote.sweep();
    const mine = Remote.pairs().filter(p => p.role === 'remote');
    for (const [id, link] of _links) if (!mine.some(p => p.id === id)) { link.close(); _links.delete(id); }
    for (const p of mine) { try { await _join(p); } catch { /* tried again on the next start */ } }
    const code = _code();
    if (code && !_offWatch && _links.size) _offWatch = code.watch((snap) => _sendAll({ t: 'snap', s: _fit(snap) }));
  }

  /** A new pairing for the QR code; it listens for the phone at once. */
  async function pair() {
    const user = _user();
    if (!user) throw new Error('Sign in to La Forge first.');
    const platform = window.NiceDesktop && window.NiceDesktop.platform;
    const name = platform === 'darwin' ? 'your Mac' : platform === 'win32' ? 'your PC' : 'your computer';
    const made = Remote.newPairing({ name, userId: user.id });
    await start();
    _changed();
    return made;
  }

  function forget(id) {
    const link = _links.get(id);
    if (link) { link.send({ t: 'unpaired' }); link.close(); _links.delete(id); }
    Remote.removePair(id);
    _changed();
  }

  return { start, pair, forget, CHANGED, _links };
})();
