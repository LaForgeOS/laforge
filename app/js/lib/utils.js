/* ═══════════════════════════════════════════════════════════════════
   NICE — Utils
   Shared utility functions: HTML escaping, time formatting.
═══════════════════════════════════════════════════════════════════ */

const Utils = (() => {
  // One UUID per hosted model step. Browsers without randomUUID (including
  // non-secure local previews) can still generate a v4 ID from random bytes.
  function billingStepId() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
  }

  function esc(s) {
    if (s == null) return '';
    const d = document.createElement('div');
    d.textContent = String(s);
    return d.innerHTML;
  }

  // esc() escapes <, >, & but NOT quotes, so it is unsafe inside a quoted HTML
  // attribute — a " in user/model text breaks out and can inject an event
  // handler. escAttr() also escapes " and '. Use it for every interpolation
  // that lands inside a "..." or '...' attribute value.
  function escAttr(s) {
    return esc(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // safeUrl() gates the SCHEME of a URL bound for an href/src. Under the app's
  // 'unsafe-inline' CSP a javascript: (or data:text/html) URL executes on click,
  // so esc()/escAttr() alone are not enough — they stop attribute breakout but
  // leave the scheme intact. Returns the url for http(s)/mailto/tel and relative
  // URLs; returns data:image/* only when allowData is set (safe for <img src>,
  // never a navigation target); returns '' for everything else. Pair with
  // escAttr() (or a quote-escape) when the result lands in a quoted attribute —
  // safeUrl gates the scheme, escAttr prevents breakout.
  function safeUrl(url, allowData) {
    if (url == null) return '';
    const raw = String(url).trim();
    if (!raw) return '';
    // Strip C0/C1 controls + spaces before scheme detection: browsers parse
    // "java\tscript:" and "java\nscript:" as the javascript: scheme.
    const probe = raw.replace(/[\s\x00-\x1F\x7F]/g, '');
    const m = probe.match(/^([a-z][a-z0-9+.-]*):/i);
    if (!m) return raw;                       // relative path / query / fragment
    const scheme = m[1].toLowerCase();
    if (scheme === 'http' || scheme === 'https' || scheme === 'mailto' || scheme === 'tel') return raw;
    if (allowData && /^data:image\//i.test(probe)) return raw;
    return '';
  }

  function timeAgo(ts) {
    if (!ts) return '';
    const diff = Date.now() - new Date(ts).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return mins + 'm ago';
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return hrs + 'h ago';
    return Math.floor(hrs / 24) + 'd ago';
  }

  /** Render an SVG icon from the sprite. Usage: Utils.icon('lock') or Utils.icon('lock', 'icon-lg') */
  function icon(name, cls) {
    return `<svg class="icon ${cls || 'icon-sm'}" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-${name}"/></svg>`;
  }

  /** Sentence-case a status / id-like string. "active" → "Active", "google-drive" → "Google Drive".
      Use this instead of `text-transform: capitalize`, so that hyphens and
      underscores in source ids become real word breaks in the display label. */
  function titleCase(s) {
    if (s == null) return '';
    return String(s).split(/[\s_-]+/).filter(Boolean)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }

  /** One or two capital letters for a name mark. "Sunrise Bakery" → "SB",
      "Orders & Payments" → "OP" (words without a leading letter or digit are
      skipped), "The Matrix" → "M" (a leading "The" is skipped), "" → "?". */
  function initials(name) {
    const words = String(name || '').replace(/^the\s+/i, '').trim().split(/\s+/)
      .filter(w => /^[\p{L}\p{N}]/u.test(w));
    if (!words.length) return '?';
    return (words[0][0] + (words[1] ? words[1][0] : '')).toUpperCase();
  }

  /** Format a date for display — consistent across all views */
  function formatDate(ts) {
    if (!ts) return '';
    return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function formatDateTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) + ' ' +
      d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  /**
   * Sanitize a user-provided callsign before it's interpolated into the
   * system prompt. The callsign is user-controlled (stored in localStorage,
   * set via `/callsign`) and rendered verbatim inside the persona template,
   * which makes it a prompt-injection surface — e.g. a newline + "SYSTEM:"
   * payload would otherwise land mid-prompt. Return the cleaned value or
   * `null` to tell the caller to fall back to the persona's `defaultCallsign`.
   *
   * Allow: Unicode letters + digits, space, period, apostrophe, hyphen.
   * Max 32 chars. Trim surrounding whitespace. Reject everything else.
   */
  function sanitizeCallsign(raw) {
    if (raw == null) return null;
    const s = String(raw).trim();
    if (!s || s.length > 32) return null;
    return /^[\p{L}\p{N} .'\-]+$/u.test(s) ? s : null;
  }

  /**
   * Synchronous proxy for "is the user signed in?". The app keeps its
   * session in localStorage under 'nice-auth' (the storageKey set in
   * lib/supabase.js). Its presence (with a non-empty value) is a cheap,
   * sync check that beats `await SB.auth.getSession()` for render-path gates.
   *
   * Used by any surface that reads per-user state from localStorage (chat
   * history) so that an anonymous visit on a shared browser doesn't render
   * the previous account's data.
   */
  function hasAuthSession() {
    try {
      // The app keeps its session under 'nice-auth' (lib/supabase.js), in
      // sessionStorage when localStorage has no room for it; supabase-js's
      // own default name is checked too.
      for (const store of [localStorage, sessionStorage]) {
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (k && (k === 'nice-auth' || /^sb-.+-auth-token$/.test(k))) {
            const v = store.getItem(k);
            if (v && v !== 'null' && v !== '""') return true;
          }
        }
      }
    } catch { /* storage blocked — treat as signed out */ }
    return false;
  }

  /** Central localStorage key registry — prevents typos and enables grep */
  const KEYS = {
    theme: 'ns-theme',
    themeAuto: 'ns-theme-auto', // Match system (Theme, nice.js)
    font: 'ns-font',
    enabledModels: 'nice-enabled-models',
    auditLog: 'nice-audit-log',
    codePanel: 'nice-code-panel',
    codeModel: 'nice-code-model',
    chatModel: 'nice-chat-model',
    chatEffort: 'nice-chat-effort',
    compute: 'nice-compute',
    sideFolded: 'nice-side-folded',
    modelKind: 'nice-model-kind',
    ownModels: 'nice-own-models',
    payWith: 'nice-pay-with',
    stripeMode: 'nice-stripe-mode',
    settings: 'nice-settings',
    guiSettings: 'nice-gui-settings',
    myThemes: 'nice-my-themes', // the themes made in the Theme Editor (CustomThemes)
    themeDrafts: 'nice-theme-drafts', // what is changed in the Theme Editor and not saved yet
    themeBy: 'nice-theme-by', // the name the user's shared themes go under
    reactorModel: 'nice-reactor-model', // the model picked to draw reactors in the Theme Editor
    themeTrial: 'nice-theme-trial', // the theme to go back to while a hard-to-read one is tried
    highContrast: 'nice-high-contrast',
    sidebarCollapsed: 'nice-sidebar-collapsed',
    sidebarWidth: 'nice-sidebar-width',
    chatTab: 'nice-chat-tab', // sessionStorage: this tab's id, for ChatStore's drafts
    tempChats: 'nice-temp-chats', // sessionStorage: the ids of this tab's temporary chats, so one that has ended says so
    room: 'nice-room', // characters held back while the app is open (holdRoom)
    lastActive: 'nice-last-active', // when any tab was last used, for IdleTimeout
    chatSideWidth: 'nice-chat-side-width',
    codePanelWidth: 'nice-code-panel-width',
    nicePanesWidth: 'nice-panes-width',
    codeSessions: 'nice-code-sessions',
    codeDrafts: 'nice-code-drafts',
    ephemeralSession: 'nice-ephemeral-session',
    utmFirst: 'nice-utm-first',
    utmLast: 'nice-utm-last',

    /* ── Per-resource key factories ──
       Some keys carry an id suffix (per nav button, per user). Expose them
       as functions so callers don't reach for raw `'nice-foo-' + id` strings
       and bypass this SSOT. */
    chats:           (userId) => 'nice-chats-' + (userId || 'guest'),
    chatDrafts:      (userId) => 'nice-chat-drafts-' + (userId || 'guest'),
    chatUnsent:      (userId) => 'nice-chat-unsent-' + (userId || 'guest'), // a message typed and not sent, by place (this device's only)
    memory:          (userId) => 'nice-memory-' + (userId || 'guest'),
    chatSync:        (userId) => 'nice-chat-sync-' + (userId || 'guest'),
    avatarUrl:       (userId) => 'nice-avatar-url-' + (userId || 'guest'),
    voicePrice:      (userId) => 'nice-voice-price-' + (userId || 'guest'), // the price a theme's voice may speak at (CoreVoice)
  };

  // Origin for links people share: the site's own, also from the desktop
  // app (whose page lives at nice://app) and the phone app (its page is at
  // an address on the phone), which nobody else can open.
  function publicOrigin() {
    return here() === 'app' ? 'https://laforgeos.com' : window.location.origin;
  }

  // What to call the thing the page runs in: "kept only in this ...".
  function here() {
    const desk = typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.isDesktop;
    return desk || (typeof NativeApp !== 'undefined' && NativeApp.isApp()) ? 'app' : 'browser';
  }

  /* The browser gives a site about five million characters of storage, the
     chats, the settings and the sign-in together. Two things keep it usable
     when it fills up. makeRoom lets go of what LaForge can do without, one
     kind a call: connectors' tool lists and the activity log first, then a
     damaged copy of the chats. True when something went, so the write that
     failed is worth another try. */
  const SPARE = [
    (k) => k.startsWith('nice-mcp-defs-') || k === KEYS.auditLog,
    (k) => k.startsWith('nice-chats-') && k.endsWith('-damaged'),
  ];
  const makeRoom = () => SPARE.some(dropKeys);
  // Removes what localStorage has under the names `is` picks. True when it had any.
  function dropKeys(is) {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(k => k && is(k));
    keys.forEach(k => localStorage.removeItem(k));
    return keys.length > 0;
  }
  // And a little is held back while the app is open (holdRoom), let go as it
  // starts (freeRoom): with none free at all the sign-in can't be read, and
  // the app opened signed out, with every chat gone from sight.
  function holdRoom() {
    // Older installations can already have guest records on first load.
    try { for (const key of guestKeys) if (localStorage.getItem(key) !== null) reserveGuest(key); } catch { /* unavailable */ }
    for (const n of [2000, 500]) {
      try { localStorage.setItem(KEYS.room, ' '.repeat(n)); return; } catch { /* less, then */ }
    }
  }
  function freeRoom() { try { localStorage.removeItem(KEYS.room); } catch { /* storage blocked */ } }
  freeRoom();
  // A guest record can outlive its transfer if a local write or removal
  // fails. Only the account that started the move may resume it. These
  // device-only markers live outside the backup's nice- and ns- prefixes.
  const claims = new Map();
  const claimKey = key => 'laforge-transfer:' + key;
  const guestKeys = [KEYS.chats(null), KEYS.memory(null), KEYS.chatUnsent(null)];
  // Set aside one UUID before sign-in can consume the last bytes. Replacing
  // these blanks with the account id does not grow a full store.
  function reserveGuest(key) {
    if (!guestKeys.includes(key)) return;
    const tag = claimKey(key);
    try {
      if (localStorage.getItem(tag) === null && !guestOwner(key)) localStorage.setItem(tag, ' '.repeat(36));
    } catch { /* claimGuest can still release the general reserve */ }
  }
  function forgetClaim(tag) {
    claims.delete(tag);
    try { sessionStorage.removeItem(tag); } catch { /* storage blocked */ }
  }
  const isGuestClaim = tag => guestKeys.some(key => claimKey(key) === tag);
  function clearGuestClaims() {
    for (const key of guestKeys) {
      try {
        if (localStorage.getItem(key) !== null) continue;
        const tag = claimKey(key);
        localStorage.removeItem(tag);
        forgetClaim(tag);
      } catch { /* the final localStorage length check will report any leftovers */ }
    }
  }
  function guestOwner(key) {
    const tag = claimKey(key);
    try {
      const owner = localStorage.getItem(tag)?.trim();
      if (owner) return owner;
    } catch { /* check the tab copy */ }
    let pending = claims.get(tag);
    try { pending ||= sessionStorage.getItem(tag); } catch { /* memory only */ }
    // Retry a tab-only claim when space becomes available, e.g. on sign-out.
    if (pending) {
      try {
        localStorage.setItem(tag, pending);
        if (localStorage.getItem(tag) === pending) forgetClaim(tag);
      } catch { /* keep the tab copy */ }
    }
    return pending;
  }
  function claimGuest(key, uid) {
    const tag = claimKey(key), owner = guestOwner(key);
    if (owner) return owner === uid;
    try { localStorage.setItem(tag, uid); }
    catch {
      freeRoom();
      try { localStorage.setItem(tag, uid); }
      catch {
        // When all local writes fail, keep the claim through tab reloads.
        claims.set(tag, uid);
        try { sessionStorage.setItem(tag, uid); } catch { /* memory only */ }
      }
    }
    return guestOwner(key) === uid;
  }
  function finishGuest(key, uid) {
    const tag = claimKey(key);
    if (guestOwner(key) !== uid) return false;
    try {
      localStorage.removeItem(key);
      if (localStorage.getItem(key) !== null) return false;
      localStorage.removeItem(tag);
    } catch { return false; }
    forgetClaim(tag);
    return true;
  }

  // Whether n more characters would still fit.
  function hasRoom(n) {
    const probe = KEYS.room + '-probe';
    try { localStorage.setItem(probe, ' '.repeat(n)); return true; } catch { return false; }
    finally { try { localStorage.removeItem(probe); } catch { /* storage blocked */ } }
  }

  /** What was just stored must outlive a crash. The browser writes it to disk
     in its own time, half a minute later when there is a lot; the desktop
     app can have it do so at once (main.js, code:flush). */
  function toDisk() {
    const app = typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.code;
    if (app && app.flush) app.flush().catch(() => {});
  }

  /* What localStorage is too small for goes in IndexedDB: one store in one
     database. run() gives fn the store, and resolves to what fn does once
     that is written down; to null when it can't be (no room, or a private
     window without IndexedDB). drop() deletes the database: true once it is
     gone, false when it couldn't be, or another tab still has it open (it
     goes when that tab closes). */
  function bigStore(name, store, create) {
    let db = null; // a promise of the open database
    const shut = (d) => { try { d.close(); } catch { /* closed already */ } };
    function open() {
      if (db) return db;
      const mine = db = new Promise((resolve) => {
        let r;
        try { r = indexedDB.open(name, 1); } catch { resolve(null); return; }
        r.onupgradeneeded = () => create(r.result);
        r.onsuccess = () => {
          const d = r.result;
          // The browser closed it (site data cleared, an app put away for
          // long), or another tab lets it go: the next call opens it again.
          d.onclose = d.onversionchange = () => { shut(d); if (db === mine) db = null; };
          resolve(d);
        };
        r.onerror = r.onblocked = () => resolve(null);
      });
      // One that did not open is tried again at the next call.
      mine.then((d) => { if (!d && db === mine) db = null; });
      return mine;
    }
    async function run(mode, fn, again) {
      const d = await open();
      if (!d) return null;
      let tx;
      try { tx = d.transaction(store, mode); }
      catch { shut(d); db = null; return again ? null : run(mode, fn, true); } // closed without a word
      try {
        const out = await fn(tx.objectStore(store));
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });
        return out;
      } catch { return null; }
    }
    async function drop() {
      const d = db ? await db : null;
      if (d) shut(d);
      db = null;
      return new Promise((resolve) => {
        let r;
        try { r = indexedDB.deleteDatabase(name); } catch { resolve(false); return; }
        r.onsuccess = () => resolve(true);
        r.onerror = r.onblocked = () => resolve(false);
      });
    }
    return { run, drop, reset: () => { db = null; } };
  }

  // The page's address as a log may keep it: the route alone. A shared
  // chat's address holds the whole chat, and a sign-in's its keys.
  function loggedPath(hash = window.location.hash) {
    const p = (/^#(\/[^?]*)/.exec(hash || '') || [])[1] || '/';
    if (p.startsWith('/control/')) return '/control';
    return p.startsWith('/shared/') ? '/shared' : p;
  }

  /**
   * Gives the user a file to keep: a download, or, in the phone app, which
   * has none, the phone's own way to save one (NativeApp.save). Resolves
   * true once it is on its way, false when they closed that without saving.
   */
  async function saveFile(name, blob) {
    if (typeof NativeApp !== 'undefined' && NativeApp.isApp()) return NativeApp.save(name, blob);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    return true;
  }

  // A data: address (base64) as the file it holds.
  function dataUrlBlob(url) {
    const [head, body] = String(url).split(',');
    const text = atob(body || '');
    const b = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) b[i] = text.charCodeAt(i);
    return new Blob([b], { type: (head.match(/^data:([^;,]+)/) || [])[1] || 'application/octet-stream' });
  }

  /* A phone's browser scrolls the whole page to lift a focused field over
     the keyboard, and iOS Safari can leave it there when the keyboard
     goes: after signing in, the top of the app was cut off and a blank
     strip showed at its foot until a reload. The app's page does not
     scroll (its overflow is hidden), so nothing can scroll it back by
     hand. Put it back whenever it is scrolled, is not a page the reader
     scrolls, and nothing is being typed in. */
  const _NOT_TYPED = /^(?:checkbox|radio|button|submit|reset|range|file|color|image|hidden)$/;
  function _typing() {
    const a = document.activeElement;
    if (!a || a === document.body) return false;
    if (a.tagName === 'INPUT') return !_NOT_TYPED.test(a.type || '');
    return a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable === true;
  }
  function settlePage() {
    if (_typing() || !(window.scrollX || window.scrollY)) return false;
    // The page's own overflow is the root's, or the body's when the root
    // leaves it unset.
    const of = (n) => (n ? getComputedStyle(n).overflowY : '');
    const root = of(document.documentElement);
    const page = root && root !== 'visible' ? root : of(document.body);
    if (page !== 'hidden' && page !== 'clip') return false;
    window.scrollTo(0, 0);
    return true;
  }
  /* Settle after a field loses focus, after the screen changes, and when
     the keyboard closes. A short wait lets focus land on the next field
     first, so moving between two fields does not jolt the page. */
  let _settling = 0;
  function keepPageSettled() {
    const soon = () => { clearTimeout(_settling); _settling = setTimeout(settlePage, 80); };
    document.addEventListener('focusout', soon);
    window.addEventListener('hashchange', soon);
    _seeHeight();
    window.addEventListener('resize', _seeHeight);
    const seen = window.visualViewport;
    if (!seen || !seen.addEventListener) return;
    seen.addEventListener('resize', soon);
    seen.addEventListener('resize', _seeHeight);
    // is-lifted: the page stands pushed up behind the top of the screen, so
    // what is up there is drawn under the clock (app.css: .nc-greeting).
    // In WKWebView, turning the phone with the keyboard open can leave
    // 100dvh at the full screen height. Include any page scroll WebKit
    // already applied to lift the field, so the prompt moves only once.
    const root = document.documentElement;
    const lifted = () => {
      const normal = seen.scale < 1.01;
      root.classList.toggle('is-lifted', normal && (seen.offsetTop > 1 || window.scrollY > 1));
      if (!root.classList.contains('native-ios')) return;
      if (normal) root.style.setProperty('--ios-visible-bottom', (seen.height + Math.max(0, window.scrollY)) + 'px');
      else root.style.removeProperty('--ios-visible-bottom');
      root.classList.toggle('ios-short-chat', normal && seen.height <= 220);
    };
    lifted();
    seen.addEventListener('resize', lifted);
    seen.addEventListener('scroll', lifted);
    window.addEventListener('scroll', lifted);
  }

  /* Whether a touch screen shows its own keyboard: it takes a good part of
     the height the page had at this width before. A width first met while
     something is being typed (the phone was turned) can't say, and counts
     as one. A real keyboard beside a tablet leaves the page its height. */
  const _tall = new Map();   // the page's width → the tallest it was
  const _height = () => { const v = window.visualViewport; return v ? v.height * v.scale : window.innerHeight; };
  function _seeHeight() {
    const w = window.innerWidth, h = _height();
    if (_tall.has(w) ? h > _tall.get(w) : !_typing()) _tall.set(w, h);
  }
  const _keysOnScreen = () => !(_tall.get(window.innerWidth) - _height() < 120);

  /* Whether a key is the input method's, choosing characters (Japanese,
     Chinese): Enter then takes the word, and ends nothing. Safari has ended
     the composing by the time that Enter is heard, so there only the key
     code says so. */
  const composing = (e) => !!e.isComposing || e.keyCode === 229;

  /* Whether this key sends what was typed: Enter, but not with Shift and not
     while an input method is choosing its characters. An on-screen keyboard
     draws the key as a new line and has no Shift+Enter, so there it makes
     one, and the round button sends. */
  function enterSends(e) {
    if (e.key !== 'Enter' || e.shiftKey || composing(e)) return false;
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    return !touch || e.metaKey || e.ctrlKey || !_keysOnScreen();
  }

  /* The second press of a double was meant for what was there for the first,
     so a window that the first opened doesn't get it, and a button that took
     the place of another can ask (secondPress). By the clock and the place
     too: an iPhone counts every press as the first. */
  let _press = {}, _second = null;
  if (typeof document !== 'undefined') document.addEventListener('click', (e) => {
    const win = e.target.closest?.('dialog, [class*="modal-overlay"]') || null, { at, x, y, win: was } = _press;
    _second = e.detail > 1 || (e.detail && e.timeStamp - at < 400 && Math.hypot(e.clientX - x, e.clientY - y) < 25) ? e : null;
    if (!e.detail) return; // from a key, or the app itself
    _press = { at: e.timeStamp, x: e.clientX, y: e.clientY, win, n: e.detail > 1 ? e.detail : _second ? _press.n + 1 : 1 };
    if (!_second || !win || win === was) return;
    _press.win = was;
    e.preventDefault();
    e.stopPropagation();
  }, true);
  // 2 for that press, 3 for one as quick after it, and 0 for a first.
  const secondPress = (e) => (e === _second ? _press.n : 0);

  // Whether the last thing pressed was a key. Safari and Firefox frame what a
  // script focuses after a click as well, unless told not to (focusVisible).
  let _key = false;
  if (typeof document !== 'undefined') for (const on of ['keydown', 'pointerdown']) document.addEventListener(on, () => { _key = on === 'keydown'; }, true);
  const byKey = () => _key;

  /* A dialog keeps the keyboard while it is up. Focus moves into the box,
     Tab and Shift+Tab stay inside it, Escape asks it to close, and when it
     closes focus goes back to whatever had it before. Returns the function
     that lets go: call it when the dialog closes.
       opts.onEscape  called on Escape (leave out for a box Escape must not close)
       opts.first     the element to focus first, or its selector (default: the first stop) */
  /* A failure in words for the page. A dropped connection reads the same
     wherever it happens, and text written for programmers ("TypeError:
     Failed to fetch", "Edge Function returned a non-2xx status code", a
     database's own complaint, a gateway's web page) gives way to the
     caller's sentence. A message already written for people passes through
     as it is. */
  const _NET = /Failed to fetch|Load failed|Network ?Error|Network request failed|Failed to send a request|network connection was lost|\bAbortError\b|ERR_(?:INTERNET|NETWORK|CONNECTION|NAME)/i;
  const _TECH = /\b(?:Type|Syntax|Reference|Range)Error\b|non-2xx status|PGRST\d|schema cache|violates [\w -]*constraint|Unexpected (?:token|end)|is not a function|is not defined|Cannot read prop|\bJWT\b|\bdatabase error\b|statement timeout|^HTTP \d{3}\b|invalid input syntax|row-level security|permission denied for|\bupstream (?:request|connect|server)\b|healthy upstream|name resolution failed|^error code: \d|^\s*<|\bfetch failed\b|error sending request|signal has been aborted|\bInternal (?:server )?error\b|^Empty response$|(?:^|: )Overloaded$|check logs|idle timeout|\(\d{3}\)/i;
  const _said = (err) => String((err && typeof err === 'object' ? err.message : err) || '').trim();
  function isNetworkError(err) {
    return _NET.test(_said(err));
  }
  function plainError(err, fallback = 'Something went wrong. Try again.') {
    const msg = _said(err);
    if (_NET.test(msg)) {
      return navigator.onLine === false
        ? "You're offline. Try again when you're back online."
        : "Couldn't reach LaForge. Check your connection and try again.";
    }
    if (!msg || msg.length > 200 || _TECH.test(msg)) return fallback;
    return msg;
  }

  // The functions' platform ends a call that says nothing for 150 seconds,
  // with an answer. One still quiet after this will never have one.
  const CALL_WAIT = 170000;

  /** fetch that ends as a lost connection (plainError says so) when no answer
      has begun in `ms`: a browser waits for minutes on a line that is dead.
      The error's name keeps the database client from asking again. */
  function fetchWithin(url, init = {}, ms = CALL_WAIT) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ms);
    return fetch(url, { ...init, signal: stop.signal }).catch((err) => {
      throw stop.signal.aborted ? Object.assign(new Error('Failed to fetch'), { name: 'AbortError' }) : err;
    }).finally(() => clearTimeout(timer));
  }

  const _STOPS = 'a[href], button, input, select, textarea, [tabindex]';
  function _shown(node, box) {
    for (let n = node; n && n.nodeType === 1; n = n.parentElement) {
      if (n.hidden || n.inert || getComputedStyle(n).display === 'none') return false;
      if (n === box) break;
    }
    return true;
  }
  function holdFocus(box, opts = {}) {
    const back = document.activeElement;
    const stops = () => [...box.querySelectorAll(_STOPS)].filter(n => !n.disabled && n.tabIndex >= 0 && n.type !== 'hidden' && _shown(n, box));
    const onKey = (e) => {
      // A box opened over this one (a confirm) has the keyboard, not this one.
      const over = e.target && e.target.closest ? e.target.closest('[aria-modal="true"]') : null;
      if (over && !box.contains(over) && !over.contains(box)) return;
      if (e.key === 'Escape') {
        if (!opts.onEscape || composing(e)) return;
        e.preventDefault(); e.stopPropagation();
        opts.onEscape();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = stops();
      if (!list.length) { e.preventDefault(); return; }
      const at = list.indexOf(document.activeElement);
      if (e.shiftKey && at <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
      else if (!e.shiftKey && (at === -1 || at === list.length - 1)) { e.preventDefault(); list[0].focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    const stay = opts.onEscape && opts.leaves ? onLeave(opts.onEscape) : null;
    const start = (opts.first && (typeof opts.first === 'string' ? box.querySelector(opts.first) : opts.first)) || stops()[0];
    if (start) start.focus();
    else { if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1'); box.focus(); }
    let held = true;
    return function release() {
      if (!held) return;
      held = false;
      document.removeEventListener('keydown', onKey, true);
      if (stay) stay();
      if (back && back !== document.body && back.isConnected && back.focus) back.focus({ preventScroll: true });
    };
  }

  /** Calls `left` once another page is shown (Back, a link): a box that was
     up over this one goes with it. Returns what stops the watch. */
  function onLeave(left) {
    const here = location.hash;
    const on = () => { if (location.hash === here) return; off(); left(); };
    const off = () => window.removeEventListener('hashchange', on);
    window.addEventListener('hashchange', on);
    return off;
  }

  /**
   * A window that is part of its page: a .modal-overlay with a .modal-box in
   * it. Shown, it has the keyboard as above. Escape, its Close, a press
   * beside it and leaving the page all shut it, and so does shutWindow.
   * With a mouse or trackpad the focus starts in `first`; on a touch screen
   * on the window itself, so no keyboard comes up before it is asked for.
   * While `busy` says so, nothing pressed shuts it: what it is about is
   * under way and can't be called off. One about `everyPage` stays when
   * another page is shown: the warning before the idle sign-out, which Back
   * put away without the sign-out being put off.
   */
  const _windows = new WeakMap();
  function openWindow(overlay, opts = {}) {
    const box = overlay && overlay.querySelector('.modal-box');
    if (!box) return;
    shutWindow(overlay);
    const shut = () => shutWindow(overlay);
    const ask = () => { if (!opts.busy || !opts.busy()) shut(); };
    const press = (e) => { if (e.target === overlay || e.target.closest('.modal-close')) ask(); };
    const fine = !window.matchMedia || matchMedia('(hover: hover) and (pointer: fine)').matches;
    overlay.classList.add('open');
    overlay.addEventListener('click', press);
    if (!fine) box.setAttribute('tabindex', '-1');
    const stay = opts.everyPage ? null : onLeave(shut);
    const release = holdFocus(box, { onEscape: ask, first: fine ? opts.first : box });
    _windows.set(overlay, () => {
      overlay.classList.remove('open');
      overlay.removeEventListener('click', press);
      if (stay) stay();
      release();
      if (opts.onShut) opts.onShut();
    });
  }
  function shutWindow(overlay) {
    const shut = overlay && _windows.get(overlay);
    if (!shut) return;
    _windows.delete(overlay);
    shut();
  }

  /**
   * Puts a notice or a question over everything. An open <dialog> covers the
   * page whatever is on it, and only what is inside it can be pressed: so it
   * goes in the one on top, and out of it again when that closes.
   */
  function toFront(node) {
    const box = [...document.querySelectorAll('dialog[open]')].at(-1);
    const to = box || document.body;
    if (node.parentNode === to) return;
    to.appendChild(node);
    if (box) box.addEventListener('close', () => { if (node.parentNode === box) toFront(node); }, { once: true });
  }

  /* The themes' web fonts (index.html's #web-fonts) load as a print
     stylesheet, so the first paint doesn't wait for Google Fonts. Once the
     sheet is in, it applies to every screen. A sheet that never arrives
     (offline) stays print-only, and the system font stands in. */
  function useWebFonts(doc = document) {
    const link = doc.getElementById('web-fonts');
    if (!link || link.media === 'all') return;
    const apply = () => { link.media = 'all'; for (const box of doc.querySelectorAll('textarea')) if (_grown.has(box)) _askFont(box); };
    if (link.sheet) apply();
    else link.addEventListener('load', apply, { once: true });
  }

  /* How much of the screen is free above a point: up to the bar along the
     top of a phone's layout, or the banners when they reach lower. */
  function roomAbove(y) {
    const foot = (sel) => { const el = document.querySelector(sel); const r = el && el.getBoundingClientRect(); return r && r.height ? r.bottom : 0; };
    return y - Math.max(foot('.app-mobile-bar'), foot('#app-banners'));
  }

  /* Makes a text box as tall as its words, up to `max`: after every change
     of them, and by itself when the box gets wider or narrower or its font
     arrives. A phone was turned, a pane opened, or a phone's message box
     closed to one line: that one kept the height it had when open, too low
     for its line, and Android drew a scroll bar in it. */
  const _grown = new WeakMap(); // a text box → { max, wide: its width when measured }
  function growBox(box, max) {
    box.style.height = 'auto';
    box.style.height = Math.min(box.scrollHeight, max) + 'px';
    const known = _grown.has(box);
    _grown.set(box, { max, wide: box.offsetWidth });
    if (known) return;
    _askFont(box);
    if (typeof ResizeObserver !== 'function') return;
    new ResizeObserver(() => requestAnimationFrame(() => {
      if (box.offsetWidth && box.offsetWidth !== _grown.get(box).wide) growBox(box, max);
    })).observe(box);
  }
  // Safari never says that a font has arrived, but it answers when asked for one.
  const _askFont = (box) => document.fonts?.load?.(getComputedStyle(box).font, 'a' + box.value.slice(0, 500))
    .then(() => { if (box.isConnected) growBox(box, _grown.get(box).max); }, () => { /* the font on this device stays */ });
  if (typeof document !== 'undefined') document.fonts?.addEventListener?.('loadingdone', () => {
    for (const box of document.querySelectorAll('textarea')) if (_grown.has(box)) growBox(box, _grown.get(box).max);
  });

  /* Says under a box that holds more than it shows how much there is to
     scroll to: what is asked about must not seem to end where its box does. */
  function sayMore(box) {
    if (!box || box.scrollHeight <= box.clientHeight + 4) return;
    const lines = box.textContent.replace(/\n$/, '').split('\n').length;
    const note = document.createElement('p');
    note.className = 'code-ask-note code-ask-more';
    note.textContent = lines > 1 ? `Scroll to read all ${lines.toLocaleString('en-US')} lines.` : 'Scroll to read all of it.';
    box.insertAdjacentElement('afterend', note);
  }

  return { billingStepId, esc, escAttr, safeUrl, sayMore, growBox, publicOrigin, here, loggedPath, dropKeys, makeRoom, holdRoom, freeRoom, reserveGuest, guestOwner, claimGuest, finishGuest, isGuestClaim, clearGuestClaims, hasRoom, toDisk, bigStore, saveFile, dataUrlBlob, timeAgo, formatDate, formatDateTime, icon, titleCase, initials, sanitizeCallsign, hasAuthSession, settlePage, keepPageSettled, roomAbove, composing, enterSends, secondPress, byKey, holdFocus, onLeave, openWindow, shutWindow, toFront, plainError, isNetworkError, fetchWithin, CALL_WAIT, useWebFonts, KEYS };
})();
