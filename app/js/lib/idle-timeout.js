/* ═══════════════════════════════════════════════════════════════════
   NICE — IdleTimeout
   Signs the user out after 30 minutes with no activity (and a 5-minute
   warning), counted across every La Forge tab in the browser. Signing out
   ends the session in all of them, so a tab left in the background must
   not do it while the user works in another: each tab writes when it was
   last used to localStorage, and a tab's timer, when it fires, goes by the
   latest use in any tab. Using any tab also puts away a warning showing
   in the others.
   Work the user set going counts as use while it runs: a Code turn, or a
   message from a paired phone (hold() and use()). A Code question waiting
   for an answer does not, so an unattended device still signs out.
═══════════════════════════════════════════════════════════════════ */
const IdleTimeout = (() => {
  const WARN_MS = 30 * 60 * 1000;
  const LOGOUT_MS = 5 * 60 * 1000;
  // How often a tab in use writes that it is (other tabs read it only
  // when their timer fires, so this needn't be frequent).
  const WRITE_MS = 15 * 1000;
  const EVENTS = ['pointerdown', 'click', 'keydown', 'wheel', 'scroll', 'mousemove', 'touchstart'];
  const KEY = (typeof Utils !== 'undefined' && Utils.KEYS && Utils.KEYS.lastActive) || 'nice-last-active';

  let _opts = null;
  let _timer = null;
  let _local = 0;     // this tab's latest use
  let _written = 0;   // when this tab last wrote it
  let _warned = false;
  let _holds = 0;     // work running now (hold())
  let _beat = null;   // while any runs, a use every WRITE_MS

  function _shared() {
    try { const t = Number(localStorage.getItem(KEY)); return Number.isFinite(t) ? t : 0; } catch { return 0; }
  }

  /** The latest use in any tab. */
  function lastActive() { return Math.max(_local, _shared()); }

  function _write(now) {
    _written = now;
    try { localStorage.setItem(KEY, String(now)); } catch { /* private mode: this tab alone */ }
  }

  function _check() {
    clearTimeout(_timer);
    _timer = null;
    if (!_opts) return;
    const idle = Date.now() - lastActive();
    if (idle < WARN_MS) {
      if (_warned) { _warned = false; _opts.dismiss(); }
      _timer = setTimeout(_check, WARN_MS - idle);
    } else if (idle < WARN_MS + LOGOUT_MS) {
      if (!_warned) { _warned = true; _opts.warn(); }
      _timer = setTimeout(_check, WARN_MS + LOGOUT_MS - idle);
    } else {
      if (_warned) { _warned = false; _opts.dismiss(); }
      _opts.expire();
      // Signed in again later, the count starts over from that use.
      _timer = setTimeout(_check, WARN_MS);
    }
  }

  function _onUse() {
    const now = Date.now();
    _local = now;
    // With a warning up, every tab must hear of it at once.
    if (_warned || now - _written >= WRITE_MS) _write(now);
    if (_warned) _check();
  }

  /** Something the user did, outside this page's own events: a message
      from their paired phone. */
  function use() { if (_opts) _onUse(); }

  /**
   * Work the user set going is running: it counts as use until the
   * returned function is called (once; later calls do nothing). Its end
   * is a use too, so the 30 minutes count from there.
   */
  function hold() {
    _holds++;
    use();
    if (!_beat) _beat = setInterval(use, WRITE_MS);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      _holds--;
      use();
      if (_holds <= 0) { _holds = 0; clearInterval(_beat); _beat = null; }
    };
  }

  function _onStorage(e) {
    if (e.key === KEY && _warned) _check();
  }

  /**
   * opts.warn(): show that the session ends in 5 minutes.
   * opts.dismiss(): put that warning away.
   * opts.expire(): sign out.
   */
  function start(opts) {
    stop();
    _opts = opts;
    EVENTS.forEach(evt => document.addEventListener(evt, _onUse, { passive: true, capture: true }));
    window.addEventListener('storage', _onStorage);
    // Opening a tab is a use.
    _local = 0; _written = 0;
    _onUse();
    _check();
  }

  function stop() {
    clearTimeout(_timer);
    _timer = null;
    EVENTS.forEach(evt => document.removeEventListener(evt, _onUse, { capture: true }));
    window.removeEventListener('storage', _onStorage);
    _opts = null;
    _warned = false;
  }

  return { start, stop, use, hold, lastActive, WARN_MS, LOGOUT_MS, KEY };
})();
