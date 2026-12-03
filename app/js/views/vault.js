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
    standard: { label: 'Included in Pro', cls: 'tier-standard' },
    claude:   { label: 'Claude add-on',   cls: 'tier-claude'   },
    premium:  { label: 'Premium add-on',  cls: 'tier-premium'  },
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


  /* ── Render ─────────────────────────────────────────────────── */
  function render(el) {
    _el = el;
    const isPro = typeof Subscription !== 'undefined' && Subscription.isPro && Subscription.isPro();
    const userAddons = typeof Subscription !== 'undefined' && Subscription.getAddons ? Subscription.getAddons() : [];
    const enabled = State.get('enabled_models') || _defaultEnabled();

    _drawn = _planKey();

    // The menus' kind goes in the page's header row, level with the
    // sidebar's; drawn on its own (a test), it stays in the page. The token
    // balance and top-ups are the Wallet's.
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    if (slot) slot.innerHTML = _renderKindGroup() + _renderViewBar();

    el.innerHTML = `
      <div class="vault-wrap">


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
              <div class="${_view === 'list' ? 'intg-list-container' : 'mcp-catalog-grid'} vault-model-grid">
                ${_freeModels().map(m => _renderModelCard(m, enabled, true, _view)).join('')}
              </div>
            </div>
            <!-- Standard Pool (Pro plan) -->
            <div class="vault-subsection">
              <h4 class="vault-subsection-title">Standard ${_sectionBadge('standard', isPro, userAddons)}</h4>
              <div class="${_view === 'list' ? 'intg-list-container' : 'mcp-catalog-grid'} vault-model-grid">
                ${_modelsByPool('standard').map(m => _renderModelCard(m, enabled, isPro, _view)).join('')}
              </div>
            </div>
            <!-- Claude Pool (Claude add-on) -->
            <div class="vault-subsection">
              <h4 class="vault-subsection-title">Claude ${_sectionBadge('claude', isPro, userAddons)}</h4>
              <div class="${_view === 'list' ? 'intg-list-container' : 'mcp-catalog-grid'} vault-model-grid">
                ${_modelsByPool('claude').map(m => _renderModelCard(m, enabled, isPro && userAddons.includes('claude'), _view)).join('')}
              </div>
            </div>
            <!-- Premium Pool (Premium add-on) -->
            <div class="vault-subsection">
              <h4 class="vault-subsection-title">Premium ${_sectionBadge('premium', isPro, userAddons)}</h4>
              <div class="${_view === 'list' ? 'intg-list-container' : 'mcp-catalog-grid'} vault-model-grid">
                ${_modelsByPool('premium').map(m => _renderModelCard(m, enabled, isPro && userAddons.includes('premium'), _view)).join('')}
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

  /* ── Section badge (status of pool entitlement) ────────────────── */
  function _sectionBadge(poolId, isPro, addons) {
    const badge = POOL_BADGES[poolId];
    if (!badge) return '';
    const requiredAddon = TokenConfig.requiredAddon(poolId);
    const entitled = isPro && (requiredAddon === null || addons.includes(requiredAddon));
    // What the section needs, in plain words; prices and token allowances
    // are the Wallet's. A plan you don't have reads dashed.
    const cls = entitled ? badge.cls : 'tier-locked';
    return `<span class="vault-section-badge ${cls}">${_esc(badge.label)}</span>`;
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
  /* The header's counts and grid / list switch, as on Connectors. The
     counts follow the kind picker: what this page shows. */
  function _renderViewBar() {
    const btn = (v, label, svg) => `<button class="bp-rarity-btn${_view === v ? ' active' : ''}" data-view="${v}" title="${label}" aria-label="${label}" aria-pressed="${_view === v}">${svg}</button>`;
    return `
      <p class="integrations-stats vault-counts"></p>
      <div class="intg-view-toggle">
        ${btn('grid', 'Grid view', '<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>')}
        ${btn('list', 'List view', '<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>')}
      </div>`;
  }

  function _paintCounts(el, head) {
    const box = head?.querySelector('.vault-counts');
    if (!box) return;
    const shown = [...el.querySelectorAll('.vault-model-card[data-model]')].filter(c => !c.hidden);
    const on = shown.filter(c => c.classList.contains('active')).length;
    const stat = (n, label) => `<span class="intg-stat"><span class="intg-stat-num">${n}</span> ${label}</span>`;
    box.innerHTML = stat(on, 'on') + '<span class="intg-stat-sep" aria-hidden="true">·</span>' + stat(shown.length, shown.length === 1 ? 'model' : 'models');
  }

  function _renderModelCard(model, enabled, available, view = 'grid') {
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
    const open = ModelCatalog.isOpen && ModelCatalog.isOpen(model.id);
    const toggle = `<label class="vault-toggle">
            <input type="checkbox" ${isOn ? 'checked' : ''} ${(isFree || !available) ? 'disabled' : ''} data-model="${model.id}" aria-label="${Utils.escAttr(model.name)}">
            <span class="vault-toggle-slider"></span>
          </label>`;
    if (view === 'list') {
      // A Connectors list row: logo, name, maker, description, cost, docs, switch.
      const mark = icon
        ? `<svg class="intg-list-icon-svg" role="img" aria-label="${Utils.escAttr(model.provider)}"><use href="#icon-${icon}"/></svg>`
        : `<span class="vault-model-mark vault-model-mark--sm" role="img" aria-label="${Utils.escAttr(model.provider)}">${_esc(model.provider)}</span>`;
      return `
      <div class="intg-list-row vault-model-card vault-model-row ${isOn && available ? 'active' : ''} ${tierClass} ${lockedCls}" data-model="${model.id}">
        <div class="intg-list-icon">${mark}</div>
        <span class="intg-list-name vault-model-row-name">${_esc(model.name)}${open ? ' <span class="vault-model-open">Open</span>' : ''}</span>
        <span class="vault-model-row-maker">${_esc(model.provider)}</span>
        <span class="intg-list-desc">${_esc(model.desc)}</span>
        <span class="intg-list-transport vault-model-row-cost">${_esc(weightLabel)}</span>
        ${docs ? `<a class="vault-model-docs" href="${Utils.escAttr(docs)}" target="_blank" rel="noopener noreferrer" aria-label="${Utils.escAttr(model.provider + ' docs for ' + model.name)}">Docs <svg class="icon" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><use href="#icon-external"/></svg></a>` : ''}
        ${toggle}
      </div>`;
    }
    const logo = icon
      ? `<svg class="mcp-catalog-icon-svg" role="img" aria-label="${Utils.escAttr(model.provider)}"><use href="#icon-${icon}"/></svg>`
      : `<span class="vault-model-mark" role="img" aria-label="${Utils.escAttr(model.provider)}">${_esc(model.provider)}</span>`;
    return `
      <div class="mcp-catalog-card vault-model-card ${isOn && available ? 'active' : ''} ${tierClass} ${lockedCls}" data-model="${model.id}">
        <div class="mcp-catalog-top">
          <div class="mcp-catalog-icon">${logo}</div>
          <div class="mcp-catalog-info">
            <span class="mcp-catalog-name vault-model-name" title="${Utils.escAttr(model.name)}">${_esc(model.name)}</span>
            <span class="mcp-catalog-desc vault-model-maker">${_esc(model.provider)}${open ? ' <span class="vault-model-open">Open</span>' : ''}</span>
          </div>
          ${toggle}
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
    _paintCounts(el, typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null);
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
    head?.querySelectorAll('.intg-view-toggle [data-view]').forEach(b => b.addEventListener('click', () => {
      if (_view === b.dataset.view) return;
      _view = b.dataset.view;
      render(el);
    }));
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
        _paintCounts(el, head);

        if (typeof Notify !== 'undefined') {
          Notify.send({
            title: cb.checked ? 'Model Enabled' : 'Model Disabled',
            message: `${model.name} is now ${cb.checked ? 'on' : 'off'} in the chat and Code.`,
            type: 'system',
          });
        }
      });
    });

    // Upsell unlock buttons
    el.querySelectorAll('[id^="vault-upsell-"]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (typeof UpgradeModal !== 'undefined') UpgradeModal.open();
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

  /* The plan loads after the page can open (a reload on #/models): draw
     again when it changes what this page showed. */
  let _el = null, _drawn = '';
  let _view = 'grid'; // grid or list, for this visit to the app
  function _planKey() {
    const sub = typeof Subscription !== 'undefined';
    return JSON.stringify([
      sub && Subscription.isPro ? Subscription.isPro() : false,
      sub && Subscription.getAddons ? Subscription.getAddons() : [],
    ]);
  }
  function _onPlan() {
    if (!_el || !_el.isConnected || !_el.querySelector('.vault-wrap')) return;
    if (_planKey() !== _drawn) render(_el);
  }
  if (typeof document !== 'undefined') document.addEventListener('nice:subscription-change', _onPlan);

  return { title, render, MODEL_CATALOG };
})();
