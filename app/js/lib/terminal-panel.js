/* ═══════════════════════════════════════════════════════════════════
   NICE — TerminalPanel
   A real terminal for any view that shows one (Code's Terminal tab). The
   desktop app runs the user's shell on a pseudo-terminal in the open
   folder (window.NiceDesktop.terminal, desktop/pty-host.js); this module
   draws it with xterm.js, which it loads from app/vendor on first use so
   the website never fetches it.

   A terminal is kept by its `key` (Code: the open folder) while the view
   is elsewhere: the shell keeps running and its screen comes back as it
   was. It ends when the shell exits, on close(key), or when the desktop
   app ends it (the folder changed, the page reloaded).

   Program output keeps its ANSI colors in every theme, NICE included: it
   is what the program printed, like a web page in the browser panel.
═══════════════════════════════════════════════════════════════════ */

const TerminalPanel = (() => {
  const VENDOR = { css: './vendor/xterm-6.0.0.css', js: './vendor/xterm-6.0.0.js', fit: './vendor/xterm-addon-fit-0.11.0.js' };
  const SCROLLBACK = 5000;
  const REFIT_MS = 60;
  const FONT_WAIT_MS = 1500;    // the longest a terminal waits for its font before opening
  const WRITE_PIECE = 65536;    // characters per write to the shell (the desktop app caps one write)
  const ENDED_NOTE = 'The shell ended. Press Enter to start a new one.';
  // A terminal takes every key, Tab and Escape included, so one chord is
  // kept back to leave it by keyboard.
  const LEAVE_HINT = 'Shift+Escape leaves the terminal.';
  // Where the theme's text color can't be read as rgb(): still visible.
  const SELECTION_FALLBACK = 'rgba(128, 128, 128, 0.3)';

  const _sessions = new Map();   // key → session
  const _byId = new Map();       // the host's terminal id → session
  let _offData = null, _offExit = null;
  let _loading = null;
  // Set when the desktop app said it can't run a terminal here (ENOPTY).
  let _unavailable = false;

  const _api = () => (typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.terminal) || null;
  const available = () => !!_api() && !_unavailable;

  function _script(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Could not load ' + src));
      document.head.appendChild(s);
    });
  }

  // xterm.js and its fit addon, once. A failed load can be tried again.
  function _load() {
    if (typeof Terminal !== 'undefined' && typeof FitAddon !== 'undefined') return Promise.resolve();
    if (_loading) return _loading;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = VENDOR.css;
    document.head.appendChild(link);
    _loading = _script(VENDOR.js).then(() => _script(VENDOR.fit)).catch((e) => { _loading = null; link.remove(); throw e; });
    return _loading;
  }

  function _subscribe() {
    const api = _api();
    if (!api || _offData) return;
    _offData = api.onData((d) => {
      const s = d && _byId.get(d.id);
      if (s) s.term.write(String(d.data || ''));
    });
    _offExit = api.onExit((d) => {
      const s = d && _byId.get(d.id);
      if (s) _ended(s);
    });
  }

  // The theme's own text and panel colors, read from the screen element
  // (CSS gives it var(--text) on var(--bg2)); xterm keeps program colors
  // readable against them (minimumContrastRatio).
  function _theme(el) {
    const cs = getComputedStyle(el);
    return { foreground: cs.color, background: cs.backgroundColor, cursor: cs.color, cursorAccent: cs.backgroundColor, selectionBackground: _selection(cs.color) };
  }
  // Selected text: the text color at a quarter strength, as the rgba()
  // xterm can read (it takes no color-mix() and no CSS variable).
  function _selection(color) {
    const m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(String(color || ''));
    return m ? `rgba(${m[1]}, ${m[2]}, ${m[3]}, 0.25)` : SELECTION_FALLBACK;
  }
  const _font = (el) => getComputedStyle(el).fontFamily || 'monospace';
  const _fontSize = (el) => parseFloat(getComputedStyle(el).fontSize) || 13;
  const _lineHeight = (el) => parseFloat(getComputedStyle(el).getPropertyValue('--term-line')) || 1;

  function _ended(s) {
    if (s.id != null) _byId.delete(s.id);
    s.id = null;
    s.state = 'ended';
    s.term.write('\r\n\x1b[2m' + ENDED_NOTE + '\x1b[0m\r\n');
    _paintState(s);
  }

  function _paintState(s) {
    if (s.host) s.host.dataset.state = s.state;
  }

  // Starts the shell for a session whose screen is drawn. ENOPTY turns the
  // terminal off for good (the view falls back); other failures show in
  // the screen and Enter tries again.
  async function _start(s) {
    const api = _api();
    if (!api || s.state === 'starting' || s.state === 'open') return;
    s.state = 'starting';
    _paintState(s);
    let opened = null, failure = null;
    try { opened = await api.open({ cols: s.term.cols, rows: s.term.rows }); }
    catch (e) { failure = e; }
    // Closed while the shell was starting: end the one that came.
    if (_sessions.get(s.key) !== s) {
      if (opened) api.kill(opened.id).catch(() => {});
      return;
    }
    if (failure) {
      if (failure.code === 'ENOPTY') {
        _unavailable = true;
        const tell = s.onUnavailable;
        close(s.key);
        if (tell) tell((failure && failure.message) || '');
        return;
      }
      s.state = 'ended';
      s.term.write('\x1b[2m' + String((failure && failure.message) || 'The terminal could not start.').replace(/[\x00-\x1f\x7f]/g, ' ') + ' Press Enter to try again.\x1b[0m\r\n');
      _paintState(s);
      return;
    }
    s.id = opened.id;
    s.state = 'open';
    _byId.set(s.id, s);
    _paintState(s);
    // The panel may have been resized while the shell was starting.
    if (s.term.cols && s.term.rows) api.resize(s.id, s.term.cols, s.term.rows).catch(() => {});
  }

  function _create(key) {
    const holder = document.createElement('div');
    holder.className = 'term-holder';
    const term = new Terminal({
      cursorBlink: true,
      scrollback: SCROLLBACK,
      minimumContrastRatio: 4.5,
      allowProposedApi: false,
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    const s = { key, term, fit, holder, id: null, state: 'new', host: null, opened: false, onUnavailable: null, onLeave: null };
    // Shift+Escape goes to the page, not the shell: focus leaves the
    // terminal for wherever the view says (its tab), or just leaves.
    term.attachCustomKeyEventHandler((e) => {
      if (e.key !== 'Escape' || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return true;
      if (e.type === 'keydown') {
        e.preventDefault();
        if (s.onLeave) s.onLeave(); else term.blur();
      }
      return false;
    });
    term.onData((data) => {
      const api = _api();
      if (!api) return;
      // The desktop app ends a terminal without a word when its folder or
      // page goes; a write it no longer knows shows that it has ended.
      if (s.state === 'open' && s.id != null) {
        const id = s.id;
        const ended = (e) => { if (e && e.code === 'ENOTERM' && s.id === id) _ended(s); };
        // The desktop app refuses one write over about a million
        // characters, so a large paste went nowhere, without a word. It
        // goes in pieces, in order, and what is typed meanwhile waits its
        // turn behind them.
        if (data.length <= WRITE_PIECE && !s.sending) { api.write(id, data).catch(ended); return; }
        const pieces = [];
        for (let i = 0; i < data.length; i += WRITE_PIECE) pieces.push(data.slice(i, i + WRITE_PIECE));
        const run = (s.sending || Promise.resolve()).then(async () => {
          for (const piece of pieces) {
            if (s.id !== id || s.state !== 'open') return;
            await api.write(id, piece);
          }
        }).catch(ended).then(() => { if (s.sending === run) s.sending = null; });
        s.sending = run;
      }
      else if (s.state === 'ended' && data === '\r') { term.reset(); _start(s); }
    });
    term.onResize(({ cols, rows }) => {
      const api = _api();
      if (api && s.state === 'open' && s.id != null) api.resize(s.id, cols, rows).catch(() => {});
    });
    _sessions.set(key, s);
    return s;
  }

  function _fit(s) {
    if (!s.host || !s.host.isConnected || !s.holder.clientWidth || !s.holder.clientHeight) return;
    try {
      s.fit.fit();
      // A fit can change the size of a cell (the font arrived since the
      // last measure), and then the rows it just set no longer fit: the
      // last ones fall below the panel. Fit once more when it would differ.
      const next = typeof s.fit.proposeDimensions === 'function' ? s.fit.proposeDimensions() : null;
      if (next && (next.cols !== s.term.cols || next.rows !== s.term.rows)) s.fit.fit();
    } catch { /* not laid out yet */ }
  }

  /* The terminal's font, loaded before it is measured. The first terminal
     of a run can open before anything has used the monospace font; xterm
     then measures the fallback's cell and keeps it, and the rows are fitted
     to the wrong height. Never waits long: a font that does not come is
     not worth a blank terminal. */
  function _fontReady(el) {
    const fonts = typeof document !== 'undefined' && document.fonts;
    if (!fonts || typeof fonts.load !== 'function') return Promise.resolve();
    let spec;
    try { spec = _fontSize(el) + 'px ' + _font(el); } catch { return Promise.resolve(); }
    return Promise.race([
      Promise.resolve().then(() => fonts.load(spec)).catch(() => {}),
      new Promise((r) => setTimeout(r, FONT_WAIT_MS)),
    ]);
  }

  function _restyle(s) {
    if (!s.host) return;
    s.term.options.theme = _theme(s.host);
    s.term.options.fontFamily = _font(s.host);
    s.term.options.fontSize = _fontSize(s.host);
    s.term.options.lineHeight = _lineHeight(s.host);
  }

  // A new font or size changes how many columns and rows fit. A theme's font
  // may not be loaded yet: asked for here, and measured once it is.
  const _onTheme = () => {
    for (const s of _sessions.values()) {
      _restyle(s); _fit(s);
      if (s.host) _fontReady(s.host);
    }
  };
  // A font arrived. xterm measures its letters only when it is given another
  // one: until then it drew them as wide as the font that stood in.
  const _onFont = () => {
    for (const s of _sessions.values()) { s.term.options.fontFamily = 'monospace'; _restyle(s); _fit(s); }
  };

  /**
   * Shows the terminal for `key` in `el`. opts.label names it for screen
   * readers; opts.focus puts the keyboard in it (the user asked for the
   * terminal: a view that only repaints leaves focus alone);
   * opts.onLeave() is called on Shift+Escape, to move focus out;
   * opts.onUnavailable(message) is called when this computer can't run a
   * terminal, for the view to show something else.
   * Returns { unmount(), focus() }.
   */
  function mount(el, { key, label = 'Terminal', focus = false, onLeave, onUnavailable } = {}) {
    el.innerHTML = '<div class="term-panel" data-state="loading"></div>';
    const host = el.querySelector('.term-panel');
    host.setAttribute('role', 'group');
    host.setAttribute('aria-label', label + '. ' + LEAVE_HINT);
    let gone = false;
    let observer = null;
    let refit = 0;
    let session = null;

    _load().then(() => _fontReady(host)).then(() => {
      if (gone || !host.isConnected) return;
      _subscribe();
      document.addEventListener('nice:theme-change', _onTheme);
      document.fonts?.addEventListener?.('loadingdone', _onFont);
      const s = session = _sessions.get(key) || _create(key);
      s.host = host;
      s.onUnavailable = onUnavailable || null;
      s.onLeave = onLeave || null;
      host.appendChild(s.holder);
      _restyle(s);
      if (!s.opened) { s.term.open(s.holder); s.opened = true; }
      _fit(s);
      _paintState(s);
      if (typeof ResizeObserver !== 'undefined') {
        // Once the drag settles: each fit resizes the shell's terminal too.
        observer = new ResizeObserver(() => { clearTimeout(refit); refit = setTimeout(() => _fit(s), REFIT_MS); });
        observer.observe(host);
      }
      if (s.state === 'new') _start(s);
      if (focus) s.term.focus();
    }).catch((e) => {
      if (gone || !host.isConnected) return;
      host.dataset.state = 'failed';
      host.textContent = 'The terminal could not load. ' + ((e && e.message) || '');
    });

    return {
      // The shell keeps running; only its screen leaves the page.
      unmount() {
        gone = true;
        clearTimeout(refit);
        if (observer) observer.disconnect();
        if (session && session.host === host) { session.host = null; session.onLeave = null; session.holder.remove(); }
      },
      focus() { if (session) session.term.focus(); },
    };
  }

  /** Ends the terminal for `key` and forgets its screen. */
  function close(key) {
    const s = _sessions.get(key);
    if (!s) return;
    _sessions.delete(key);
    const api = _api();
    if (s.id != null) {
      _byId.delete(s.id);
      if (api) api.kill(s.id).catch(() => {});
      s.id = null;
    }
    s.holder.remove();
    try { s.term.dispose(); } catch { /* never opened */ }
  }

  function closeAll() {
    for (const key of [..._sessions.keys()]) close(key);
  }

  function _reset() {
    closeAll();
    if (_offData) { _offData(); _offData = null; }
    if (_offExit) { _offExit(); _offExit = null; }
    document.removeEventListener('nice:theme-change', _onTheme);
    document.fonts?.removeEventListener?.('loadingdone', _onFont);
    _unavailable = false;
    _loading = null;
  }

  return { available, mount, close, closeAll, has: (key) => _sessions.has(key), LEAVE_HINT, _reset };
})();
