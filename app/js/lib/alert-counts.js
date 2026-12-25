/* ═══════════════════════════════════════════════════════════════════
   Alert Counts (SSOT for "needs attention" indicators)

   One source of truth for the alert dots on the account menu items
   (integrations / wallet / scheduled); the gear aggregates them while the
   menu is closed. An item shows a dot when its count > 0; a collapsed
   parent shows the sum of its children.

   Buckets read State directly and synchronously.
═══════════════════════════════════════════════════════════════════ */

const AlertCounts = (() => {

  // Credit is "low" under this much available: early enough to add more
  // before it runs out mid-task.
  const WALLET_LOW_MICROS = 1_000_000; // $1: a few dozen messages on a mid-priced model

  function _state(key) {
    return (typeof State !== 'undefined' && State.get(key)) || [];
  }
  function _num(key) {
    const v = (typeof State !== 'undefined') ? State.get(key) : 0;
    return typeof v === 'number' ? v : 0;
  }

  /* ── Settings buckets ── */

  // Integrations: connections whose OAuth token the provider rejected and
  // that need a Reconnect. A never-configured integration sits at
  // 'disconnected' and is not an alert — only a broken 'error' connection
  // is something to act on. Matches the red Reconnect affordance in the view.
  function integrations() {
    return _state('mcp_connections').filter(m => m.status === 'error').length;
  }

  // Credit: running low. It counts once someone has bought
  // credit and has less than WALLET_LOW_MICROS available, so a free user who
  // never bought sees no dot.
  function wallet() {
    const bal = (typeof State !== 'undefined' && State.get('token_balance')) || {};
    if (!(Number(bal.lifetime_purchased_micros) > 0)) return 0;
    const left = Math.max(0, (Number(bal.balance_micros) || 0) - (Number(bal.held_micros) || 0));
    return left < WALLET_LOW_MICROS ? 1 : 0;
  }

  // Scheduled: chats that didn't finish, until that page is opened. The
  // server tells the account how each one ended, in an alert named so.
  const aboutSchedule = (n) => /^Scheduled chat\b/.test((n && n.title) || '');
  const failedSchedule = (n) => aboutSchedule(n) && /didn.t finish/.test(n.title);
  function scheduled() {
    return _state('notifications').filter(n => !n.read && failedSchedule(n)).length;
  }

  // Keys grouped by their aggregating parent, so a surface can ask for "all
  // the Settings dots" without hardcoding the list.
  const GROUPS = {
    settings: ['integrations', 'wallet', 'scheduled'],
  };

  const _BUCKETS = { integrations, wallet, scheduled };

  // Count for a single key (0 if unknown).
  function count(key) {
    return _BUCKETS[key] ? _BUCKETS[key]() : 0;
  }

  // All current counts as a map.
  function get() {
    const out = {};
    Object.keys(_BUCKETS).forEach(k => { out[k] = _BUCKETS[k](); });
    return out;
  }

  // Sum of a key list, or of a named group ('settings').
  function sum(keysOrGroup) {
    const keys = Array.isArray(keysOrGroup)
      ? keysOrGroup
      : (GROUPS[keysOrGroup] || Object.keys(_BUCKETS));
    return keys.reduce((n, k) => n + count(k), 0);
  }

  return { get, count, sum, aboutSchedule, failedSchedule, GROUPS };
})();
