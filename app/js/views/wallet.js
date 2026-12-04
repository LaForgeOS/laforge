/* ═══════════════════════════════════════════════════════════════════
   NICE — Billing (#/billing; #/wallet forwards)
   One page for money, on one token balance bought in packs (no plans or
   add-ons since 2026-12-03): what's left and how long it lasts, a slider
   to buy any amount at TokenConfig.packPrice with what it buys, what a
   task costs on each model, every model's price, the last 30 days of
   spend by model, and the purchase history.

   Self-hosters with `window.NICE_CONFIG = { paywallEnabled: false }`
   see a banner explaining that billing is disabled.
═══════════════════════════════════════════════════════════════════ */

const WalletView = (() => {
  const title = 'Billing';
  let _offBalance = null;
  // Counts renders, so a usage query that comes back after the page drew
  // again (another account, or signed out) paints nothing.
  let _renders = 0;
  const _esc = Utils.esc;
  const _fmt = (n) => Math.round(n).toLocaleString('en-US'); // same separators as _usd
  const _tokens = (n) => `${_fmt(n)} ${n === 1 ? 'token' : 'tokens'}`;
  const _usd = (cents) => (cents < 100 ? `${Math.max(1, Math.round(cents))}¢` : `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const POOL = 'standard'; // the one balance (TokenConfig.POOLS)

  // Pool ids as a person reads them; old ledger rows may still name the
  // retired claude / premium pools.
  const _poolLabel = (pool) => {
    const id = String(pool || POOL);
    return (TokenConfig.POOLS[id] && TokenConfig.POOLS[id].label) || id.charAt(0).toUpperCase() + id.slice(1);
  };

  /* ── Wait for State.token_balance to populate ──
     Fetched by nice.js on startup; the first paint waits for it or the
     balance reads zero. Resolves as soon as it appears, or after 3s. */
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

  const _left = () => TokenConfig.remainingInPool((State.get('token_balance') || {}).pools || {}, POOL);

  // The models a person compares prices on: La Forge's own, cheapest first.
  function _priced() {
    const all = (typeof ModelCatalog !== 'undefined' && ModelCatalog.MODEL_CATALOG) || [];
    return all.map(m => ({ id: m.id, name: m.name, cost: LLMConfig.tokenCost(m.id) }))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
  }

  // "That's about…" under the slider: what a purchase buys, in things a
  // person does. Each is [label, tokens it costs].
  function _examples() {
    const w = (id) => TokenConfig.weightFor(id) || 1;
    return [
      ['GPT-6 Luna messages', w('gpt-5-mini')],
      ['Claude Sonnet 5.5 messages', w('claude-4-6-sonnet')],
      ['Claude Opus 5.5 messages', w('claude-4-7-opus')],
      ['Code tasks on Sonnet (about 8 steps)', w('claude-4-6-sonnet') * 8],
    ];
  }

  // Tasks for "What a task costs": [label, model calls it takes], each at the
  // model's price (a message within its block). A chat reply is one call;
  // Code calls the model at every step. A long message costs more (price by
  // size), which the note under the result says.
  const TASKS = [
    ['A question in the chat', 1],
    ['A long report in the chat', 1],
    ['A small Code task (about 8 steps)', 8],
    ['A bigger Code task (about 25 steps)', 25],
  ];
  // The rate the cent figures use: the middle pack's.
  const SHOWN_RATE = () => TokenConfig.rateCents(1100);

  /* ── Render ─────────────────────────────────────────────────── */
  async function render(el) {
    // Nothing learnt from an earlier render carries over: it may have been
    // another account's, or a balance that has since moved.
    _personal = null; _low = false; _pace = null;
    const seq = ++_renders;
    try { await _awaitBalance(); } catch { /* ignore */ }
    if (typeof UpgradeModal !== 'undefined' && UpgradeModal.checkReturn) UpgradeModal.checkReturn();

    const user = State.get('user');
    const paywallEnabled = typeof Subscription !== 'undefined' && Subscription.paywallEnabled ? Subscription.paywallEnabled() : true;
    const left = _left();
    const start = (TokenConfig.PACKS[1] || { tokens: 1100 }).tokens;
    const models = _priced();
    const sonnet = models.find(m => m.id === 'claude-4-6-sonnet') ? 'claude-4-6-sonnet' : (models[0] && models[0].id);

    el.innerHTML = `
      <div class="wallet-wrap">
        ${!paywallEnabled ? `
        <div class="wallet-self-host-banner">
          <strong>Self-hosted:</strong> Billing is off (<code>window.NICE_CONFIG.paywallEnabled = false</code>), so every model runs without tokens and the buttons here do nothing.
        </div>` : ''}

        <section class="wallet-section">
          <div class="wallet-card wallet-balance">
            ${user ? `
            <div class="wallet-balance-top">
              <div><span class="wallet-label">Your balance</span><span class="wallet-big">${_tokens(left)}</span></div>
              <div class="wallet-balance-used"><span class="wallet-label">Used in the last 30 days</span><span class="wallet-mid" id="wallet-used">…</span></div>
            </div>
            <div class="wallet-meter" aria-hidden="true"><span id="wallet-meter-fill" style="width:${left > 0 ? 100 : 0}%"></span></div>
            <p class="wallet-label wallet-meter-caption" id="wallet-meter-caption"></p>
            <p class="wallet-note"><span class="wallet-balance-pace" data-pace="${Utils.escAttr(POOL)}"></span> Tokens never expire.</p>
            <div class="wallet-low" id="wallet-low" hidden>
              <span class="status-dot dot-a" aria-hidden="true"></span>
              <span id="wallet-low-text"></span>
              <button type="button" class="btn btn-sm btn-primary" data-action="buy-more">Buy tokens</button>
            </div>
            ` : `
            <p class="wallet-signin">The free models need no tokens. Sign in to buy tokens for the others and see your balance here.</p>
            <button type="button" class="btn btn-sm btn-primary" data-action="sign-in">Sign in</button>
            `}
          </div>
        </section>

        <section class="wallet-section">
          <div class="wallet-card">
            <div class="wallet-card-head"><h3 class="wallet-section-title">Buy tokens</h3><span class="wallet-label">Bigger buys cost less a token</span></div>
            <input type="range" class="wallet-slider" id="wallet-slider" min="0" max="${TokenConfig.BUY_STOPS.length - 1}" step="1" value="${_stopFor(start)}" aria-label="Tokens to buy" aria-valuetext="${_fmt(start)} tokens">
            <div class="wallet-slider-ends" aria-hidden="true"><span>${_fmt(TokenConfig.TOKENS_MIN)}</span><span>${_fmt(TokenConfig.TOKENS_MAX)} tokens, ${_usd(TokenConfig.packPrice(TokenConfig.TOKENS_MAX))}</span></div>
            <div class="wallet-buy-readout">
              <span><span class="wallet-big" id="wallet-buy-tokens">${_fmt(start)}</span> <span class="wallet-label">tokens</span></span>
              <span class="wallet-buy-price"><span class="wallet-big" id="wallet-buy-price">${_usd(TokenConfig.packPrice(start))}</span> <span class="wallet-label" id="wallet-buy-rate"></span> <span class="wallet-save" id="wallet-buy-save" hidden></span></span>
            </div>
            <div class="wallet-packs">
              ${TokenConfig.PACKS.map((p, i, all) => `<button type="button" class="btn btn-sm wallet-pack" data-tokens="${p.tokens}">${_fmt(p.tokens)} for ${_usd(p.cents)}${i === all.length - 1 ? ' <span class="wallet-best">Best value</span>' : ''}</button>`).join('')}
            </div>
            <p class="wallet-buys-pace" id="wallet-buys-pace" hidden></p>
            <p class="wallet-label wallet-buys-intro">That's about</p>
            <div class="wallet-buys" id="wallet-buys"></div>
            <button type="button" class="btn btn-primary wallet-buy" id="wallet-buy">Buy ${_fmt(start)} tokens</button>
          </div>
        </section>

        <section class="wallet-section">
          <div class="wallet-card">
            <h3 class="wallet-section-title">What a task costs</h3>
            <div class="wallet-task-pick">
              <select id="wallet-task-model" aria-label="Model">${models.map(m => `<option value="${Utils.escAttr(m.id)}"${m.id === sonnet ? ' selected' : ''}>${_esc(m.name)}</option>`).join('')}</select>
              <select id="wallet-task-kind" aria-label="Task">${TASKS.map((t, i) => `<option value="${i}">${_esc(t[0])}</option>`).join('')}</select>
            </div>
            <div class="wallet-task-out"><span class="wallet-big" id="wallet-task-cost"></span> <span class="wallet-label" id="wallet-task-usd"></span></div>
            <p class="wallet-note">A chat message costs its model's price; a long message costs more, and the total shows before you send. Code charges at every step its agent takes, up to twice the price on its own, and asks before a longer step.</p>
          </div>
        </section>

        <section class="wallet-section">
          <div class="wallet-card">
            <div class="wallet-card-head"><h3 class="wallet-section-title">Price per message</h3><span class="wallet-label">Cents at the ${_usd(TokenConfig.packPrice(1100))} pack's rate; a long message costs more</span></div>
            <div class="wallet-prices" role="table" aria-label="Price per message on each model">
              ${models.map(m => `
                <div class="wallet-price-row" role="row">
                  <span role="cell">${_esc(m.name)}</span>
                  <span class="wallet-usage-num" role="cell">${m.cost ? _tokens(m.cost) : 'Free'}</span>
                  <span class="wallet-usage-num wallet-label" role="cell">${m.cost ? 'about ' + _usd(m.cost * SHOWN_RATE()) : ''}</span>
                </div>`).join('')}
            </div>
          </div>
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
          <p class="wallet-section-sub">Tokens you bought, and any refunds.</p>
          <div class="wallet-transactions" id="wallet-transactions">
            <p class="wallet-empty">Loading history…</p>
          </div>
        </section>
        ` : ''}
      </div>
    `;

    _paintHeadBalance();
    // A reply elsewhere or a purchase landing moves the balance: keep the
    // header in step with the account menu's count.
    if (typeof State !== 'undefined' && State.on) {
      if (_offBalance) _offBalance();
      State.on('token_balance', _onBalance);
      _offBalance = () => { State.off && State.off('token_balance', _onBalance); _offBalance = null; };
    }
    _bindEvents(el);
    _paintBuy(el, start);
    _paintTask(el);
    if (user) _loadTransactions(seq);
  }

  /* ── Balance at a glance ───────────────────────────────────────
     The balance, for the header here and the account menu's count. */
  function balanceParts(balance) {
    const pools = (balance && balance.pools) || {};
    if (!pools[POOL]) return [];
    return [{ pool: POOL, label: _poolLabel(POOL), left: TokenConfig.remainingInPool(pools, POOL) }];
  }

  // Top right of the Billing header: the balance, for anyone signed in.
  function _paintHeadBalance() {
    // The big figure on the page follows the balance too.
    const big = document.querySelector('.wallet-balance .wallet-big');
    if (big) big.textContent = _tokens(_left());
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    if (!slot) return;
    if (!State.get('user')) { slot.innerHTML = ''; return; }
    slot.innerHTML = `<span class="wallet-head-balance" aria-label="Token balance${_low ? ', running low' : ''}">${_low ? '<span class="status-dot dot-a" aria-hidden="true"></span>' : ''}<span class="wallet-head-part"><span class="wallet-head-num">${_fmt(_left())}</span> tokens</span></span>`;
  }

  /* ── The slider ────────────────────────────────────────────── */
  // The slider moves along TokenConfig.BUY_STOPS: its value is a stop's
  // index, so small amounts stay easy to pick on a range up to $1,000.
  const _stopFor = (tokens) => {
    const stops = TokenConfig.BUY_STOPS;
    const i = stops.findIndex(n => n >= tokens);
    return i < 0 ? stops.length - 1 : i;
  };
  const _tokensAt = (slider) => TokenConfig.BUY_STOPS[Number(slider.value)] || TokenConfig.TOKENS_MIN;

  // How long `n` tokens last at your pace, in words.
  function _lasts(n, perDay) {
    const d = n / perDay;
    if (d < 1) return 'less than a day';
    if (d < 14) return `about ${Math.round(d)} ${Math.round(d) === 1 ? 'day' : 'days'}`;
    if (d < 60) return `about ${Math.round(d / 7)} weeks`;
    if (d < 730) return `about ${Math.round(d / 30)} months`;
    return 'over two years';
  }

  function _paintBuy(el, n) {
    const q = (id) => el.querySelector('#' + id);
    if (!q('wallet-buy-tokens')) return;
    const rate = TokenConfig.rateCents(n);
    const save = Math.round((1 - rate / TokenConfig.rateCents(TokenConfig.TOKENS_MIN)) * 100);
    q('wallet-buy-tokens').textContent = _fmt(n);
    const slider = q('wallet-slider');
    if (slider) slider.setAttribute('aria-valuetext', `${_fmt(n)} tokens`);
    q('wallet-buy-price').textContent = _usd(TokenConfig.packPrice(n));
    q('wallet-buy-rate').textContent = `${rate.toFixed(1)}¢ a token`;
    const saveEl = q('wallet-buy-save');
    if (saveEl) { saveEl.textContent = save >= 5 ? `Save ${save}%` : ''; saveEl.hidden = save < 5; }
    q('wallet-buy').textContent = `Buy ${_fmt(n)} tokens`;
    // Your own pace and models once there's enough usage to go on; the
    // common examples otherwise.
    const p = _personal;
    const pace = q('wallet-buys-pace');
    if (pace) {
      pace.hidden = !p;
      pace.textContent = p ? `At your pace (about ${_tokens(Math.max(1, Math.round(p.perDay)))} a day), that lasts ${_lasts(n, p.perDay)}.` : '';
    }
    const items = p && p.top.length
      ? [...p.top.map(m => [`${m.name} messages`, m.cost]), ..._examples().filter(([label]) => !p.top.some(m => label.startsWith(m.name)))].slice(0, 4)
      : _examples();
    q('wallet-buys').innerHTML = items.map(([label, cost]) =>
      `<div class="wallet-buys-item"><span class="wallet-mid">${_fmt(Math.floor(n / cost))}</span><span class="wallet-label">${_esc(label)}</span></div>`).join('');
    el.querySelectorAll('.wallet-pack').forEach(b => b.classList.toggle('active', Number(b.dataset.tokens) === n));
  }

  /* ── What a task costs ─────────────────────────────────────── */
  function _paintTask(el) {
    const model = el.querySelector('#wallet-task-model');
    const kind = el.querySelector('#wallet-task-kind');
    if (!model || !kind) return;
    const calls = (TASKS[Number(kind.value)] || TASKS[0])[1];
    const cost = LLMConfig.tokenCost(model.value) * calls;
    el.querySelector('#wallet-task-cost').textContent = cost ? _tokens(cost) : 'Free';
    el.querySelector('#wallet-task-usd').textContent = cost ? `about ${_usd(cost * SHOWN_RATE())}` : 'No tokens used';
  }

  /* ── Events ───────────────────────────────────────────────────── */
  function _bindEvents(el) {
    const slider = el.querySelector('#wallet-slider');
    if (slider) slider.addEventListener('input', () => _paintBuy(el, _tokensAt(slider)));
    el.querySelectorAll('.wallet-pack').forEach(b => b.addEventListener('click', () => {
      slider.value = String(_stopFor(Number(b.dataset.tokens)));
      _paintBuy(el, Number(b.dataset.tokens));
    }));
    // One checkout per intent: the button stays off while it opens, and a
    // beat after, so a fast double-click can't start two.
    const buy = el.querySelector('#wallet-buy');
    if (buy) buy.addEventListener('click', () => {
      if (buy.disabled || typeof Subscription === 'undefined' || !Subscription.buyTokens) return;
      buy.disabled = true;
      Promise.resolve(Subscription.buyTokens(_tokensAt(slider))).catch(() => {})
        .finally(() => setTimeout(() => { buy.disabled = false; }, 1200));
    });
    ['#wallet-task-model', '#wallet-task-kind'].forEach(sel => {
      const s = el.querySelector(sel);
      if (s) s.addEventListener('change', () => _paintTask(el));
    });
    const more = el.querySelector('[data-action="buy-more"]');
    if (more) more.addEventListener('click', () => {
      if (slider) { slider.scrollIntoView({ block: 'center', behavior: 'smooth' }); slider.focus(); }
    });
    const signIn = el.querySelector('[data-action="sign-in"]');
    if (signIn) signIn.addEventListener('click', () => { if (typeof AuthModal !== 'undefined' && AuthModal.open) AuthModal.open(); });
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

  async function _loadTransactions(seq = _renders) {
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
      if (seq !== _renders) return;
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

  // The balance card from the last 30 days of spend: tokens used, the meter
  // (what's left of what you had 30 days ago) with a caption saying so, the
  // pace line, and a prompt when the balance runs out within LOW_DAYS. It
  // also learns your pace and favourite models for "That's about".
  // Old rows from the retired pools count too: it's all one balance now.
  const LOW_DAYS = 7;
  let _personal = null; // { perDay, top: [{ id, name, cost }] } once usage loads
  let _low = false;
  let _pace = null;     // { spent, perDay } from the last 30 days, once loaded

  // Under a week left at this pace, or spent and empty: the card's prompt
  // and the header's dot. Recomputed whenever the balance moves.
  function _paintLow() {
    const left = _left();
    const p = _pace;
    const daysLeft = p && p.perDay ? left / p.perDay : Infinity;
    _low = !!State.get('user') && !!p && p.spent > 0 && daysLeft < LOW_DAYS;
    const low = document.getElementById('wallet-low');
    if (low) {
      low.hidden = !_low;
      const text = document.getElementById('wallet-low-text');
      const n = Math.max(1, Math.round(daysLeft));
      if (text) text.textContent = left <= 0 ? "You're out of tokens."
        : `Running low: at this pace, about ${n} ${n === 1 ? 'day' : 'days'} left.`;
    }
  }

  // The balance moved (a reply elsewhere, a purchase landing).
  function _onBalance() {
    _paintLow();
    _paintHeadBalance();
  }

  function _paintPace(spend) {
    const left = _left();
    const spent = spend.reduce((n, r) => n + Math.abs(Number(r.amount) || 0), 0);
    const firstAt = spend.reduce((t, r) => { const at = new Date(r.created_at).getTime(); return Number.isFinite(at) ? Math.min(t, at) : t; }, Date.now());
    const days = Math.min(USAGE_DAYS, Math.max(1, (Date.now() - firstAt) / 86400000));
    const perDay = spent ? spent / days : 0;

    const used = document.getElementById('wallet-used');
    if (used) used.textContent = spent ? _fmt(spent) : 'No usage yet';
    const pct = left + spent > 0 ? Math.round(left / (left + spent) * 100) : 0;
    const fill = document.getElementById('wallet-meter-fill');
    if (fill) fill.style.width = `${pct}%`;
    const caption = document.getElementById('wallet-meter-caption');
    if (caption) caption.textContent = spent
      ? `${pct}% left of what you had 30 days ago, after ${_tokens(spent)} used.`
      : 'Your balance is all there: nothing spent in the last 30 days.';
    document.querySelectorAll('.wallet-balance-pace[data-pace]').forEach(el => {
      el.textContent = paceText(left, spent, firstAt);
    });

    _pace = { spent, perDay };
    _paintLow();
    _paintHeadBalance();

    // Your own models and pace, for "That's about". Voice and unknown rows
    // don't name a model to buy for.
    const byModel = new Map();
    for (const r of spend) {
      if (!r.model || (r.metadata && r.metadata.source === 'nice-tts')) continue;
      const cost = TokenConfig.weightFor(r.model);
      if (!cost) continue;
      byModel.set(r.model, (byModel.get(r.model) || 0) + Math.abs(Number(r.amount) || 0));
    }
    const top = [...byModel.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2)
      .map(([id]) => ({ id, name: _modelName({ model: id }), cost: TokenConfig.weightFor(id) }));
    _personal = spend.length >= 5 && perDay > 0 ? { perDay, top } : null;
    const view = document.querySelector('.wallet-wrap');
    const slider = document.getElementById('wallet-slider');
    if (view && slider) _paintBuy(view.parentElement || view, _tokensAt(slider));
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
        ${Object.keys(byPool).length > 1 ? `<span class="wallet-usage-pools">${Object.entries(byPool).map(([p, n]) => `${_esc(_poolLabel(p))} ${fmt(n)}`).join(' · ')}</span>` : ''}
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
    if (!rows.length) return '<p class="wallet-empty">No purchases yet.</p>';
    return `
      <div class="wallet-tx-list">
        ${rows.map(tx => {
          const poolName = _poolLabel(tx.pool);
          const isRefund = tx.type === 'refund';
          const icon = tx.type === 'subscription_grant' ? 'gift' : isRefund ? 'refresh' : 'credit-card';
          const amt = Math.abs(Number(tx.amount) || 0).toLocaleString();
          const paid = Number(tx.metadata && tx.metadata.cents);
          const label = tx.type === 'topup' ? `Bought ${amt} tokens`
            : tx.type === 'subscription_grant' ? `${poolName} monthly allowance (old plan)`
            : isRefund ? 'Refund'
            : `${poolName} tokens`;
          const date = new Date(tx.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
          const display = isRefund ? '-' + amt : '+' + amt;
          // What a purchase cost, so History reads as receipts.
          const meta = [date, tx.type === 'topup' && paid > 0 ? _usd(paid) : ''].filter(Boolean).join(' · ');
          return `
            <div class="wallet-tx-row">
              <span class="wallet-tx-icon"><svg class="icon" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><use href="#icon-${icon}"/></svg></span>
              <div class="wallet-tx-info">
                <span class="wallet-tx-label">${_esc(label)}</span>
                <span class="wallet-tx-date">${_esc(meta)}</span>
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
