/* ═══════════════════════════════════════════════════════════════════
   NICE — Credit (#/billing, where Stripe returns to; #/wallet forwards)
   One page for money, on one balance in dollars (billing by real tokens,
   2026-12-04): a reply costs the text tokens it really used at its
   model's rate (TokenConfig). What's left and how long it lasts, a slider
   to buy whole dollars of credit with its volume bonus, what a task
   costs on each model, every model's price, and the purchase history. The
   last 30 days of spend by model is its own page, Usage (usage.js), which
   reads and draws it with loadSpend and usageHTML here.

   Self-hosters with `window.NICE_CONFIG = { paywallEnabled: false }`
   see a banner explaining that billing is disabled.
═══════════════════════════════════════════════════════════════════ */

const WalletView = (() => {
  const title = 'Credit';
  let _offBalance = null;
  // Counts renders, so a usage query that comes back after the page drew
  // again (another account, or signed out) paints nothing.
  let _renders = 0;
  const _esc = Utils.esc;
  const _fmt = (n) => Math.round(n).toLocaleString('en-US');
  const _usd = (micros) => TokenConfig.formatDollars(micros);
  const _whole = (dollars) => '$' + dollars.toLocaleString('en-US');

  // Whether the balance is known: null until nice.js has read it, false when
  // it could not be. Nothing ever bought is known too, and is $0.00.
  const _known = () => (State.get('token_balance') ? true : State.get('balance_read') ?? null);

  /* ── Wait for the balance ──
     Fetched by nice.js on startup (credit_balances); the first paint waits
     for it. Resolves as soon as it is read, or after 3s. */
  function _awaitBalance() {
    return new Promise((resolve) => {
      if (typeof State === 'undefined') return resolve();
      if (_known() !== null) return resolve();
      const start = Date.now();
      const iv = setInterval(() => {
        if (_known() !== null || Date.now() - start > 3000) {
          clearInterval(iv);
          resolve();
        }
      }, 50);
    });
  }

  // What's available, in micros (what replies in progress hold left out).
  const _left = () => TokenConfig.availableMicros(State.get('token_balance'));
  // In words, for every page that shows it.
  const creditLeft = () => (_known() ? _usd(_left()) : _known() === false ? 'Could not load' : '…');

  // The models a person compares prices on: La Forge's own, cheapest first.
  function _priced() {
    const all = (typeof ModelCatalog !== 'undefined' && ModelCatalog.MODEL_CATALOG) || [];
    return all.map(m => ({ id: m.id, name: m.name, cost: LLMConfig.listCost(m.id) }))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
  }

  // "That's about…" under the slider: what a purchase buys, led by text
  // tokens (as model makers count them) with the everyday unit under it.
  // Each is { where, unit } plus either model (its tokens are
  // TokenConfig.tokensFor, the same blend as the header and the menu, and a
  // message is MESSAGE_TOKENS of them) or cost: micros one unit costs and
  // tokens: text tokens in one unit (a Code task, which reads far more than
  // it writes).
  const MESSAGE_TOKENS = 400;
  function _examples() {
    const [, steps, input, output] = TASKS[2];
    return [
      { where: 'GPT-6 Luna', model: 'gpt-5-mini', unit: 'messages' },
      { where: 'Claude Sonnet 5.5', model: 'claude-4-6-sonnet', unit: 'messages' },
      { where: 'Claude Opus 5.5', model: 'claude-4-7-opus', unit: 'messages' },
      { where: 'Code on Sonnet', unit: 'tasks of about 8 steps', cost: _taskMicros('claude-4-6-sonnet', 2), tokens: steps * (input + output) },
    ];
  }
  // A count for people: three significant figures past 1,000 ("234,000").
  const _about = (n) => {
    if (n < 1000) return _fmt(n);
    const step = Math.pow(10, Math.floor(Math.log10(n)) - 2);
    return _fmt(Math.round(n / step) * step);
  };

  // Tasks for "What a task costs": [label, steps, input tokens a step on
  // average (each step sends the conversation so far), output tokens a step].
  // A chat reply is one step; Code calls the model at every step.
  const TASKS = [
    ['A question in the chat', 1, 300, 500],
    ['A long report in the chat', 1, 3000, 3000],
    ['A small Code task (about 8 steps)', 8, 12000, 600],
    ['A bigger Code task (about 25 steps)', 25, 30000, 600],
  ];
  const _taskMicros = (model, i) => {
    const [, steps, input, output] = TASKS[i] || TASKS[0];
    return steps * TokenConfig.costMicros(model, input, output);
  };

  /* ── Render ─────────────────────────────────────────────────── */
  const _who = () => { const u = State.get('user'); return u ? u.id : u; };

  function render(el) {
    // The account is read after a page opened by its address is drawn, and
    // can change. Told of the same one again, the page stays as it is.
    let who = _who();
    State.onScoped('user', () => {
      if (_who() === who) return;
      who = _who();
      _draw(el);
    });
    return _draw(el);
  }

  // The amount picked before signing in, once.
  function _picked() {
    try {
      const dollars = Number(sessionStorage.getItem('nice-buy'));
      sessionStorage.removeItem('nice-buy');
      return TokenConfig.validDollars(dollars) ? dollars : 0;
    } catch { return 0; }
  }

  async function _draw(el) {
    // Nothing learnt from an earlier render carries over: it may have been
    // another account's, or a balance that has since moved.
    _personal = null; _low = false; _pace = null; _summary = null; _spend = null;
    const seq = ++_renders;
    // It could not be read before: ask again, and draw what comes.
    if (_known() === false && typeof NICE !== 'undefined' && NICE.readBalance) NICE.readBalance();
    // Someone signed out has no balance coming: don't hold the page for it.
    if (Utils.hasAuthSession()) { try { await _awaitBalance(); } catch { /* ignore */ } }
    // Left for another page while the balance loaded: this page is gone,
    // and the page now open owns the view.
    if (seq !== _renders) return;
    if (typeof UpgradeModal !== 'undefined' && UpgradeModal.checkReturn) UpgradeModal.checkReturn();

    const user = State.get('user');
    const paywallEnabled = typeof Subscription !== 'undefined' && Subscription.paywallEnabled ? Subscription.paywallEnabled() : true;
    const left = _left();
    const start = (user && _picked()) || 25;
    const models = _priced();
    const sonnet = models.find(m => m.id === 'claude-4-6-sonnet') ? 'claude-4-6-sonnet' : (models[0] && models[0].id);
    const stops = TokenConfig.BUY_STOPS;
    const canBuy = typeof Subscription === 'undefined' || !Subscription.canBuy || Subscription.canBuy();

    el.innerHTML = `
      <div class="wallet-wrap">
        ${!paywallEnabled ? `
        <div class="wallet-self-host-banner">
          <strong>Self-hosted:</strong> Billing is off (<code>window.NICE_CONFIG.paywallEnabled = false</code>), so every model runs without credit and the buttons here do nothing.
        </div>` : ''}

        <section class="wallet-section">
          <div class="wallet-card wallet-balance">
            ${user ? `
            <div class="wallet-balance-top">
              <div><span class="wallet-label">Your credit</span><span class="wallet-big">${creditLeft()}</span></div>
              <div class="wallet-balance-used"><span class="wallet-label">Used in the last 30 days</span><span class="wallet-mid" id="wallet-used">…</span><span class="wallet-label wallet-used-tokens" id="wallet-used-tokens"></span><a class="wallet-label wallet-usage-link" href="#/usage">See usage by model</a></div>
            </div>
            <div class="wallet-meter" aria-hidden="true"><span id="wallet-meter-fill" style="width:${left > 0 ? 100 : 0}%"></span></div>
            <p class="wallet-label wallet-meter-caption" id="wallet-meter-caption"></p>
            <p class="wallet-note wallet-more-tokens" id="wallet-more-tokens" hidden></p>
            <p class="wallet-note"><span class="wallet-balance-pace" data-pace="credit"></span> Credit never expires. Each reply is charged for the text tokens it really uses, at its model's rate.</p>
            <div class="wallet-low" id="wallet-low" hidden>
              <span class="status-dot dot-a" aria-hidden="true"></span>
              <span id="wallet-low-text"></span>
              ${canBuy ? '<button type="button" class="btn btn-sm btn-primary" data-action="buy-more">Add credit</button>' : ''}
            </div>
            ` : user === undefined && Utils.hasAuthSession() ? `
            <p class="wallet-empty">Loading…</p>
            ` : `
            <p class="wallet-signin">The free models need no credit. Sign in to ${canBuy ? 'add credit for the others and ' : ''}see your balance here.</p>
            <button type="button" class="btn btn-sm btn-primary" data-action="sign-in">Sign in</button>
            `}
          </div>
        </section>

        ${canBuy ? `
        <section class="wallet-section">
          <div class="wallet-card">
            <div class="wallet-card-head"><h3 class="wallet-section-title" aria-level="2">Add credit</h3><span class="wallet-label">Bigger buys come with bonus credit</span></div>
            <input type="range" class="wallet-slider" id="wallet-slider" min="0" max="${stops.length - 1}" step="1" value="${_stopFor(start)}" aria-label="Credit to buy" aria-valuetext="${_whole(start)}">
            <div class="wallet-slider-ends" aria-hidden="true"><span>${_whole(TokenConfig.DOLLARS_MIN)}</span><span>${_whole(TokenConfig.DOLLARS_MAX)}</span></div>
            <div class="wallet-buy-readout">
              <span><span class="wallet-big" id="wallet-buy-tokens">${_whole(start)}</span> <span class="wallet-label">you pay</span></span>
              <span class="wallet-buy-price"><span class="wallet-big" id="wallet-buy-price"></span> <span class="wallet-label" id="wallet-buy-rate">of credit</span> <span class="wallet-save" id="wallet-buy-save" hidden></span></span>
            </div>
            <div class="wallet-packs">
              ${TokenConfig.PACKS.map((d, i, all) => `<button type="button" class="btn btn-sm wallet-pack" data-dollars="${d}">${_whole(d)}${i === all.length - 1 ? ' <span class="wallet-best">Most bonus</span>' : ''}</button>`).join('')}
            </div>
            <p class="wallet-buys-pace" id="wallet-buys-pace" hidden></p>
            <p class="wallet-label wallet-buys-intro">That's about</p>
            <div class="wallet-buys" id="wallet-buys"></div>
            <button type="button" class="btn btn-primary wallet-buy" id="wallet-buy">Add ${_whole(start)} of credit</button>
          </div>
        </section>
        ` : ''}

        <section class="wallet-section">
          <div class="wallet-card">
            <h3 class="wallet-section-title" aria-level="2">What a task costs</h3>
            <div class="wallet-task-pick">
              <select id="wallet-task-model" class="filter-select" aria-label="Model">${models.map(m => `<option value="${Utils.escAttr(m.id)}"${m.id === sonnet ? ' selected' : ''}>${_esc(m.name)}</option>`).join('')}</select>
              <select id="wallet-task-kind" class="filter-select" aria-label="Task">${TASKS.map((t, i) => `<option value="${i}">${_esc(t[0])}</option>`).join('')}</select>
            </div>
            <div class="wallet-task-out"><span class="wallet-big" id="wallet-task-cost"></span> <span class="wallet-label" id="wallet-task-usd"></span></div>
            <p class="wallet-note">About, from typical token counts: a reply is charged for what it really uses, thinking included. Code asks before a step over 5¢.</p>
          </div>
        </section>

        <section class="wallet-section">
          <div class="wallet-card">
            <div class="wallet-card-head"><h3 class="wallet-section-title" aria-level="2">Prices</h3><span class="wallet-label">Per 1M text tokens, in and out</span></div>
            <div class="wallet-prices" role="table" aria-label="Price on each model">
              ${models.map(m => {
                const pair = TokenConfig.ratePair(m.id), long = TokenConfig.longRate(m.id);
                return `
                <div class="wallet-price-row" role="row">
                  <span role="cell">${_esc(m.name)}</span>
                  <span class="wallet-usage-num" role="cell">${_esc(pair || 'Free')}</span>
                  <span class="wallet-usage-num wallet-label" role="cell">${m.cost ? 'about ' + _usd(m.cost) + ' a short message' : ''}${long ? `<span class="price-long">${_esc(long)}</span>` : ''}</span>
                </div>`;
              }).join('')}
            </div>
            <p class="wallet-note">Each web search on a paid model adds 1 to 3 cents. A picture is about 8 cents. The voices of La Forge and Cyberpunk are free; the other themes' cost $0.08 per 1,000 characters, or $0.16 in <span class="whole">16-BIT</span> and The Office.</p>
          </div>
        </section>

        ${user ? `
        <section class="wallet-section">
          <h3 class="wallet-section-title" aria-level="2">History</h3>
          <p class="wallet-section-sub">Credit you added, and any refunds.</p>
          <div class="wallet-transactions" id="wallet-transactions">
            <p class="wallet-empty">Loading history…</p>
          </div>
        </section>
        ` : ''}
      </div>
    `;

    _paintHeadBalance();
    _paintMoreTokens();
    // A reply elsewhere or a purchase landing moves the balance: keep the
    // header in step with the account menu.
    if (typeof State !== 'undefined' && State.on) {
      if (_offBalance) _offBalance();
      const moves = ['token_balance', 'balance_read', 'credit_usage'];
      moves.forEach(k => State.on(k, _onBalance));
      _offBalance = () => { clearTimeout(_reread); if (State.off) moves.forEach(k => State.off(k, _onBalance)); _offBalance = null; };
    }
    _bindEvents(el);
    _paintBuy(el, start);
    _paintTask(el);
    if (user) _loadTransactions(seq);
  }

  // The last 30 days' usage: the one nice.js keeps current for the account
  // menu (State credit_usage), else this page's own read while it is open.
  let _summary = null;
  const _usage = () => (typeof State !== 'undefined' && State.get('credit_usage')) || _summary || null;

  // About how many more text tokens the credit buys on the paid model you
  // used last, at a typical 3:1 mix of input to output. None before a paid
  // reply: the chat's model can change without a repaint here.
  function _moreTokens() {
    const u = _usage();
    const model = u && u.lastModel;
    const n = model && !TokenConfig.isFreeModel(model) ? TokenConfig.tokensFor(model, _left()) : 0;
    return n ? { n, name: _modelName({ model }) } : null;
  }

  function _paintMoreTokens() {
    const el = document.getElementById('wallet-more-tokens');
    if (!el) return;
    const more = _moreTokens();
    el.hidden = !more;
    el.textContent = more ? `About ${TokenConfig.formatTokens(more.n)} more tokens at ${more.name}'s rate.` : '';
  }

  // Top right of the Credit header: the credit left, for anyone signed in.
  function _paintHeadBalance() {
    const big = document.querySelector('.wallet-balance .wallet-big');
    if (big) big.textContent = creditLeft();
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    if (!slot) return;
    if (!State.get('user')) { slot.innerHTML = ''; return; }
    // The balance, and about how many tokens it buys at the rate of the
    // model you used last; tokens used are on the card below.
    const more = _moreTokens();
    const tokens = more
      ? `<span class="wallet-head-sep" aria-hidden="true">·</span><span class="wallet-head-part" title="At ${Utils.escAttr(more.name)}'s rate"><span class="wallet-head-num">${_esc(TokenConfig.formatTokens(more.n))}</span> tokens</span>`
      : '';
    slot.innerHTML = `<span class="wallet-head-balance" aria-label="Credit${_low ? ', running low' : ''}">${_low ? '<span class="status-dot dot-a" aria-hidden="true"></span>' : ''}<span class="wallet-head-part"><span class="wallet-head-num">${creditLeft()}</span> credit</span>${tokens}</span>`;
  }

  /* ── The slider ────────────────────────────────────────────── */
  // The slider moves along TokenConfig.BUY_STOPS: its value is a stop's
  // index, so small amounts stay easy to pick on a range up to $1,000.
  const _stopFor = (dollars) => {
    const stops = TokenConfig.BUY_STOPS;
    const i = stops.findIndex(n => n >= dollars);
    return i < 0 ? stops.length - 1 : i;
  };
  const _dollarsAt = (slider) => TokenConfig.BUY_STOPS[Number(slider.value)] || TokenConfig.DOLLARS_MIN;

  // How long `micros` lasts at your pace, in words.
  function _lasts(micros, perDay) {
    const d = micros / perDay;
    if (d < 1) return 'less than a day';
    if (d < 14) return `about ${Math.round(d)} ${Math.round(d) === 1 ? 'day' : 'days'}`;
    if (d < 60) return `about ${Math.round(d / 7)} weeks`;
    if (d < 730) return `about ${Math.round(d / 30)} months`;
    return 'over two years';
  }

  function _paintBuy(el, dollars) {
    const q = (id) => el.querySelector('#' + id);
    if (!q('wallet-buy-tokens')) return;
    const bonus = TokenConfig.bonusCents(dollars);
    const credit = dollars * 1_000_000 + bonus * 10_000;
    q('wallet-buy-tokens').textContent = _whole(dollars);
    const slider = q('wallet-slider');
    if (slider) slider.setAttribute('aria-valuetext', _whole(dollars));
    q('wallet-buy-price').textContent = _usd(credit);
    const saveEl = q('wallet-buy-save');
    if (saveEl) { saveEl.textContent = bonus ? `+${_usd(bonus * 10_000)} bonus` : ''; saveEl.hidden = !bonus; }
    q('wallet-buy').textContent = `Add ${_whole(dollars)} of credit`;
    // Your own pace and models once there's enough usage to go on; the
    // common examples otherwise.
    const p = _personal;
    const pace = q('wallet-buys-pace');
    if (pace) {
      pace.hidden = !p;
      pace.textContent = p ? `At your pace (about ${_usd(Math.max(1, Math.round(p.perDay)))} a day), that lasts ${_lasts(credit, p.perDay)}.` : '';
    }
    // Replies like the person's own lead when there are any; their tokens
    // are the model's blend (TokenConfig.tokensFor), the count their average.
    const mine = p && p.top.length
      ? p.top.map(m => ({ where: m.name, unit: 'replies like yours', cost: m.cost, total: TokenConfig.tokensFor(m.id, credit) }))
      : [];
    const items = [...mine, ..._examples().filter(x => !mine.some(m => x.where.startsWith(m.where)))].slice(0, 4);
    q('wallet-buys').innerHTML = items.map(x => {
      const tokens = x.model ? TokenConfig.tokensFor(x.model, credit) : null;
      const count = tokens != null ? Math.floor(tokens / MESSAGE_TOKENS) : Math.floor(credit / Math.max(1, x.cost));
      const total = x.total != null ? x.total : tokens != null ? tokens : count * x.tokens;
      return `<div class="wallet-buys-item"><span class="wallet-mid">${_esc(TokenConfig.formatTokens(total))} tokens</span><span class="wallet-label">on ${_esc(x.where)} \u00b7 about ${_esc(_about(count))} ${_esc(x.unit)}</span></div>`;
    }).join('');
    el.querySelectorAll('.wallet-pack').forEach(b => b.setAttribute('aria-pressed', b.classList.toggle('active', Number(b.dataset.dollars) === dollars)));
  }

  /* ── What a task costs ─────────────────────────────────────── */
  function _paintTask(el) {
    const model = el.querySelector('#wallet-task-model');
    const kind = el.querySelector('#wallet-task-kind');
    if (!model || !kind) return;
    const i = Number(kind.value);
    const cost = LLMConfig.listCost(model.value) ? _taskMicros(model.value, i) : 0;
    const [, steps, input, output] = TASKS[i] || TASKS[0];
    el.querySelector('#wallet-task-cost').textContent = cost ? 'about ' + _usd(cost) : 'Free';
    el.querySelector('#wallet-task-usd').textContent = cost
      ? `${steps === 1 ? '' : `${steps} steps of `}about ${_fmt(input)} tokens in and ${_fmt(output)} out`
      : 'No credit used';
  }

  /* ── Events ───────────────────────────────────────────────────── */
  function _bindEvents(el) {
    const slider = el.querySelector('#wallet-slider');
    if (slider) slider.addEventListener('input', () => _paintBuy(el, _dollarsAt(slider)));
    el.querySelectorAll('.wallet-pack').forEach(b => b.addEventListener('click', () => {
      slider.value = String(_stopFor(Number(b.dataset.dollars)));
      _paintBuy(el, Number(b.dataset.dollars));
    }));
    // One checkout per intent: the button stays off while it opens, and a
    // beat after, so a fast double-click can't start two.
    const buy = el.querySelector('#wallet-buy');
    if (buy) buy.addEventListener('click', () => {
      if (buy.disabled || typeof Subscription === 'undefined' || !Subscription.buyCredit) return;
      buy.disabled = true;
      Promise.resolve(Subscription.buyCredit(_dollarsAt(slider))).catch(() => {})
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

  /* ── Usage + history from the credit ledger ────────────────────
     Row security scopes both reads to the user. Charges from the last 30
     days become the balance card's pace and the Usage page; everything else
     (purchases, bonuses, refunds, the conversion of token balances) is
     the History list. */
  const SPEND = new Set(['charge']);
  const USAGE_DAYS = 30;
  const PAGE = 1000;
  const USAGE_MAX_PAGES = 20;

  const _ledger = () => SB.client.from('credit_transactions')
    .select('id, type, amount_micros, balance_after_micros, model, tokens_in, tokens_out, metadata, created_at');

  // The last 30 days of charges, newest first. Read in pages of 1,000 (the
  // server's row cap) so a busy month is counted in full. Throws when the
  // server says no.
  async function loadSpend() {
    const since = new Date(Date.now() - USAGE_DAYS * 86400000).toISOString();
    const spend = [];
    for (let page = 0; page < USAGE_MAX_PAGES; page++) {
      const { data, error } = await _ledger()
        .in('type', [...SPEND])
        .gte('created_at', since)
        .order('created_at', { ascending: false })
        .range(page * PAGE, page * PAGE + PAGE - 1);
      if (error) throw error;
      spend.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
    return spend;
  }

  async function _loadTransactions(seq = _renders, again = false) {
    const historyEl = document.getElementById('wallet-transactions');
    if (!historyEl) return;
    if (typeof SB === 'undefined' || !SB.client) {
      historyEl.innerHTML = '<p class="wallet-empty">Sign in to see your history.</p>';
      return;
    }

    // History is its own short query, so a month of spending never pushes
    // the purchases out of view.
    try {
      const spend = await loadSpend();
      if (seq !== _renders) return;
      _paintPace(spend);
    } catch {
      if (seq !== _renders) return;
      // The headline figure waited on "…" for good. One read before stays.
      const used = document.getElementById('wallet-used');
      if (used && !_spend) used.textContent = 'Could not load';
    }

    try {
      const rows = await _historyRows(0, HISTORY_FIRST);
      if (seq !== _renders) return;
      // Read again with nothing new in it, it stays as it is: more of it may be open.
      const newest = JSON.stringify(rows[0] || null);
      if (historyEl.dataset.newest === newest) return;
      historyEl.dataset.newest = newest;
      historyEl.innerHTML = _renderHistory(rows.slice(0, HISTORY_FIRST));
      if (rows.length > HISTORY_FIRST) _offerMore(historyEl, rows.slice(0, HISTORY_FIRST), seq);
    } catch {
      // What was read before stays.
      if (seq !== _renders || historyEl.dataset.newest) return;
      historyEl.innerHTML = '<p class="wallet-empty" role="alert">Could not load your history.</p><p class="wallet-note"><button type="button" class="btn btn-sm">Try again</button></p>';
      const btn = historyEl.querySelector('button');
      btn.addEventListener('click', () => {
        historyEl.innerHTML = '<p class="wallet-empty">Loading history…</p>';
        const used = document.getElementById('wallet-used');
        if (used && used.textContent === 'Could not load') used.textContent = '…';
        _loadTransactions(seq, true);
      });
      if (again) btn.focus();
    }
  }

  const HISTORY_FIRST = 20, HISTORY_MORE = 50;
  // `count` rows of History, newest first, and one past them when there are more.
  async function _historyRows(from, count) {
    const { data, error } = await _ledger()
      .not('type', 'in', `(${[...SPEND].join(',')})`)
      // A purchase and its bonus are of one moment: the purchase first.
      .order('created_at', { ascending: false }).order('type', { ascending: false }).order('id')
      .range(from, from + count);
    if (error) throw error;
    return data || [];
  }

  function _offerMore(box, rows, seq) {
    const list = box.querySelector('.wallet-tx-list');
    const shown = new Set(rows.map(r => r.id));
    let from = rows.length, busy = false;
    list.insertAdjacentHTML('afterend', '<button type="button" class="btn btn-sm wallet-tx-more">Show more</button>');
    const btn = list.nextElementSibling;
    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      btn.textContent = 'Getting more…';
      try {
        const got = await _historyRows(from, HISTORY_MORE);
        if (seq !== _renders) return;
        // By id: one added meanwhile moves the rest on by one.
        const next = got.slice(0, HISTORY_MORE).filter(r => !shown.has(r.id));
        next.forEach(r => shown.add(r.id));
        const last = list.lastElementChild;
        list.insertAdjacentHTML('beforeend', next.map(_historyRow).join(''));
        from += HISTORY_MORE;
        btn.textContent = 'Show more';
        if (got.length > HISTORY_MORE) return;
        const first = last.nextElementSibling;
        if (first && document.activeElement === btn) { first.tabIndex = -1; first.focus(); }
        btn.remove();
      } catch {
        btn.textContent = 'Could not load. Try again';
      } finally { busy = false; }
    });
  }

  // Under the balance: how long it lasts at the last 30 days' pace. A newer
  // spender's pace counts from their first charge in the window, so one
  // busy day doesn't read as a month.
  function paceText(left, spent, firstAt, now = Date.now()) {
    if (left <= 0) return spent ? 'All of it is used.' : '';
    if (!spent) return `Nothing spent in the last ${USAGE_DAYS} days.`;
    const since = Number.isFinite(firstAt) ? firstAt : now - USAGE_DAYS * 86400000;
    const days = Math.min(USAGE_DAYS, Math.max(1, (now - since) / 86400000));
    const daysLeft = left / (spent / days);
    if (daysLeft < 1) return 'At this pace, it runs out within a day.';
    if (daysLeft > 365) return 'At this pace, it lasts over a year.';
    const endAt = new Date(now + daysLeft * 86400000);
    const end = endAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(endAt.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) });
    return `At this pace, it lasts until about ${end}.`;
  }

  // The balance card from the last 30 days of spend: what was used, the
  // meter (what's left of it and of what was used) with a caption saying
  // so, the pace line, and a prompt when the credit runs out within
  // LOW_DAYS. It also learns your pace and favourite models for "That's
  // about".
  const LOW_DAYS = 7;
  let _personal = null; // { perDay, top: [{ id, name, cost }] } once usage loads
  let _low = false;
  let _pace = null;     // { spent, perDay } from the last 30 days, once loaded
  let _spend = null;    // the charges they come from
  let _reread = 0;

  // Under a week left at this pace, or spent and empty: the card's prompt
  // and the header's dot. Recomputed whenever the balance moves.
  function _paintLow() {
    const left = _left();
    const p = _pace;
    const daysLeft = p && p.perDay ? left / p.perDay : Infinity;
    _low = !!State.get('user') && !!_known() && !!p && p.spent > 0 && daysLeft < LOW_DAYS;
    const low = document.getElementById('wallet-low');
    if (low) {
      low.hidden = !_low;
      const text = document.getElementById('wallet-low-text');
      const n = Math.max(1, Math.round(daysLeft));
      if (text) text.textContent = left <= 0 ? "You're out of credit."
        : `Running low: at this pace, about ${n} ${n === 1 ? 'day' : 'days'} left.`;
    }
  }

  // The balance moved (a reply elsewhere, a purchase landing): the card goes
  // with it, and what was used and bought is read again.
  function _onBalance() {
    if (_spend) _paintPace(_spend);
    else { _paintLow(); _paintHeadBalance(); _paintMoreTokens(); }
    if (!_offBalance) return; // the page is only now being drawn
    clearTimeout(_reread);
    _reread = setTimeout(() => _loadTransactions(), 500);
  }

  function _paintPace(spend) {
    _spend = spend;
    const left = _left(), known = _known();
    const spent = spend.reduce((n, r) => n + Math.abs(Number(r.amount_micros) || 0), 0);
    const firstAt = spend.reduce((t, r) => { const at = new Date(r.created_at).getTime(); return Number.isFinite(at) ? Math.min(t, at) : t; }, Date.now());
    const days = Math.min(USAGE_DAYS, Math.max(1, (Date.now() - firstAt) / 86400000));
    const perDay = spent ? spent / days : 0;

    _summary = TokenConfig.summarizeUsage(spend);
    const usedTokens = document.getElementById('wallet-used-tokens');
    if (usedTokens) {
      const t = _summary.tokensIn + _summary.tokensOut;
      usedTokens.textContent = t ? `${TokenConfig.formatTokens(t)} tokens · ${TokenConfig.formatTokens(_summary.tokensIn)} in · ${TokenConfig.formatTokens(_summary.tokensOut)} out` : '';
    }
    const used = document.getElementById('wallet-used');
    if (used) used.textContent = spent ? _usd(spent) : 'No usage yet';
    let pct = left + spent > 0 ? Math.round(left / (left + spent) * 100) : 0;
    if (left > 0 && spent) pct = Math.min(99, Math.max(1, pct)); // some used, some left
    const fill = document.getElementById('wallet-meter-fill');
    if (fill) fill.style.width = `${pct}%`;
    const caption = document.getElementById('wallet-meter-caption');
    if (caption) caption.textContent = known && spent ? `${pct}% left, after ${_usd(spent)} used in the last 30 days.` : '';
    document.querySelectorAll('.wallet-balance-pace[data-pace]').forEach(el => {
      el.textContent = known ? paceText(left, spent, firstAt) : '';
    });

    _pace = { spent, perDay };
    _paintMoreTokens();
    _paintLow();
    _paintHeadBalance();

    // Your own models and what a reply on each costs you on average, for
    // "That's about". One with no rate per token (pictures) says nothing there.
    const byModel = new Map();
    for (const r of spend) {
      if (!TokenConfig.rateFor(r.model)) continue;
      const m = byModel.get(r.model) || { micros: 0, n: 0 };
      m.micros += Math.abs(Number(r.amount_micros) || 0);
      m.n += 1;
      byModel.set(r.model, m);
    }
    const top = [...byModel.entries()].sort((x, y) => y[1].micros - x[1].micros).slice(0, 2)
      .map(([id, m]) => ({ id, name: _modelName({ model: id }), cost: Math.max(1, Math.round(m.micros / m.n)) }));
    _personal = spend.length >= 5 && perDay > 0 ? { perDay, top } : null;
    const view = document.querySelector('.wallet-wrap');
    const slider = document.getElementById('wallet-slider');
    if (view && slider) _paintBuy(view.parentElement || view, _dollarsAt(slider));
  }

  function _modelName(row) {
    if (!row.model) return 'Other';
    if (typeof ChatImage !== 'undefined' && row.model === ChatImage.MODEL) return ChatImage.LABEL;
    if (TokenConfig.isVoice(row.model)) return 'Voice';
    return typeof LLMConfig !== 'undefined' && LLMConfig.label ? LLMConfig.label(row.model) : row.model;
  }

  // "1,231 tokens (1,156 in · 75 out)" over the models' rows.
  function _tokPair(models) {
    const i = models.reduce((n, m) => n + m.tokensIn, 0), o = models.reduce((n, m) => n + m.tokensOut, 0);
    return `${TokenConfig.formatTokens(i + o)} tokens (${TokenConfig.formatTokens(i)} in · ${TokenConfig.formatTokens(o)} out)`;
  }

  function usageHTML(spend) {
    if (!spend.length) return '<p class="wallet-empty">Nothing spent in the last 30 days.</p>';
    const byModel = new Map();
    let total = 0;
    for (const r of spend) {
      const amt = Math.abs(Number(r.amount_micros) || 0);
      const name = _modelName(r);
      const m = byModel.get(name) || { name, requests: 0, micros: 0, tokensIn: 0, tokensOut: 0, spoken: TokenConfig.isVoice(r.model) ? 0 : null };
      if (m.spoken !== null) m.spoken += Number(r.metadata && r.metadata.chars) || 0;
      m.requests += 1;
      m.micros += amt;
      m.tokensIn += Number(r.tokens_in) || 0;
      m.tokensOut += Number(r.tokens_out) || 0;
      byModel.set(name, m);
      total += amt;
    }
    const models = [...byModel.values()].sort((a, b) => b.micros - a.micros);
    const top = models[0].micros || 1;
    const replies = models.reduce((n, m) => n + (m.spoken === null ? m.requests : 0), 0);
    return `
      <div class="wallet-usage-summary">
        <span class="wallet-usage-total">${_esc(_usd(total))}</span>
        <span class="wallet-usage-total-label">over ${_fmt(replies)} ${replies === 1 ? 'reply' : 'replies'} · ${_esc(_tokPair(models))}</span>
      </div>
      <div class="wallet-usage-list" role="table" aria-label="Spend by model, last ${USAGE_DAYS} days">
        <div class="wallet-usage-row wallet-usage-head" role="row">
          <span role="columnheader">Model</span>
          <span role="columnheader">Replies</span>
          <span class="wallet-usage-tokens" role="columnheader">Tokens</span>
          <span role="columnheader">Cost</span>
        </div>
        ${models.map(m => `
          <div class="wallet-usage-row" role="row">
            <span class="wallet-usage-model" role="cell">
              <span class="wallet-usage-name">${_esc(m.name)}</span>
              <span class="wallet-usage-bar" aria-hidden="true"><span style="width:${Math.max(2, Math.round((m.micros / top) * 100))}%"></span></span>
            </span>
            <span class="wallet-usage-num" role="cell">${_fmt(m.requests)}</span>
            <span class="wallet-usage-num wallet-usage-tokens" role="cell">${m.spoken === null ? `${_esc(TokenConfig.formatTokens(m.tokensIn))} in · ${_esc(TokenConfig.formatTokens(m.tokensOut))} out` : `${_fmt(m.spoken)} characters`}</span>
            <span class="wallet-usage-num" role="cell">${_esc(_usd(m.micros))}</span>
          </div>
        `).join('')}
      </div>
    `;
  }

  function _renderHistory(rows) {
    return rows.length ? `<div class="wallet-tx-list">${rows.map(_historyRow).join('')}</div>` : '<p class="wallet-empty">No purchases yet.</p>';
  }

  function _historyRow(tx) {
    const isRefund = tx.type === 'refund';
    const icon = tx.type === 'bonus' || tx.type === 'conversion' ? 'gift' : isRefund ? 'refresh' : 'credit-card';
    const amt = _usd(Math.abs(Number(tx.amount_micros) || 0));
    const tokens = Number(tx.metadata && tx.metadata.tokens);
    const label = tx.type === 'topup' ? 'Added credit'
      : tx.type === 'bonus' ? 'Bonus credit'
      : tx.type === 'conversion' ? `Your tokens, converted${tokens > 0 ? ` (${_fmt(tokens)} tokens)` : ''}`
      : isRefund ? 'Refund'
      : 'Adjustment';
    const date = new Date(tx.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    const display = (Number(tx.amount_micros) < 0 ? '-' : '+') + amt;
    return `
      <div class="wallet-tx-row">
        <span class="wallet-tx-icon"><svg class="icon" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><use href="#icon-${icon}"/></svg></span>
        <div class="wallet-tx-info">
          <span class="wallet-tx-label">${_esc(label)}</span>
          <span class="wallet-tx-date">${_esc(date)}</span>
        </div>
        <span class="wallet-tx-amount ${Number(tx.amount_micros) < 0 ? 'tx-debit' : 'tx-credit'}">${_esc(display)}</span>
      </div>`;
  }

  function destroy() { _renders++; if (_offBalance) _offBalance(); _summary = null; }

  return { title, render, destroy, paceText, creditLeft, tokensLeft: _moreTokens, loadSpend, usageHTML };
})();
