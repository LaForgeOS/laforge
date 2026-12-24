/* ═══════════════════════════════════════════════════════════════════
   NICE — Core Reactor
   Single mount point for the centerpiece reactor that every theme can
   register a visual paint for. JARVIS (and any future themed core)
   provides its markup via THEMES[id].reactor.html(); CoreReactor owns
   the mount, the state machine, and the audio analyser pipeline.

   Mounted inside `.app-main` so it shares the view's stacking context.
   `.app-main` has `position:relative; z-index:1`, which traps everything
   inside it — including the Schematic's wire SVG (`z-index:-1`) — at
   that context's baseline. With the reactor in the same context, wires
   (z:-1) sit beneath the reactor (z:0) and crew cards (z:2/3) stay
   above it. Falls back to <body> if `.app-main` isn't in the DOM yet.

   `position:fixed` still resolves against the viewport on desktop
   because `.app-main` carries no transform/filter there. On mobile when
   the sidebar opens, `.app-main { transform:translateX(280px) }` does
   become the containing block — but in that state we want the reactor
   to slide with the content anyway, so it lands in the right place.

   CSS contract lives in public/css/theme.css under the existing
   `.jv-pp-reactor` rules; the class is kept for backward compatibility
   while the rename to `.core-reactor` lands.
═══════════════════════════════════════════════════════════════════ */
const CoreReactor = (() => {
  const ID = 'jv-pp-reactor';
  // How much of the gap to a new level is closed each frame.
  const FOLLOW_UP = 0.3, FOLLOW_DOWN = 0.09;
  // How wide JARVIS's rings are drawn; they are scaled from this to fit.
  const FIXED_SIZE = 590;
  let _audioCtx = null, _src = null, _analyser = null, _data = null, _rafId = null;
  // What the current view asked for. The reactor actually shows only when
  // the active theme has one, so a theme switch can re-evaluate it.
  let _wantVisible = false;

  function _el() { return document.getElementById(ID); }

  function _activeTheme() {
    if (typeof Theme === 'undefined' || !Theme.getTheme) return null;
    const id = (typeof Theme.current === 'function')
      ? Theme.current()
      : (document.documentElement.getAttribute('data-theme') || '');
    return Theme.getTheme(id);
  }

  function mount() {
    if (_el()) return _el();
    const el = document.createElement('div');
    el.id = ID;
    // Two classes during migration: `.core-reactor` is the theme-agnostic
    // hook future CSS targets; `.jv-pp-reactor` preserves the existing
    // JARVIS centering + opacity rules without a CSS rewrite in this PR.
    el.className = 'core-reactor jv-pp-reactor';
    el.setAttribute('aria-hidden', 'true');
    el.dataset.state = 'idle';
    const host = document.querySelector('.app-main') || document.body;
    host.appendChild(el);
    return el;
  }

  // A theme has a reactor when it registers one; one the user made has none.
  function _hasReactor(theme) {
    return !!(theme && theme.reactor && typeof theme.reactor.html === 'function');
  }

  function _applyVisible() {
    document.documentElement.classList.toggle('reactor-visible', _wantVisible && _hasReactor(_activeTheme()));
  }

  // A theme someone made can have another theme's reactor. A reactor's
  // styles go by the theme's name and state above it, and by its colors:
  // the element carries that theme's own, as a card's art does on Themes.
  let _worn = [];
  function _wear(el, from) {
    _worn.forEach(k => el.style.removeProperty(k));
    _worn = [];
    const t = from ? Theme.getTheme(from) : null;
    if (!t) { delete el.dataset.theme; delete el.dataset.jvState; return; }
    el.dataset.theme = from;
    el.dataset.jvState = document.documentElement.dataset.jvState || 'idle';
    const vars = { ...t.data.colors, ...t.data.fonts };
    Object.entries(vars).forEach(([k, v]) => el.style.setProperty(k, v));
    _worn = Object.keys(vars);
  }

  /**
   * Re-render the reactor markup from the active theme's `reactor.html()`.
   * A theme without a reactor leaves the element empty and hidden, or, in a
   * page's own box (below), shows the plain core.
   * The view that shows it calls this as it draws, and Theme.set redraws the
   * view, so visibility is re-evaluated here too: a theme without a reactor
   * hides it, the next one brings it back.
   */
  function paint() {
    const el = mount();
    const theme = _activeTheme();
    _wear(el, theme && theme.reactorFrom);
    if (_hasReactor(theme)) el.innerHTML = theme.reactor.html();
    else el.innerHTML = _box && el.parentElement === _box && typeof DefaultCore !== 'undefined' ? DefaultCore.html() : '';
    _applyVisible();
  }

  /* ── In a page's own box ──
     The sign-in page and the sign-in window show the centerpiece in a box
     of their own. It is the voice screen's element, moved there, never a
     second one, so they have whatever that screen has. The window opens
     over any page, this one and the voice screen too: it borrows the
     element, and closing puts it back where it was. */
  let _page = null, _over = null; // the page's box, and the window's over it
  let _box = null;                // the one of them it is in, if either
  let _watch = null;              // sizes it to that box

  function _settle() {
    if (_watch) { _watch.disconnect(); _watch = null; }
    if (_page && !_page.isConnected) _page = null;
    const el = mount();
    _box = _over || _page;
    const home = _box || document.querySelector('.app-main') || document.body;
    if (el.parentElement !== home) home.appendChild(el);
    el.style.removeProperty('--voice-core');
    el.style.removeProperty('--voice-fit');
    paint();
    if (!_box) return;
    // The sizes the voice screen gives it, from this box.
    const box = _box;
    const fit = () => {
      const core = Math.round(Math.min(box.clientWidth, box.clientHeight) * 0.92);
      if (!core) return;
      el.style.setProperty('--voice-core', core + 'px');
      el.style.setProperty('--voice-fit', (core / FIXED_SIZE).toFixed(3));
    };
    fit();
    if (typeof ResizeObserver === 'function') { _watch = new ResizeObserver(fit); _watch.observe(box); }
  }

  // A theme change redraws the page, not the window over it.
  if (typeof document !== 'undefined') document.addEventListener('nice:theme-change', () => { if (_over) paint(); });

  /** Show it in a page's box. It goes when the page does, and mount() makes the next one. */
  function showIn(host) {
    if (!host) return;
    _page = host;
    _settle();
  }

  /** Show it in a window's box, over the page. Returns what gives it back. */
  function borrow(host) {
    if (!host) return () => {};
    _over = host;
    _settle();
    return () => { if (_over === host) { _over = null; _settle(); } };
  }

  function setState(state) {
    document.documentElement.dataset.jvState = state;
    const el = _el();
    if (el) { el.dataset.state = state; if (el.dataset.theme) el.dataset.jvState = state; }
  }

  // The level the styles read (--jv-vol), and the one it is easing toward.
  let _shown = 0, _target = 0, _easeId = null;
  const _clamp = (v) => Math.max(0, Math.min(1, Number(v) || 0));
  function _write(v) { document.documentElement.style.setProperty('--jv-vol', v.toFixed(3)); }

  // Set the level at once. Ends any easing under way.
  function setVol(v) {
    if (_easeId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(_easeId);
    _easeId = null;
    _shown = _target = _clamp(v);
    _write(_shown);
  }

  /**
   * Move toward a level smoothly: up quickly, down slowly. A raw loudness
   * reading jumps about from one moment to the next, and a centerpiece
   * that followed it exactly would flicker; this is what a microphone or
   * a clip's meter should call.
   */
  function follow(v) {
    if (typeof requestAnimationFrame !== 'function') { setVol(v); return; }
    _target = _clamp(v);
    if (_easeId) return;
    const step = () => {
      const gap = _target - _shown;
      _shown = Math.abs(gap) < 0.004 ? _target : _shown + gap * (gap > 0 ? FOLLOW_UP : FOLLOW_DOWN);
      _write(_shown);
      _easeId = _shown === _target ? null : requestAnimationFrame(step);
    };
    _easeId = requestAnimationFrame(step);
  }

  /**
   * Wire an HTMLAudioElement's playback into the reactor. Creates a
   * MediaElementSource + AnalyserNode and starts an RAF loop that writes
   * `--jv-vol` from the speech-band frequency bins so the core breathes
   * in sync with the voice.
   */
  // An audio element can be given to an audio context only once, and from
  // then on is heard only through it. CoreVoice plays every clip through
  // one element, so its wiring is made once and kept.
  const _wired = typeof WeakMap === 'function' ? new WeakMap() : null;

  /**
   * Start the audio context from a tap, where a browser allows it: one
   * made later, as a clip starts, stays suspended in Safari, and a clip
   * routed through a suspended context plays in silence.
   */
  function unlock() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!_audioCtx) _audioCtx = new AC();
      if (_audioCtx.state !== 'running' && _audioCtx.resume) { const p = _audioCtx.resume(); if (p && p.catch) p.catch(() => {}); }
    } catch (e) {}
  }

  /**
   * Follow a clip as it plays. The clip is read through a meter where that
   * is safe; `opts.direct` says it is not (the clip must go straight to the
   * speakers), and then the core moves to a stand-in for speech instead.
   */
  function attachAnalyser(audioEl, opts) {
    // Defensive: if a previous clip is still being read (caller forgot to
    // detach), stop that first.
    if (_src || _analyser || _rafId) detachAnalyser();
    try {
      let wire = _wired && _wired.get(audioEl);
      if (!wire) {
        if (opts && opts.direct) { _standIn(audioEl); return; }
        unlock();
        // Not into a context that is not running: the clip would be silent.
        if (!_audioCtx || _audioCtx.state !== 'running') { _standIn(audioEl); return; }
        const src = _audioCtx.createMediaElementSource(audioEl);
        const an = _audioCtx.createAnalyser();
        // 128 bins gives enough resolution for a visible EQ while staying cheap
        an.fftSize = 256;
        an.smoothingTimeConstant = 0.75;
        src.connect(an);
        an.connect(_audioCtx.destination);
        wire = { src, an };
        if (_wired) _wired.set(audioEl, wire);
      } else {
        // Already heard through the context: make sure it is still going.
        unlock();
      }
      _src = wire.src;
      _analyser = wire.an;
      _data = new Uint8Array(_analyser.frequencyBinCount);
      _loop();
    } catch (e) {
      // Some browsers block createMediaElementSource on autoplay-restricted
      // audio; fall through — the reactor still pulses via CSS keyframes.
    }
  }

  // A level shaped like speech at a moment, in seconds: a few syllables a
  // second under a slower swell. For a clip that cannot be metered, in step
  // with its clock, and for showing a reactor with nobody talking.
  function pretend(t) {
    const v = 0.42 + 0.3 * Math.sin(t * 25) * Math.sin(t * 7.3) + 0.16 * Math.sin(t * 2.1);
    return Math.max(0.12, Math.min(1, v));
  }
  function _standIn(audioEl) {
    if (typeof requestAnimationFrame !== 'function') return;
    const step = (now) => {
      const t = audioEl && audioEl.currentTime > 0 ? audioEl.currentTime : now / 1000;
      setVol(pretend(t));
      _rafId = requestAnimationFrame(step);
    };
    _rafId = requestAnimationFrame(step);
  }

  // Stops reading the clip. The element stays wired to the context: taking
  // it out would silence every clip it plays afterwards.
  function detachAnalyser() {
    if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
    _src = null; _analyser = null; _data = null;
    setVol(0);
    // Blank every EQ canvas so they don't hold the last frame
    document.querySelectorAll('.jv-eq-canvas').forEach(c => {
      const ctx = c.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, c.width, c.height);
    });
  }

  function _loop() {
    if (!_analyser || !_data) return;
    _analyser.getByteFrequencyData(_data);
    // Weight bins 2..17 — speech fundamentals + first harmonics — for vol
    let sum = 0, count = 0;
    const n = Math.min(18, _data.length);
    for (let i = 2; i < n; i++) { sum += _data[i]; count++; }
    const vol = count ? (sum / count / 255) : 0;
    // Gentle curve — mid-range voice should read as ~0.6, peaks ~1.0
    setVol(Math.min(1, vol * 1.6));
    // Draw the reactive EQ spectrum to every visible canvas
    document.querySelectorAll('.jv-eq-canvas').forEach(c => _renderEqBars(c, _data));
    _rafId = requestAnimationFrame(_loop);
  }

  /**
   * Draw N radial EQ bars. Each bar's length comes from a frequency bin of
   * the AnalyserNode; bars start at an inner radius (where the static conic
   * EQ sits) and extend outward, so the spectrum rises and lowers with
   * the voice.
   */
  function _renderEqBars(canvas, data) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2;
    const cy = H / 2;
    // Bar geometry — the bars stand where the conic EQ's ring is, clear of
    // the reactor's housing (radius ~152 CSS in a 400 CSS canvas).
    const innerR = W * 0.38;
    const minLen = W * 0.012;
    const maxLen = W * 0.085;
    const barCount = 64;
    const step = (Math.PI * 2) / barCount;
    const bins = data.length;
    // Use bins 2..(bins/2) — skip DC/sub-bass and ultra-high; that's where
    // speech energy lives. Map evenly across bars.
    const binStart = 2;
    const binEnd = Math.floor(bins * 0.5);
    const binRange = binEnd - binStart;
    ctx.lineCap = 'round';
    for (let i = 0; i < barCount; i++) {
      // Mirror bars around the vertical axis so left/right show the same
      // spectrum (classic EQ symmetry). Index 0 is at top.
      const half = Math.min(i, barCount - i);
      const binIdx = binStart + Math.floor((half / (barCount / 2)) * binRange);
      const amp = (data[binIdx] || 0) / 255;
      const curved = Math.pow(amp, 0.7);
      const len = minLen + curved * maxLen;
      const angle = i * step - Math.PI / 2;
      const x1 = cx + Math.cos(angle) * innerR;
      const y1 = cy + Math.sin(angle) * innerR;
      const x2 = cx + Math.cos(angle) * (innerR + len);
      const y2 = cy + Math.sin(angle) * (innerR + len);
      ctx.lineWidth = W * 0.009;
      ctx.strokeStyle = 'rgba(0,229,255,' + (0.4 + curved * 0.55) + ')';
      ctx.shadowColor = 'rgba(0,229,255,0.7)';
      ctx.shadowBlur = 4 + curved * 14;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }

  function init() {
    mount();
    paint();
  }

  /**
   * Toggle reactor visibility globally. Default is hidden (see CSS base
   * rule on `.jv-pp-reactor`); views that want the reactor as their
   * centerpiece (Space / Schematic / SpaceshipDetail) opt in on render.
   * Router default-hides on every route change so there's no leakage.
   * A theme without a reactor never shows it, whatever the view asks.
   */
  function setVisible(visible) {
    _wantVisible = !!visible;
    _applyVisible();
  }

  return { init, mount, paint, showIn, borrow, setState, setVol, follow, attachAnalyser, detachAnalyser, unlock, pretend, setVisible };
})();
