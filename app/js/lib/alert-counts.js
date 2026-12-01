/* ═══════════════════════════════════════════════════════════════════
   Alert Counts (SSOT for "needs attention" indicators)

   One source of truth for the alert dots on the account menu items
   (integrations / wallet / security); the gear aggregates them while the
   menu is closed. An item shows a dot when its count > 0; a collapsed
   parent shows the sum of its children.

   Buckets read State directly and synchronously. The security count is
   computed by security.js and stashed in State; this layer only projects.
═══════════════════════════════════════════════════════════════════ */

const AlertCounts = (() => {

  // A pool is "low" once its remaining balance drops below this fraction of
  // its monthly allowance — early enough to top up before it bites mid-task.
  const WALLET_LOW_FRACTION = 0.1;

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

  // Wallet: token pools running low. Free tier (Gemini Flash, no pool) never
  // qualifies — only a pool with a monthly allowance can run low. A pool is
  // counted when its remaining (allowance left + purchased) drops below the
  // low-water mark. Reads token_balance.pools directly, so untouched /
  // non-entitled pools (remaining == full allowance) never trip it.
  function wallet() {
    const pools = ((typeof State !== 'undefined' && State.get('token_balance')) || {}).pools || {};
    return Object.keys(pools).filter(id => {
      const p = pools[id] || {};
      const allowance = p.allowance || 0;
      if (allowance <= 0) return false;
      const remaining = Math.max(0, allowance - (p.used || 0)) + (p.purchased || 0);
      return remaining < allowance * WALLET_LOW_FRACTION;
    }).length;
  }

  // Security: open compliance-checklist items. security.js owns the item list
  // and publishes the open count to State on load + on every toggle; this
  // layer only projects it.
  function security() {
    return _num('compliance_open');
  }

  // Keys grouped by their aggregating parent, so a surface can ask for "all
  // the Settings dots" without hardcoding the list.
  const GROUPS = {
    settings: ['integrations', 'wallet', 'security'],
  };

  const _BUCKETS = { integrations, wallet, security };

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
