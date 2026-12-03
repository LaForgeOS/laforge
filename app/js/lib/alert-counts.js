/* ═══════════════════════════════════════════════════════════════════
   Alert Counts (SSOT for "needs attention" indicators)

   One source of truth for the alert dots on the account menu items
   (integrations / wallet); the gear aggregates them while the
   menu is closed. An item shows a dot when its count > 0; a collapsed
   parent shows the sum of its children.

   Buckets read State directly and synchronously.
═══════════════════════════════════════════════════════════════════ */

const AlertCounts = (() => {

  // A pool is "low" once its remaining balance drops below this fraction of
  // its monthly allowance — early enough to top up before it bites mid-task.
  const WALLET_LOW_TOKENS = 50; // about two dozen messages on a mid-priced model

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

  // Billing: the token balance running low. One balance, bought in packs
  // (2026-12-03): it counts once someone has bought tokens and has fewer
  // than WALLET_LOW_TOKENS left, so a free user who never bought sees no dot.
  function wallet() {
    const bal = (typeof State !== 'undefined' && State.get('token_balance')) || {};
    if (!(Number(bal.lifetime_purchased) > 0)) return 0;
    const p = (bal.pools || {}).standard || {};
    const left = Math.max(0, (p.allowance || 0) - (p.used || 0)) + (p.purchased || 0);
    return left < WALLET_LOW_TOKENS ? 1 : 0;
  }


  // Keys grouped by their aggregating parent, so a surface can ask for "all
  // the Settings dots" without hardcoding the list.
  const GROUPS = {
    settings: ['integrations', 'wallet'],
  };

  const _BUCKETS = { integrations, wallet };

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

  return { get, count, sum, GROUPS };
})();
