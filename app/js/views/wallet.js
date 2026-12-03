/* ═══════════════════════════════════════════════════════════════════
   NICE — Billing (#/billing; #/wallet forwards)
   One page for money: the plan and add-ons, what's left in each token
   pool and the top-ups that refill it, the last 30 days of spend by
   model, and the purchase / grant / refund history.

   Self-hosters with `window.NICE_CONFIG = { paywallEnabled: false }`
   see a banner explaining that billing is disabled.
═══════════════════════════════════════════════════════════════════ */

const WalletView = (() => {
  const title = 'Billing';
  let _offBalance = null;
  const _esc = Utils.esc;

  // Capitalize a pool id for display ("standard" → "Standard"). Use everywhere
  // the pool name is shown to the user so balance cards, top-up cards, and
  // transaction rows stay in sync.
  const _poolLabel = (pool) => {
    const id = String(pool || 'standard');
    return id.charAt(0).toUpperCase() + id.slice(1);
  };

  /* ── Wait for State.token_balance to populate ──
     Fetched by nice.js on startup; wallet first paint needs to wait
     for that or the pools render as zeros. Resolves as soon as the
     key appears, or after 3s to avoid blocking the UI indefinitely. */
  function _awaitBalance() {
    return new Promise((resolve) => {
      if (typeof State === 'undefined') return resolve();
      if (State.get('token_balance')) return resolve();
      const start = Date.now();
      const iv = setInterval(() => {
        if (State.get('token_balance') || Date.now() - start > 3000) {
          clearInterval(iv);
          resolve();
        }
      }, 50);
    });
  }

  /* ── Top-up Packages — sourced from StripeConfig SSOT ────────
     All 6 packs live in app/js/lib/stripe-config.js with real
     live-mode product/price/payment-link IDs. Wallet just renders
     whatever StripeConfig exposes. */
  function _getTopUps() {
    if (typeof StripeConfig === 'undefined') return [];
    return StripeConfig.listTopUps().map(t => ({
      id: t.id,
      pool: t.pool,
      name: t.name,
      tokens: t.tokens,
      price: '$' + t.price.toFixed(2),
      desc: t.desc,
      badge: t.badge || '',
      url: t.paymentLinkUrl,
    }));
  }

  /* ── Render ─────────────────────────────────────────────────── */
  async function render(el) {
    // Await subscription + balance before first paint so token pools and
    // plan gating reflect the actual server state. On a fresh reload
    // State.token_balance is empty until nice.js finishes loading; the
    // wallet used to paint zeros before the fetch landed. Same story for
    // subscription — without the await, isPro() returned false on reload
    // and everything rendered as "Pro required".
    let sub = null;
    if (typeof Subscription !== 'undefined' && Subscription.getSubscription) {
      try { sub = await Subscription.getSubscription(); } catch { /* ignore */ }
    }
    try { await _awaitBalance(); } catch { /* ignore */ }

    const user = State.get('user');
    const balance = State.get('token_balance') || {};
    const pools = balance.pools || {};
    const isPro = typeof Subscription !== 'undefined' && Subscription.isPro && Subscription.isPro();
    const userAddons = typeof Subscription !== 'undefined' && Subscription.getAddons ? Subscription.getAddons() : [];
    const paywallEnabled = typeof Subscription !== 'undefined' && Subscription.paywallEnabled ? Subscription.paywallEnabled() : true;
    // A past_due subscriber aggregates to plan='free', so isPro() is false and
    // the only billing-portal control (Cancel Pro) would never render — leaving
    // them no way to fix their card. Surface a dedicated recovery banner.
    const pastDue = !!(sub && sub.status === 'past_due');

    el.innerHTML = `
      <div class="wallet-wrap">

        ${!paywallEnabled ? `
        <div class="wallet-self-host-banner">
          <strong>Self-hosted:</strong> Billing is disabled via <code>window.NICE_CONFIG.paywallEnabled = false</code>.
          Every user has full Pro access with both add-ons. Stripe checkout buttons are decorative.
        </div>
        ` : ''}

        ${pastDue ? `
        <div class="wallet-past-due-banner">
          <span><strong>Payment failed.</strong> Your last NICE Pro payment didn't go through, so Pro features are paused. Update your card to restore them.</span>
          <button class="btn btn-sm btn-primary" data-action="fix-billing">Update payment method</button>
        </div>
        ` : ''}

        <section class="wallet-section">
          <h3 class="wallet-section-title">Plan</h3>
          <div class="wallet-plan-grid">
            ${_renderPlanCard('free', isPro)}
            ${_renderPlanCard('pro', isPro)}
            ${_renderAddonCard('claude', isPro, userAddons)}
            ${_renderAddonCard('premium', isPro, userAddons)}
          </div>
        </section>

        <section class="wallet-section">
          <h3 class="wallet-section-title">Balance</h3>
          ${isPro ? `
            <div class="wallet-balance-grid">
              ${_renderPoolBalance('standard', pools)}
              ${userAddons.includes('claude')  ? _renderPoolBalance('claude',  pools) : ''}
              ${userAddons.includes('premium') ? _renderPoolBalance('premium', pools) : ''}
            </div>
            <h4 class="wallet-subtitle">Buy more tokens</h4>
            <div class="wallet-topup-grid">
              ${_getTopUps().filter(t => _topupVisibleForUser(t, userAddons)).map(t => _renderTopUp(t)).join('')}
            </div>
          ` : `
            <p class="wallet-locked-note">${pastDue
              ? 'Your balance and top-ups come back once your payment goes through.'
              : `The free models are unlimited and use no tokens. Upgrade to Pro for ${TokenConfig.monthlyAllowance('standard').toLocaleString()} Standard tokens a month and token top-ups.`}</p>
          `}
          <p class="wallet-note">${_esc(_howTokensWork())}</p>
        </section>

        ${user ? `
        <section class="wallet-section">
          <h3 class="wallet-section-title">Usage</h3>
          <p class="wallet-section-sub">Tokens spent in the last 30 days. The free models aren't counted.</p>
          <div class="wallet-usage" id="wallet-usage">
            <p class="wallet-empty">Loading usage…</p>
          </div>
        </section>

        <section class="wallet-section">
          <h3 class="wallet-section-title">History</h3>
          <p class="wallet-section-sub">Purchases, monthly allowances and refunds.</p>
          <div class="wallet-transactions" id="wallet-transactions">
            <p class="wallet-empty">Loading history…</p>
          </div>
        </section>
        ` : ''}
      </div>
    `;

    _paintHeadBalance();
    // A reply elsewhere or a top-up landing moves the balance: keep the
    // header in step with the account menu's count.
    if (typeof State !== 'undefined' && State.on) {
      if (_offBalance) _offBalance();
      State.on('token_balance', _paintHeadBalance);
      _offBalance = () => { State.off && State.off('token_balance', _paintHeadBalance); _offBalance = null; };
    }
    if (user) _loadTransactions();
    _bindEvents(el);
  }

  /* ── Balance at a glance ───────────────────────────────────────
     The pools a user holds tokens in (Pro's Standard, and each add-on's),
     with what's left in each. Shared with the account menu's count. */
  function balanceParts(balance) {
    const pools = (balance && balance.pools) || {};
    return Object.keys(TokenConfig.POOLS || {})
      .filter(id => pools[id] && ((pools[id].allowance || 0) > 0 || (pools[id].purchased || 0) > 0))
      .map(id => ({ pool: id, label: _poolLabel(id), left: TokenConfig.remainingInPool(pools, id) }));
  }

  // Top right of the Billing header: what's left, pool by pool.
  function _paintHeadBalance() {
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    if (!slot) return;
    const parts = balanceParts(State.get('token_balance'));
    if (!parts.length) { slot.innerHTML = ''; return; }
    const fmt = (n) => n.toLocaleString();
    slot.innerHTML = `<span class="wallet-head-balance" aria-label="Token balance">${parts.length === 1
      ? `<span class="wallet-head-part"><span class="wallet-head-num">${fmt(parts[0].left)}</span> tokens left</span>`
      : parts.map(p => `<span class="wallet-head-part">${_esc(p.label)} <span class="wallet-head-num">${fmt(p.left)}</span></span>`).join('<span class="wallet-head-sep" aria-hidden="true">·</span>')}</span>`;
  }

  /* ── One line on what a token is ──────────────────────────────── */
  function _howTokensWork() {
    const w = (id) => TokenConfig.weightFor(id);
    return `Most standard models cost 1 token a message and larger ones cost more: Sonnet ${w('claude-4-6-sonnet')}, Opus ${w('claude-4-7-opus')}, Fable ${w('claude-5-2-fable')}. Your monthly allowance is used first, and top-ups never expire.`;
  }

  /* ── Plan / Add-on cards ──────────────────────────────────────── */
  function _renderPlanCard(planId, isPro) {
    const plan = Subscription?.PLANS?.[planId] || {};
    const isCurrent = (planId === 'pro' && isPro) || (planId === 'free' && !isPro);
    const price = plan.price === 0 ? 'Free' : `$${plan.price}/mo`;
    const capacity = plan.ships || '';
    // Free card is purely informational — no button. Current plan is
    // indicated by the highlighted border (wallet-plan-current).
    // Pro card shows either Cancel (for Pro users) or Upgrade (for Free).
    let button = '';
    if (planId === 'pro') {
      if (isPro) {
        button = `<button class="btn btn-sm btn-primary" data-action="cancel-pro">Cancel Pro</button>`;
      } else {
        button = `<button class="btn btn-sm btn-primary" data-action="subscribe-pro">Upgrade to Pro</button>`;
      }
    }
    return `
      <div class="wallet-plan-card ${isCurrent ? 'wallet-plan-current' : ''}" data-plan="${planId}">
        ${plan.icon ? `<div class="wallet-plan-icon">${plan.icon}</div>` : ''}
        <div class="wallet-plan-name">${_esc(plan.label || planId)}</div>
        <div class="wallet-plan-price">${price}</div>
        <div class="wallet-plan-slots">${_esc(capacity)}</div>
        <p class="wallet-plan-desc">${_esc(plan.desc || '')}</p>
        ${button}
      </div>
    `;
  }

  function _renderAddonCard(addonId, isPro, userAddons) {
    const addon = Subscription?.ADDONS?.[addonId] || {};
    const isActive = userAddons.includes(addonId);
    // Each add-on owns its own cancel button when active, since each
    // is a separate Stripe subscription. Inactive add-on shows Add.
    let action = '';
    let label  = 'Pro required';
    // Check isActive first: an active add-on is its own Stripe subscription, so
    // it stays cancelable even after Pro lapses (the orphan state). Gating it
    // behind isPro trapped the user, billed for an add-on with no in-app cancel.
    if (isActive) {
      action = 'cancel-' + addonId; label = 'Cancel add-on';
    } else if (!isPro) {
      action = ''; label = 'Pro required';
    } else {
      action = 'add-' + addonId; label = 'Add ($' + addon.price + '/mo)';
    }
    const disabled = !action;
    return `
      <div class="wallet-plan-card wallet-addon-card ${isActive ? 'wallet-plan-current' : ''}" data-addon="${addonId}">
        ${addon.icon ? `<div class="wallet-plan-icon">${addon.icon}</div>` : ''}
        <div class="wallet-plan-name">${_esc(addon.label || addonId)} add-on</div>
        <div class="wallet-plan-price">+$${addon.price}/mo</div>
        <div class="wallet-plan-slots">${_esc('Add-on for Pro')}</div>
        <p class="wallet-plan-desc">${_esc(addon.desc || '')}</p>
        <button class="btn btn-sm btn-primary" data-action="${action}" ${disabled ? 'disabled' : ''}>
          ${_esc(label)}
        </button>
      </div>
    `;
  }

  /* ── Per-pool balance row ──────────────────────────────────────── */
  function _renderPoolBalance(poolId, pools) {
    const p = pools?.[poolId] || { allowance: 0, used: 0, purchased: 0 };
    const allowanceLeft = Math.max(0, (p.allowance || 0) - (p.used || 0));
    const total = allowanceLeft + (p.purchased || 0);
    const allowance = TokenConfig.monthlyAllowance(poolId);
    const pct = allowance > 0 ? Math.min(100, Math.round((allowanceLeft / allowance) * 100)) : 0;
    const label = _poolLabel(poolId);
    return `
      <div class="wallet-balance-card">
        <div class="wallet-balance-main">
          <span class="wallet-balance-label">${_esc(label)} tokens</span>
          <span class="wallet-balance-num">${total.toLocaleString()}</span>
        </div>
        <div class="wallet-balance-bar">
          <div class="wallet-balance-fill" style="width:${pct}%"></div>
        </div>
        <div class="wallet-balance-breakdown">
          <span>${allowanceLeft.toLocaleString()} / ${allowance.toLocaleString()} allowance</span>
          <span>+ ${(p.purchased || 0).toLocaleString()} purchased</span>
        </div>
        <p class="wallet-balance-pace" data-pace="${Utils.escAttr(poolId)}"></p>
      </div>
    `;
  }

  /* ── Top-up card ──────────────────────────────────────────────── */
  function _topupVisibleForUser(t, addons) {
    if (t.pool === 'standard') return true;          // every Pro user sees standard top-ups
    if (t.pool === 'claude')   return addons.includes('claude');
    if (t.pool === 'premium')  return addons.includes('premium');
    return false;
  }

  function _renderTopUp(t) {
    // Route through Subscription.buyTopUp so client_reference_id +
    // prefilled_email get attached to the Stripe URL. A raw <a href>
    // would leave the webhook no way to map the purchase to a user
    // without an email-match fallback.
    return `
      <div class="wallet-package wallet-package--${t.pool}">
        ${t.badge ? `<span class="wallet-package-badge">${_esc(t.badge)}</span>` : ''}
        <span class="wallet-package-name">${_esc(t.name)}</span>
        <span class="wallet-package-tokens">${t.tokens.toLocaleString()}</span>
        <span class="wallet-package-tokens-label">${_esc(_poolLabel(t.pool))} tokens</span>
        <span class="wallet-package-price">${_esc(t.price)}</span>
        <p class="wallet-package-desc">${_esc(t.desc)}</p>
        <button type="button" class="btn btn-sm btn-primary wallet-buy-btn" data-topup-id="${Utils.escAttr(t.id)}">Buy</button>
      </div>
    `;
  }

  /* ── Events ───────────────────────────────────────────────────── */
  function _bindEvents(el) {
    // Each billing button opens a Stripe checkout/portal (a new tab or a full
    // navigation). A fast double-click would fire two — two checkout tabs, a
    // double-charge risk. Disable the clicked button for the action plus a short
    // grace beat so one intent maps to one checkout.
    const _guard = (btn, fn) => {
      if (btn.disabled) return;
      btn.disabled = true;
      Promise.resolve(fn()).catch(() => {}).finally(() => setTimeout(() => { btn.disabled = false; }, 1200));
    };

    el.querySelectorAll('button[data-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        if (!action) return;
        _guard(btn, () => {
          if (action === 'subscribe-pro' && Subscription?.subscribe) {
            return Subscription.subscribe('pro');
          } else if ((action === 'cancel-pro' || action === 'fix-billing') && Subscription?.openBillingPortal) {
            return Subscription.openBillingPortal('pro');
          } else if (action === 'cancel-claude' && Subscription?.openBillingPortal) {
            return Subscription.openBillingPortal('claude');
          } else if (action === 'cancel-premium' && Subscription?.openBillingPortal) {
            return Subscription.openBillingPortal('premium');
          } else if (action.startsWith('add-') && Subscription?.setAddon) {
            return Subscription.setAddon(action.slice(4), true);
          }
        });
      });
    });

    el.querySelectorAll('button[data-topup-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.topupId;
        if (id && Subscription?.buyTopUp) _guard(btn, () => Subscription.buyTopUp(id));
      });
    });
  }

  /* ── Usage + history from the token ledger ─────────────────────
     Row security scopes both reads to the user. Spend rows ('debit',
     'usage') from the last 30 days become the Usage table, grouped by
     model; everything else (top-ups, monthly grants, refunds) is the
     History list. */
  const SPEND = new Set(['debit', 'usage']);
  const USAGE_DAYS = 30;
  const PAGE = 1000;
  const USAGE_MAX_PAGES = 20;

  async function _loadTransactions() {
    const usageEl = document.getElementById('wallet-usage');
    const historyEl = document.getElementById('wallet-transactions');
    if (!usageEl || !historyEl) return;
    const say = (msg) => { usageEl.innerHTML = historyEl.innerHTML = `<p class="wallet-empty">${_esc(msg)}</p>`; };

    if (typeof SB === 'undefined' || !SB.client) return say('Sign in to see your usage and history.');

    const since = new Date(Date.now() - USAGE_DAYS * 86400000).toISOString();
    const ledger = () => SB.client.from('token_transactions')
      .select('type, pool, amount, balance_after, model, metadata, created_at');

    // Spend is read in pages of 1,000 (the server's row cap) so a busy month
    // is counted in full; history is its own short query, so a month of
    // spending never pushes the purchases out of view.
    try {
      const spend = [];
      for (let page = 0; page < USAGE_MAX_PAGES; page++) {
        const { data, error } = await ledger()
          .in('type', [...SPEND])
          .gte('created_at', since)
          .order('created_at', { ascending: false })
          .range(page * PAGE, page * PAGE + PAGE - 1);
        if (error) throw error;
        spend.push(...(data || []));
        if (!data || data.length < PAGE) break;
      }
      usageEl.innerHTML = _renderUsage(spend);
      _paintPace(spend);
    } catch {
      usageEl.innerHTML = '<p class="wallet-empty">Could not load your usage.</p>';
    }

    try {
      const { data, error } = await ledger()
        .not('type', 'in', `(${[...SPEND].join(',')})`)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) throw error;
      historyEl.innerHTML = _renderHistory(data || []);
    } catch {
      historyEl.innerHTML = '<p class="wallet-empty">Could not load your history.</p>';
    }
  }

  // Under each balance: how long it lasts at the last 30 days' pace. A
  // newer spender's pace counts from their first charge in the window, so
  // one busy day doesn't read as a month.
  function paceText(left, spent, firstAt, now = Date.now()) {
    if (left <= 0) return 'All of it is used.';
    if (!spent) return `No tokens spent in the last ${USAGE_DAYS} days.`;
    const since = Number.isFinite(firstAt) ? firstAt : now - USAGE_DAYS * 86400000;
    const days = Math.min(USAGE_DAYS, Math.max(1, (now - since) / 86400000));
    const daysLeft = left / (spent / days);
    if (daysLeft < 1) return 'At this pace, it runs out within a day.';
    if (daysLeft > 365) return 'At this pace, it lasts over a year.';
    const endAt = new Date(now + daysLeft * 86400000);
    const end = endAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(endAt.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
    return `At this pace, it lasts until about ${end}.`;
  }

  function _paintPace(spend) {
    const pools = (State.get('token_balance') || {}).pools || {};
    document.querySelectorAll('.wallet-balance-pace[data-pace]').forEach(el => {
      const pool = el.dataset.pace;
      const rows = spend.filter(r => (r.pool || 'standard') === pool);
      const spent = rows.reduce((n, r) => n + Math.abs(Number(r.amount) || 0), 0);
      const firstAt = rows.reduce((t, r) => { const at = new Date(r.created_at).getTime(); return Number.isFinite(at) ? Math.min(t, at) : t; }, Date.now());
      el.textContent = paceText(TokenConfig.remainingInPool(pools, pool), spent, firstAt);
    });
  }

  function _modelName(row) {
    if (row.metadata?.source === 'nice-tts') return 'Voice';
    if (!row.model) return 'Other';
    return typeof LLMConfig !== 'undefined' && LLMConfig.label ? LLMConfig.label(row.model) : row.model;
  }

  function _renderUsage(spend) {
    if (!spend.length) return '<p class="wallet-empty">No tokens spent in the last 30 days.</p>';
    const byModel = new Map();
    const byPool = {};
    let total = 0;
    for (const r of spend) {
      const amt = Math.abs(Number(r.amount) || 0);
      const name = _modelName(r);
      const m = byModel.get(name) || { name, requests: 0, tokens: 0 };
      m.requests += 1;
      m.tokens += amt;
      byModel.set(name, m);
      byPool[r.pool || 'standard'] = (byPool[r.pool || 'standard'] || 0) + amt;
      total += amt;
    }
    const models = [...byModel.values()].sort((a, b) => b.tokens - a.tokens);
    const top = models[0].tokens || 1;
    const fmt = (n) => n.toLocaleString();
    return `
      <div class="wallet-usage-summary">
        <span class="wallet-usage-total">${fmt(total)}</span>
        <span class="wallet-usage-total-label">tokens over ${fmt(spend.length)} ${spend.length === 1 ? 'request' : 'requests'}</span>
        <span class="wallet-usage-pools">${Object.entries(byPool).map(([p, n]) => `${_esc(_poolLabel(p))} ${fmt(n)}`).join(' · ')}</span>
      </div>
      <div class="wallet-usage-list" role="table" aria-label="Tokens by model, last ${USAGE_DAYS} days">
        <div class="wallet-usage-row wallet-usage-head" role="row">
          <span role="columnheader">Model</span>
          <span role="columnheader">Requests</span>
          <span role="columnheader">Tokens</span>
        </div>
        ${models.map(m => `
          <div class="wallet-usage-row" role="row">
            <span class="wallet-usage-model" role="cell">
              <span class="wallet-usage-name">${_esc(m.name)}</span>
              <span class="wallet-usage-bar" aria-hidden="true"><span style="width:${Math.max(2, Math.round((m.tokens / top) * 100))}%"></span></span>
            </span>
            <span class="wallet-usage-num" role="cell">${fmt(m.requests)}</span>
            <span class="wallet-usage-num" role="cell">${fmt(m.tokens)}</span>
          </div>
        `).join('')}
      </div>
    `;
  }

  function _renderHistory(rows) {
    if (!rows.length) return '<p class="wallet-empty">No purchases or allowances yet.</p>';
    return `
      <div class="wallet-tx-list">
        ${rows.map(tx => {
          const poolName = _poolLabel(tx.pool);
          const isRefund = tx.type === 'refund';
          const icon = tx.type === 'subscription_grant' ? 'gift' : isRefund ? 'refresh' : 'credit-card';
          const label = tx.type === 'topup' ? `Top-up (${poolName})`
            : tx.type === 'subscription_grant' ? `${poolName} monthly allowance`
            : isRefund ? `Refund (${poolName})`
            : `${poolName} tokens`;
          const date = new Date(tx.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
          const amt = Math.abs(Number(tx.amount) || 0).toLocaleString();
          const display = isRefund ? '-' + amt : '+' + amt;
          return `
            <div class="wallet-tx-row">
              <span class="wallet-tx-icon"><svg class="icon" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><use href="#icon-${icon}"/></svg></span>
              <div class="wallet-tx-info">
                <span class="wallet-tx-label">${_esc(label)}</span>
                <span class="wallet-tx-date">${_esc(date)}</span>
              </div>
              <span class="wallet-tx-amount ${isRefund ? 'tx-debit' : 'tx-credit'}">${display}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  function destroy() { if (_offBalance) _offBalance(); }

  return { title, render, destroy, balanceParts, paceText };
})();
