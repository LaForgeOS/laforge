/* ═══════════════════════════════════════════════════════════════════
   NICE — Vault View (Models)
   AI Model selector. NICE is the LLM provider — users toggle which
   models their agents can use, gated by their plan + add-ons.
     - Free models: always on, no tokens consumed (Gemini 3.5 Flash-Lite)
     - Standard pool: included in Pro
     - Claude pool: requires Claude add-on
     - Premium pool: requires Premium add-on
═══════════════════════════════════════════════════════════════════ */

const VaultView = (() => {
  const title = 'Models';
  const _esc = Utils.esc;

  /* ── Model Catalog ─────────────────────────────────────────────
     SSOT lives in app/js/lib/model-catalog.js so the marketing
     pricing-page generator can require() it from Node. We hold a
     local reference here, and re-export as VaultView.MODEL_CATALOG
     for legacy callers (agent-builder, settings, docs). */
  const MODEL_CATALOG = ModelCatalog.MODEL_CATALOG;

  const POOL_LABELS = { standard: 'Standard', claude: 'Claude', premium: 'Premium' };
  const POOL_BADGES = {
    standard: { label: 'Included in Pro',          cls: 'tier-standard' },
    claude:   { label: 'Claude add-on +$9.99/mo',  cls: 'tier-claude'   },
    premium:  { label: 'Premium add-on +$9.99/mo', cls: 'tier-premium'  },
  };
  const SPEED_BARS = { fastest: '●●●●○', fast: '●●●○○', medium: '●●○○○', slow: '●○○○○' };
  const QUALITY_BARS = { best: '●●●●●', excellent: '●●●●○', good: '●●●○○', basic: '●●○○○' };

  /* ── Pool helpers ─────────────────────────────────────────────── */
  function _modelsByPool(poolId) {
    return MODEL_CATALOG.filter(m => TokenConfig.poolFor(m.id) === poolId);
  }

  function _freeModels() {
    return MODEL_CATALOG.filter(m => TokenConfig.isFreeModel(m.id));
  }

  /** Returns { remaining, allowance, used, purchased } for a pool. */
  function _poolStats(pools, poolId) {
    const p = pools?.[poolId] || { allowance: 0, used: 0, purchased: 0 };
    const allowanceLeft = Math.max(0, (p.allowance || 0) - (p.used || 0));
    return {
      allowanceLeft,
      allowance: p.allowance || 0,
      used: p.used || 0,
      purchased: p.purchased || 0,
      total: allowanceLeft + (p.purchased || 0),
    };
  }

  /* ── Render ─────────────────────────────────────────────────── */
  function render(el) {
    _el = el;
    const balance = State.get('token_balance') || {};
    const pools = balance.pools || {};
    const isPro = typeof Subscription !== 'undefined' && Subscription.isPro && Subscription.isPro();
    const userAddons = typeof Subscription !== 'undefined' && Subscription.getAddons ? Subscription.getAddons() : [];
    const enabled = State.get('enabled_models') || _defaultEnabled();

    _drawn = _planKey();

    // The menus' kind and the balance go in the page's header row, level
    // with the sidebar's; drawn on their own (a test), they stay in the page.
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    if (slot) slot.innerHTML = _renderKindGroup() + _renderHeadBalance(pools, isPro, userAddons);

    el.innerHTML = `
      <div class="vault-wrap">

        ${slot ? '' : _renderBalanceBars(pools, isPro, userAddons)}

        ${typeof OwnKeys !== 'undefined' && OwnKeys.available() ? `
        <!-- Models on the user's own keys (desktop app) -->
        <div class="vault-section">
          <div class="vault-section-hdr">
            <h3 class="vault-section-title">Your own API keys</h3>
            <button class="btn btn-sm" id="vault-own-keys">API keys</button>
          </div>
          <p class="vault-stacks-intro">Use models on your own provider keys in the desktop app. The provider bills you, not La Forge. Switch on the ones you want in API keys: they join the model menus in the chat and in Code.</p>
        </div>` : ''}

        ${slot ? '' : _renderKindPicker()}

        <!-- La Forge's models, by plan -->
        <div class="vault-section">
          <div class="vault-advanced-body">
            <!-- Free Tier (always available) -->
            <div class="vault-subsection">
              <h4 class="vault-subsection-title">Free</h4>
              <div class="mcp-catalog-grid vault-model-grid">
                ${_freeModels().map(m => _renderModelCard(m, enabled, true)).join('')}
              </div>
            </div>
            <!-- Standard Pool (Pro plan) -->
            <div class="vault-subsection">
              <h4 class="vault-subsection-title">Standard ${_sectionBadge('standard', isPro, userAddons)}</h4>
              <div class="mcp-catalog-grid vault-model-grid">
                ${_modelsByPool('standard').map(m => _renderModelCard(m, enabled, isPro)).join('')}
              </div>
            </div>
            <!-- Claude Pool (Claude add-on) -->
            <div class="vault-subsection">
              <h4 class="vault-subsection-title">Claude ${_sectionBadge('claude', isPro, userAddons)}</h4>
              <div class="mcp-catalog-grid vault-model-grid">
                ${_modelsByPool('claude').map(m => _renderModelCard(m, enabled, isPro && userAddons.includes('claude'))).join('')}
              </div>
            </div>
            <!-- Premium Pool (Premium add-on) -->
            <div class="vault-subsection">
              <h4 class="vault-subsection-title">Premium ${_sectionBadge('premium', isPro, userAddons)}</h4>
              <div class="mcp-catalog-grid vault-model-grid">
                ${_modelsByPool('premium').map(m => _renderModelCard(m, enabled, isPro && userAddons.includes('premium'))).join('')}
              </div>
            </div>
          </div>
        </div>

        <!-- Stats footer -->
        <div class="vault-stats">
          <div class="vault-stat">
            <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-cpu"/></svg>
            <span class="vault-stat-num">${MODEL_CATALOG.length}</span>
            <span class="vault-stat-label">Models in catalog</span>
          </div>
        </div>
      </div>
    `;

    _bindEvents(el);
  }

  /* ── Which models the menus show (LLMConfig.kind) ────────────── */
  const KIND_CHOICES = [
    { value: 'all', label: 'All' },
    { value: 'open', label: 'Open-weight' },
    { value: 'closed', label: 'Closed' },
  ];
  const KIND_HELP = 'Open-weight models have published weights, so anyone can run them; closed ones run only on their maker\'s servers. This picks which kind this page and the chat and Code menus show. A chat keeps the model it already has.';

  function _renderKindGroup() {
    if (typeof LLMConfig === 'undefined' || !LLMConfig.kind) return '';
    const k = LLMConfig.kind();
    return `
            <div class="vault-kind" role="group" aria-label="Which models to show" title="${Utils.escAttr(KIND_HELP)}">
              ${KIND_CHOICES.map(c => `<button type="button" data-kind="${c.value}" aria-pressed="${c.value === k}">${_esc(c.label)}</button>`).join('')}
            </div>`;
  }

  function _renderKindPicker() {
    const group = _renderKindGroup();
    if (!group) return '';
    return `
        <div class="vault-section">
          <div class="vault-section-hdr">
            <h3 class="vault-section-title">Show in model menus</h3>
            ${group}
          </div>
          <p class="vault-stacks-intro">${_esc(KIND_HELP)}</p>
        </div>`;
  }

  /* ── Balance bars ─────────────────────────────────────────────── */
  function _renderBalanceBars(pools, isPro, userAddons) {
    if (!isPro) {
      return `
        <div class="vault-balance-bar">
          <div class="vault-balance-info">
            <span class="vault-balance-label">Free plan</span>
            <span class="vault-balance-num">Gemini 3.5 Flash-Lite only</span>
          </div>
          <div class="vault-balance-actions">
            <button class="btn btn-sm btn-primary" id="vault-upgrade">Upgrade to Pro</button>
          </div>
        </div>
      `;
    }

    const bars = [];
    bars.push(_oneBalanceBar('standard', _poolStats(pools, 'standard'), 'Standard'));
    if (userAddons.includes('claude'))  bars.push(_oneBalanceBar('claude',  _poolStats(pools, 'claude'),  'Claude'));
    if (userAddons.includes('premium')) bars.push(_oneBalanceBar('premium', _poolStats(pools, 'premium'), 'Premium'));
    return bars.join('');
  }

  /* The header row's compact balance: each pool's tokens left (the split
     between allowance and purchases on hover) and one Buy more, since every
     pool's top-up is on the Wallet page. */
  function _renderHeadBalance(pools, isPro, userAddons) {
    if (!isPro) {
      return `
        <div class="vault-head-balance">
          <span class="vault-head-pool"><span class="vault-head-label">Free plan</span> Gemini 3.5 Flash-Lite only</span>
          <button class="btn btn-sm btn-primary" id="vault-upgrade">Upgrade to Pro</button>
        </div>`;
    }
    const shown = [['standard', 'Standard']];
    if (userAddons.includes('claude'))  shown.push(['claude', 'Claude']);
    if (userAddons.includes('premium')) shown.push(['premium', 'Premium']);
    const items = shown.map(([id, label]) => {
      const s = _poolStats(pools, id);
      const tip = `${s.allowanceLeft.toLocaleString()} allowance + ${s.purchased.toLocaleString()} purchased`;
      return `<span class="vault-head-pool" title="${Utils.escAttr(tip)}"><span class="vault-head-label">${_esc(label)} tokens</span> <span class="vault-head-num">${s.total.toLocaleString()}</span></span>`;
    }).join('<span class="vault-head-sep" aria-hidden="true">·</span>');
    return `
      <div class="vault-head-balance">
        ${items}
        <button class="btn btn-sm" data-buy-pool="standard">Buy more</button>
      </div>`;
  }

  function _oneBalanceBar(poolId, stats, label) {
    return `
      <div class="vault-balance-bar">
        <div class="vault-balance-info">
          <span class="vault-balance-label">${_esc(label)} tokens</span>
          <span class="vault-balance-num">${stats.total.toLocaleString()}</span>
          <span class="vault-balance-sub">${stats.allowanceLeft.toLocaleString()} allowance + ${stats.purchased.toLocaleString()} purchased</span>
        </div>
        <div class="vault-balance-actions">
          <button class="btn btn-sm" data-buy-pool="${poolId}">Buy more</button>
        </div>
      </div>
    `;
  }

  /* ── Section badge (status of pool entitlement) ────────────────── */
  function _sectionBadge(poolId, isPro, addons) {
    const badge = POOL_BADGES[poolId];
    if (!badge) return '';
    const requiredAddon = TokenConfig.requiredAddon(poolId);
    const entitled = isPro && (requiredAddon === null || addons.includes(requiredAddon));
    const cls = entitled ? badge.cls : 'tier-locked';
    const label = entitled ? `Active — ${TokenConfig.monthlyAllowance(poolId)} tokens/mo` : badge.label;
    return `<span class="vault-section-badge ${cls}">${_esc(label)}</span>`;
  }

  /* ── Upsell banner shown under a locked section ────────────────── */
  function _upsellBanner(name, copy) {
    return `
      <div class="vault-upsell">
        <span class="vault-upsell-icon">🔒</span>
        <p class="vault-upsell-copy">${_esc(copy)}</p>
        <button class="btn btn-sm btn-primary" id="vault-upsell-${_esc(name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}">Unlock</button>
      </div>
    `;
  }

  /* ── Model Card ─────────────────────────────────────────────── */
  function _renderModelCard(model, enabled, available) {
    const isFree = TokenConfig.isFreeModel(model.id);
    const pool = TokenConfig.poolFor(model.id);
    const weight = TokenConfig.weightFor(model.id);
    const isOn = !!enabled[model.id] || isFree;
    const lockedCls = available ? '' : 'vault-model-locked';
    const tierClass = isFree ? 'tier-free' : `tier-${pool}`;
    const weightLabel = isFree ? 'Free' : weight === 1 ? '1 token/msg' : `${weight} tokens/msg`;

    // The Connectors card (mcp-catalog-*), so the two pages match in every
    // theme: the maker's logo, the name over a short line, a footer.
    const icon = ModelCatalog.providerIcon ? ModelCatalog.providerIcon(model.provider) : null;
    const docs = ModelCatalog.docsUrl ? ModelCatalog.docsUrl(model.id) : null;
    const logo = icon
      ? `<svg class="mcp-catalog-icon-svg" role="img" aria-label="${Utils.escAttr(model.provider)}"><use href="#icon-${icon}"/></svg>`
      : `<span class="vault-model-mark" role="img" aria-label="${Utils.escAttr(model.provider)}">${_esc(model.provider)}</span>`;
    return `
      <div class="mcp-catalog-card vault-model-card ${isOn && available ? 'active' : ''} ${tierClass} ${lockedCls}" data-model="${model.id}">
        <div class="mcp-catalog-top">
          <div class="mcp-catalog-icon">${logo}</div>
          <div class="mcp-catalog-info">
            <span class="mcp-catalog-name vault-model-name" title="${Utils.escAttr(model.name)}">${_esc(model.name)}</span>
            <span class="mcp-catalog-desc vault-model-maker">${_esc(model.provider)}${ModelCatalog.isOpen && ModelCatalog.isOpen(model.id) ? ' <span class="vault-model-open">Open</span>' : ''}</span>
          </div>
          <label class="vault-toggle">
            <input type="checkbox" ${isOn ? 'checked' : ''} ${(isFree || !available) ? 'disabled' : ''} data-model="${model.id}" aria-label="${Utils.escAttr(model.name)}">
            <span class="vault-toggle-slider"></span>
          </label>
        </div>
        <p class="vault-model-desc">${_esc(model.desc)}</p>
        <div class="mcp-catalog-tools" aria-label="What it can read">
          ${_inputs(model).map(t => `<span class="mcp-tool-pill">${_esc(t)}</span>`).join('')}
        </div>
        <div class="vault-model-bars">
          <span class="vault-model-bar"><span class="vault-model-bar-label">Speed</span> <span class="vault-model-speed">${SPEED_BARS[model.speed] || ''}</span></span>
          <span class="vault-model-bar"><span class="vault-model-bar-label">Quality</span> <span class="vault-model-quality">${QUALITY_BARS[model.quality] || ''}</span></span>
        </div>
        <div class="mcp-catalog-footer">
          <span class="mcp-catalog-transport">${_esc(weightLabel)}</span>
          ${docs ? `<a class="vault-model-docs" href="${Utils.escAttr(docs)}" target="_blank" rel="noopener noreferrer">${_esc(model.provider)} docs <svg class="icon" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><use href="#icon-external"/></svg></a>` : ''}
        </div>
      </div>
    `;
  }

  /* What a model takes in, from the catalog's capability flags (the same
     ones the prompt's attachment check reads). */
  function _inputs(model) {
    return ['Text',
      model.vision && 'Images', model.pdf && 'PDFs', model.audio && 'Audio', model.video && 'Video',
      model.search && 'Web search'].filter(Boolean);
  }

  /* The picker filters this page too: only the kind of model it shows in
     the menus, and a plan section with none of that kind goes. */
  function _filterCards(el) {
    if (typeof LLMConfig === 'undefined' || !LLMConfig.fitsKind) return;
    el.querySelectorAll('.vault-model-card[data-model]').forEach(card => {
      card.hidden = !LLMConfig.fitsKind(card.dataset.model);
    });
    el.querySelectorAll('.vault-subsection').forEach(sec => {
      sec.hidden = !sec.querySelector('.vault-model-card:not([hidden])');
    });
  }

  /* ── Events ─────────────────────────────────────────────────── */
  function _bindEvents(el) {
    const head = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    const kindBox = el.querySelector('.vault-kind') || head?.querySelector('.vault-kind');
    if (kindBox) {
      const paint = () => {
        kindBox.querySelectorAll('[data-kind]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === LLMConfig.kind())));
        _filterCards(el);
      };
      kindBox.addEventListener('click', (e) => {
        const b = e.target.closest('[data-kind]');
        if (b) LLMConfig.setKind(b.dataset.kind);
      });
      // Set here, in the chat's menu or in another tab; the listener goes
      // once this page is gone.
      const onKind = () => { if (!kindBox.isConnected) { document.removeEventListener(LLMConfig.KIND_EVENT, onKind); return; } paint(); };
      document.addEventListener(LLMConfig.KIND_EVENT, onKind);
    }
    _filterCards(el);
    const ownKeys = el.querySelector('#vault-own-keys');
    if (ownKeys) ownKeys.addEventListener('click', () => { OwnKeys.load(); OwnKeys.openKeys(ownKeys); });
    el.querySelectorAll('.vault-toggle input[type="checkbox"]').forEach(cb => {
      cb.addEventListener('change', () => {
        const modelId = cb.dataset.model;
        const model = MODEL_CATALOG.find(m => m.id === modelId);
        if (!model || TokenConfig.isFreeModel(modelId)) return;

        const enabled = State.get('enabled_models') || _defaultEnabled();
        enabled[modelId] = cb.checked;
        State.set('enabled_models', enabled);
        try { localStorage.setItem(Utils.KEYS.enabledModels, JSON.stringify(enabled)); } catch {}

        const card = cb.closest('.vault-model-card');
        if (card) card.classList.toggle('active', cb.checked);

        if (typeof Notify !== 'undefined') {
          Notify.send({
            title: cb.checked ? 'Model Enabled' : 'Model Disabled',
            message: `${model.name} is now ${cb.checked ? 'on' : 'off'} in the chat and Code.`,
            type: 'system',
          });
        }
      });
    });

    // Upgrade-to-Pro CTA (visible to free users)
    const upgradeBtn = el.querySelector('#vault-upgrade') || head?.querySelector('#vault-upgrade');
    if (upgradeBtn) {
      upgradeBtn.addEventListener('click', () => {
        if (typeof UpgradeModal !== 'undefined') UpgradeModal.open();
      });
    }

    // Upsell unlock buttons
    el.querySelectorAll('[id^="vault-upsell-"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (typeof UpgradeModal !== 'undefined') UpgradeModal.open();
      });
    });

    // Buy-more buttons (deep-link to wallet with pool query)
    [...el.querySelectorAll('[data-buy-pool]'), ...(head ? head.querySelectorAll('[data-buy-pool]') : [])].forEach(btn => {
      btn.addEventListener('click', () => {
        if (typeof Router !== 'undefined') {
          Router.navigate('/wallet');
        }
      });
    });
  }

  /* ── Defaults ───────────────────────────────────────────────── */
  function _defaultEnabled() {
    try {
      const saved = JSON.parse(localStorage.getItem(Utils.KEYS.enabledModels) || 'null');
      if (saved) return saved;
    } catch { /* ignore */ }

    // No saved toggles — defer to the TokenConfig SSOT (free models on,
    // everything else off). Single source of truth shared with the boot
    // hydration in nice.js so the two never diverge.
    return TokenConfig.defaultEnabledModels();
  }

  /* The plan and the balance load after the page can open (a reload on
     #/models): draw again when either changes what this page showed. */
  let _el = null, _drawn = '';
  function _planKey() {
    const sub = typeof Subscription !== 'undefined';
    return JSON.stringify([
      sub && Subscription.isPro ? Subscription.isPro() : false,
      sub && Subscription.getAddons ? Subscription.getAddons() : [],
      (typeof State !== 'undefined' && State.get('token_balance')?.pools) || null,
    ]);
  }
  function _onPlan() {
    if (!_el || !_el.isConnected || !_el.querySelector('.vault-wrap')) return;
    if (_planKey() !== _drawn) render(_el);
  }
  if (typeof document !== 'undefined') document.addEventListener('nice:subscription-change', _onPlan);
  if (typeof State !== 'undefined' && State.on) State.on('token_balance', _onPlan);

  return { title, render, MODEL_CATALOG };
})();
