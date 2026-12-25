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
      id: randomId(9), key: randomId(32), role: 'remote', name: '', pending: true, user: userId || '',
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
  let _offUser = null;
  const CHANGED = 'nice:remote-pairs';

  const _user = () => (typeof State !== 'undefined' && State.get('user')) || null;
  const _code = () => (typeof CodeView !== 'undefined' && CodeView.remote) ? CodeView.remote : null;
  const _desktop = () => !!(window.NiceDesktop && window.NiceDesktop.isDesktop);

  /* A snapshot as big as can be sent. What is measured is what goes out,
     the bytes of its text: a thread in Russian or Japanese is two or three
     bytes a character, and one counted in characters would be refused by
     the channel, leaving the phone to say the computer isn't answering.
     The oldest messages go first. A question Code is asking is kept ahead
     of the thread: when one message is left and it is still too much, that
     message and the live output are shortened, and the question last. */
  const SNAP_BYTES = 85000;   // sealed, this stays under Remote.MAX_CHARS
  const MARK = '\n…';
  const _enc = new TextEncoder();
  const _bytes = (v) => _enc.encode(JSON.stringify(v)).length;

  // Shortens obj[key] until the snapshot fits or nothing is left of it.
  // Returns how many characters were taken off.
  function _trim(s, obj, key) {
    let gone = 0;
    for (let over = _bytes(s) - SNAP_BYTES; over > 0 && obj[key]; over = _bytes(s) - SNAP_BYTES) {
      let text = String(obj[key]);
      if (text.endsWith(MARK)) text = text.slice(0, -MARK.length);
      const mine = _bytes(text);
      // By its share of the bytes, and always by something.
      const keep = Math.min(text.length - 1, Math.floor(text.length * Math.max(0, mine - over - 16) / mine * 0.97));
      gone += text.length - Math.max(0, keep);
      obj[key] = keep > 0 ? text.slice(0, keep) + MARK : '';
    }
    return gone;
  }

  function _fit(snap) {
    const s = { ...snap, thread: (snap.thread || []).slice(), ask: snap.ask ? { ...snap.ask } : null };
    while (s.thread.length > 1 && _bytes(s) > SNAP_BYTES) s.thread.shift();
    if (_bytes(s) <= SNAP_BYTES) return s;
    if (s.thread.length) {
      const m = s.thread[0] = { ...s.thread[0] };
      _trim(s, m, 'detail');
      _trim(s, m, 'text');
      if (_bytes(s) > SNAP_BYTES) s.thread = [];
    }
    _trim(s, s, 'out');
    if (s.ask) {
      const gone = _trim(s, s.ask, 'detail');
      // The phone must know it is not shown all of what it is asked to allow.
      if (gone) { s.ask.cut = true; s.ask.left = (Number(s.ask.left) || 0) + gone; }
    }
    return s;
  }

  const NOTHING = { folder: '', busy: false, thread: [], ask: null };
  const _snapNow = () => { const code = _code(); return { t: 'snap', s: code ? _fit(code.snapshot()) : NOTHING }; };
  const _kept = (id) => Remote.pairs().find(p => p.id === id && p.role === 'remote') || null;

  // The account each phone last spoke for. A phone follows the work only
  // while that is the account signed in here: not one that was signed out
  // since, not the phone of whoever was signed in before, not a code still
  // waiting to be scanned, and none that has said nothing since La Forge
  // was opened (_greet has it say hello).
  const _spoke = new Map();   // pair id → account id
  function _follows(id) {
    const p = _kept(id);
    const user = _user();
    return !!p && !p.pending && !!user && _spoke.get(id) === user.id;
  }

  async function _sendAll(body) {
    for (const [id, link] of _links) if (_follows(id)) link.send(body);
  }

  // Why a phone that speaks for `account` ('' for none) can't work here.
  const _refusal = (account) => (!_user() ? 'Sign in to La Forge on your computer first.'
    : account ? 'This device and your computer are signed in to different La Forge accounts.'
      : 'Sign in to La Forge on this device first, with the same account as your computer.');

  // Someone else signed in here, or nobody: the phones that followed the
  // work are told so, and are sent nothing more. Whoever signed in has
  // phones of their own.
  let _as = null;   // the id of the account signed in here
  const _account = () => (_user() || {}).id || null;
  function _onUser() {
    for (const [id, account] of _spoke) {
      if (_follows(id)) continue;
      const link = _links.get(id);
      if (link) link.send({ t: 'refused', why: _refusal(account) });
      _spoke.delete(id);
    }
    if (_account() === _as) return;
    _as = _account();
    for (const id of _links.keys()) _greet(id);
  }

  function _changed() { document.dispatchEvent(new CustomEvent(CHANGED)); }

  // Stops listening for a pair and forgets it, without a word to the other side.
  function _drop(id) {
    const link = _links.get(id);
    if (link) { link.close(); _links.delete(id); }
    _spoke.delete(id);
    Remote.removePair(id);
    _changed();
  }

  async function _onBody(pair, body) {
    // The pair as it is kept now, not as it was when this side joined: a
    // code that ran out or was cancelled, or a pair that was removed,
    // answers nothing at all, whoever is asking.
    const kept = _kept(pair.id);
    if (!kept || (kept.pending && kept.expires < Date.now())) { _drop(pair.id); return; }
    Object.assign(pair, kept);
    const user = _user();
    // Only a phone signed in to this same account works this computer.
    if (!user || body.user !== user.id) {
      _spoke.delete(pair.id);
      const link = _links.get(pair.id);
      if (link) link.send({ t: 'refused', why: _refusal(body.user) });
      return;
    }
    const link = _links.get(pair.id);
    if (!link) return;
    _spoke.set(pair.id, user.id);
    // The phone unpaired itself: this side forgets it too.
    if (body.t === 'bye') { forget(pair.id); return; }
    if (body.t === 'hello') {
      const first = !!pair.pending;
      const p = Remote.updatePair(pair.id, { pending: false, expires: 0, user: user.id, name: String(body.device || 'Phone').slice(0, 60), last: Date.now() });
      if (p) Object.assign(pair, p);
      if (first && typeof Notify !== 'undefined') Notify.send({ title: 'Remote paired', message: `${pair.name} can now work Code on this computer.`, type: 'success' });
      _changed();
    } else if (!pair.pending) {
      Remote.updatePair(pair.id, { last: Date.now() });
    } else {
      return;   // a pairing not yet taken up only answers hello
    }
    // The user at work on their phone is using La Forge: the idle sign-out
    // here counts from it. Asking where things stand ('get') is not use.
    if (['send', 'answer', 'plan', 'stop'].includes(body.t) && typeof IdleTimeout !== 'undefined' && IdleTimeout.use) IdleTimeout.use();
    const code = _code();
    if (body.t === 'send') {
      const why = code ? await code.send(body.text) : 'Code isn\'t loaded.';
      if (!why && typeof Notify !== 'undefined') Notify.send({ title: 'Remote', message: `${pair.name} sent Code a message.`, type: 'info' });
      link.send({ t: 'sent', id: body.id || '', why });
    } else if (body.t === 'answer') {
      // The phone names the question it was shown, and Code takes the
      // answer for that one only. An answer that names none is dropped.
      const named = (typeof body.ask === 'string' && body.ask !== '') || typeof body.ask === 'number';
      if (code && named) code.answer(!!body.ok, !!body.always, body.ask);
    } else if (body.t === 'plan') {
      // The same for a plan: it is named, and so is what to do with it.
      const why = code && body.plan ? await code.plan(body.to, body.plan) : '';
      if (why) link.send({ t: 'sent', why });
    } else if (body.t === 'stop') {
      if (code) code.stop();
    }
    // hello, get and everything else: the phone sees where things stand,
    // unless it was signed out here while Code was taking its message.
    if (_follows(pair.id)) link.send(_snapNow());
  }

  // A phone that followed the work hears where Code stands as soon as a
  // channel that dropped is back. One that has not spoken since La Forge
  // was opened here still shows what was so before, and is told only that
  // it can ask.
  function _greet(id) {
    const link = _links.get(id);
    const p = _kept(id);
    if (!link || !link.live || !p || p.pending || !_account()) return;
    if (_follows(id)) link.send(_snapNow());
    else if (!p.user || p.user === _account()) link.send({ t: 'here' });
  }

  async function _join(pair) {
    if (_links.has(pair.id)) return;
    const link = await Remote.connect(pair, (body) => _onBody(pair, body), (s) => { if (s === 'live') _greet(pair.id); });
    _links.set(pair.id, link);
    // The channel may have come up before the link was kept.
    if (link.live) _greet(pair.id);
  }

  /** Drops codes no phone took up in time, and stops listening for them. */
  function sweep() {
    Remote.sweep();
    for (const [id, link] of _links) if (!_kept(id)) { link.close(); _links.delete(id); }
  }

  /** Listens for every paired phone. Safe to call again after a change. */
  async function start() {
    if (!_desktop() || typeof SB === 'undefined' || !SB.client) return;
    sweep();
    _as = _account();
    if (!_offUser && typeof State !== 'undefined' && State.on) { State.on('user', _onUser); _offUser = () => State.off('user', _onUser); }
    const mine = Remote.pairs().filter(p => p.role === 'remote');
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
    // The code stops working when its time is up, whether or not the
    // Remote page is still open to sweep it.
    setTimeout(() => { sweep(); _changed(); }, Remote.PAIR_MS + 1000);
    _changed();
    return made;
  }

  /** Calls off a pairing code: nothing more is heard from it or sent to it. */
  function cancel(id) { _drop(id); }

  function forget(id) {
    const link = _links.get(id);
    if (link) { link.send({ t: 'unpaired' }); link.close(); _links.delete(id); }
    _spoke.delete(id);
    Remote.removePair(id);
    _changed();
  }

  return { start, pair, cancel, forget, sweep, CHANGED, _links };
})();
