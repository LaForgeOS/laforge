/* ═══════════════════════════════════════════════════════════════════
   NICE — Vault View (Models)
   AI Model selector. LaForge hosts the models; users toggle which ones
   the chat, Code and agents offer.
     - Free models: always on, free
     - Paid models: each reply costs the tokens it uses, from the one
       balance in dollars (added on Credit); anyone signed in can switch them on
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

  const SPEED_BARS = { fastest: '●●●●○', fast: '●●●○○', medium: '●●○○○', slow: '●○○○○' };
  const QUALITY_BARS = { best: '●●●●●', excellent: '●●●●○', good: '●●●○○', basic: '●●○○○' };
  // The dots, and for a screen reader how many of them are full.
  const _bars = (dots) => dots ? `<span aria-hidden="true">${dots}</span><span class="sr-only">${dots.replace(/○/g, '').length} of ${dots.length}</span>` : '';

  /* ── Pool helpers ─────────────────────────────────────────────── */

  function _freeModels() {
    return MODEL_CATALOG.filter(m => TokenConfig.isFreeModel(m.id));
  }

  // The models that draw on the balance, cheapest first.
  function _paidModels() {
    return MODEL_CATALOG.filter(m => !TokenConfig.isFreeModel(m.id))
      .sort((a, b) => TokenConfig.shortMessageMicros(a.id) - TokenConfig.shortMessageMicros(b.id));
  }


  /* ── Render ─────────────────────────────────────────────────── */
  // Whether this page is still the one on screen. The router draws every
  // page into the same element, so "is it attached" is always yes; a save
  // that finished after the user left would draw Models over their page.
  const _showing = (el) => el === _el && !!el.querySelector('.vault-wrap');

  function render(el) {
    // A new visit (not a redraw) opens no key field.
    const visit = el !== _el || !el.querySelector('.vault-wrap');
    _el = el;
    if (visit) { _pasteFor = null; State.onScoped?.('enabled_models', _paintSwitches); }
    // Paid models run on the token balance: anyone signed in can switch
    // them on, and each message draws its price (nice-ai checks).
    const signedIn = !!(typeof State !== 'undefined' && State.get('user'));
    const canBuy = typeof Subscription === 'undefined' || !Subscription.canBuy || Subscription.canBuy();
    const enabled = State.get('enabled_models') || _defaultEnabled();

    _drawn = _signedIn();

    // The menus' kind goes in the page's header row, level with the
    // sidebar's; drawn on its own (a test), it stays in the page. The token
    // balance and top-ups are the Wallet's.
    const slot = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    // Keys has no cards to count or lay out.
    if (slot) slot.innerHTML = _renderKindGroup() + (_keysView() ? '' : _renderViewBar());

    el.innerHTML = `
      <div class="vault-wrap">



        ${slot ? '' : _renderKindPicker()}

        ${_keysView() ? _renderKeysView() : `
        <!-- LaForge's models, by plan -->
        <div class="vault-section">
          <div class="vault-advanced-body">
            <!-- Free Tier (always available) -->
            <div class="vault-subsection">
              <h4 class="vault-subsection-title" aria-level="2">Free</h4>
              <div class="${_view === 'list' ? 'intg-list-container' : 'mcp-catalog-grid'} vault-model-grid">
                ${_freeModels().map(m => _renderModelCard(m, enabled, true, _view)).join('')}
              </div>
            </div>
            <!-- Paid: one token balance, cheapest first -->
            <div class="vault-subsection">
              <div class="vault-paid-heading">
                <h4 class="vault-subsection-title" aria-level="2">Paid</h4>
                <button type="button" class="vault-credit-info" aria-label="How credit works" title="How credit works" aria-expanded="false" aria-controls="vault-credit-details">
                  <svg class="icon" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><use href="#icon-info"/></svg>
                </button>
                ${signedIn && canBuy ? '<a href="#/billing">Add credit</a>' : ''}
              </div>
              <p class="vault-subsection-note" id="vault-credit-details" hidden>${signedIn ? '' : 'Sign in to switch on paid models. '}When you use LaForge credit, you pay for tokens at the rates on each card. Chat history and files count as input. Thinking counts as output. To see token usage, select the arrow above a reply or Details on a phone.</p>
              <div class="${_view === 'list' ? 'intg-list-container' : 'mcp-catalog-grid'} vault-model-grid">
                ${_paidModels().map(m => _renderModelCard(m, enabled, signedIn, _view)).join('')}
              </div>
            </div>
          </div>
        </div>

        ${_renderOwnSection()}`}

      </div>
    `;

    _bindEvents(el);
    _keychainHint(el);
    // The key lists say which cards can pay with a key: draw again once
    // they are in (a no-op when already loaded).
    if (_hasOwnKeys()) OwnKeys.load(); // cached once loaded; a list that failed is asked for again, paced
  }

  /* ── Paying with the user's own key (desktop app, OwnKeys) ───── */
  const _hasOwnKeys = () => typeof OwnKeys !== 'undefined' && OwnKeys.available();
  // A field still as it was drawn is not one being typed in: the Add server
  // form opens with its preset's name and address already filled.
  const _typingKey = () => !!(_el && [..._el.querySelectorAll('.vault-key-form input, .vault-server-form input, .vault-server-form select')].some(i => (i.tagName === 'INPUT' && i.value !== i.defaultValue) || i === document.activeElement));

  /* Under a card's switch: in the desktop app with a key for its maker,
     "Pay with" LaForge tokens or that key; on the website, where keys
     can't be kept, a pointer to the desktop app. Nothing for a model with
     no twin on its maker's API. */
  function _payHTML(model) {
    if (typeof OwnKeys === 'undefined' || !ModelCatalog.ownTwin || !ModelCatalog.ownTwin(model.id)) return '';
    const maker = OwnKeys.twinMaker(model.id);
    if (!_hasOwnKeys()) return `<p class="vault-pay-note">Use your own ${_esc(maker)} key in the desktop app</p>`;
    const provider = ModelCatalog.ownTwin(model.id).provider;
    const hasKey = OwnKeys.providerList().some(p => p.id === provider && p.hasKey);
    // Until the desktop app says which keys it has, nothing to offer yet;
    // nor for a maker whose key's models are still being read. The lists
    // come in one by one, so a card does not wait on some other server.
    if (!OwnKeys.checked() && (!OwnKeys.providerList().length || (hasKey && !OwnKeys.groups().has(provider)))) return '';
    const blocked = OwnKeys.blocked(model.id);
    // A key that doesn't list this model: nothing to pay with here.
    if (hasKey && !OwnKeys.twin(model.id) && !blocked) return '';
    // No key yet: "My key" opens a field for one, in this card.
    const asking = !hasKey && _pasteFor === model.id;
    const key = OwnKeys.payWith(model.id) === 'key' || asking;
    const btn = (how, label) => `<button type="button" data-pay="${how}" aria-pressed="${(how === 'key') === key}"${how === 'key' && !hasKey ? ` data-pay-ask="${Utils.escAttr(provider)}"` : ''}>${_esc(label)}</button>`;
    return `<div class="vault-pay-row">
          <span class="vault-pay-label" id="vault-pay-${Utils.escAttr(model.id)}">Pay with</span>
          <div class="vault-pay" role="group" aria-labelledby="vault-pay-${Utils.escAttr(model.id)}" data-pay-model="${Utils.escAttr(model.id)}">
            ${btn('tokens', 'LaForge credit')}${btn('key', 'My ' + maker + ' key')}
          </div>
        </div>
        ${asking ? _keyFormHTML(provider, maker, model.id)
          : blocked ? `<p class="vault-pay-note vault-pay-blocked"><span class="status-dot dot-r" aria-hidden="true"></span>${_esc(OwnKeys.unavailable(model.id))}</p>`
          : ''}`;
  }

  /* ── Keys (desktop app) ──
     A key is pasted into a card (when "My key" is picked and the maker has
     none) or into Models › Keys. The field is a password field that never
     autofills; its value goes to OwnKeys.saveKey (the desktop app checks
     and keeps it) and is cleared. Nothing else holds it. */
  let _pasteFor = null;   // the model whose card shows a key field
  const _keysView = () => !!(_hasOwnKeys() && typeof Router !== 'undefined' && Router.hashQuery && Router.hashQuery().show === 'keys');

  // An OS prompt can be behind the app. A slow model server looks the same
  // from here, so offer a hint without declaring a failure or repeating a save.
  let _hintTimer;
  function _keychainHint(el) {
    if (window.NiceDesktop?.platform !== 'darwin' || !_showing(el)) return;
    const root = el.querySelector('.vault-wrap');
    const saving = [...root.querySelectorAll('input[name="key"]:disabled')].find(input => input.value.trim())?.form;
    const reading = _keysView() && OwnKeys.providerList().some(p =>
      (p.custom ? p.keyed : p.hasKey) && OwnKeys.reading(p.id));
    const host = saving || (reading ? root : null);
    const old = root.querySelector('.vault-keychain-hint');
    if (old && old.parentNode === host) return;
    clearTimeout(_hintTimer);
    old?.remove();
    if (!host) return;
    const hint = document.createElement('div');
    hint.className = 'vault-keychain-hint sr-only';
    hint.setAttribute('role', 'status');
    if (saving) host.append(hint);
    else host.prepend(hint);
    _hintTimer = setTimeout(() => {
      if (!hint.isConnected || !_showing(el)) return;
      hint.classList.replace('sr-only', 'vault-subsection-note');
      hint.textContent = 'Look for a Keychain prompt behind LaForge. Check the app and item before allowing access. Enter your Mac password only in the macOS prompt.';
    }, 4000);
  }

  function _keyFormHTML(provider, label, modelId) {
    const id = 'vault-key-' + Utils.escAttr(provider) + (modelId ? '-' + Utils.escAttr(modelId) : '');
    return `<form class="vault-key-form" data-provider="${Utils.escAttr(provider)}"${modelId ? ` data-for-model="${Utils.escAttr(modelId)}"` : ''}>
          <label class="vault-key-label${modelId ? '' : ' sr-only'}" for="${id}">Your ${_esc(label)} API key</label>
          <div class="vault-key-line">
            <input type="password" id="${id}" name="key" autocomplete="new-password" spellcheck="false" placeholder="Paste your ${Utils.escAttr(label)} key">
            <button type="submit" class="btn btn-sm">Save</button>
            ${modelId ? '<button type="button" class="btn btn-sm" data-key-cancel>Cancel</button>' : ''}
          </div>
          <p class="vault-key-err" role="alert"></p>
        </form>`;
  }

  /* Models › Keys: each maker the desktop app supports, its key's state,
     and a field for one it hasn't got. */
  /* Servers the user adds: one on this computer (Ollama, LM Studio,
     llama.cpp), on their network, or any cloud service that speaks
     OpenAI's API. A preset fills the name and address. */
  const SERVER_PRESETS = [
    { id: 'ollama', label: 'Ollama', base: 'http://localhost:11434/v1' },
    { id: 'lmstudio', label: 'LM Studio', base: 'http://localhost:1234/v1' },
    { id: 'llamacpp', label: 'llama.cpp', base: 'http://localhost:8080/v1' },
    { id: 'other', label: 'Other', base: '' },
  ];

  /* Reads the lists again (OwnKeys.load(true)). On every server, since a
     model pulled or loaded there after the app opened shows only once its
     list is read again; and on anything whose list failed (a server that
     was not running yet, no network when the app opened), where it reads
     "Try again". */
  const _refreshBtn = (p, failed, what) => `<button type="button" class="btn btn-sm" data-key-refresh="${Utils.escAttr(p.id)}" aria-label="${Utils.escAttr(failed ? 'Try ' + what + ' again' : 'Refresh the models of ' + p.label)}">${failed ? 'Try again' : 'Refresh'}</button>`;

  /* Under the list, a line says a server's models come on in the chat when
     it is added (OwnKeys.addEndpoint), and where to switch them off or on. */
  // "2 models", or "1,000 of 1,234 models" for a server that lists more
  // than the app keeps; when an older desktop app cut the list without
  // saying how long it was, "1,000 models (the first 1,000 the server lists)".
  function _modelCount(g) {
    const n = g.models.length;
    const num = (x) => Number(x).toLocaleString('en-US');
    if (g.total > n) return `${num(n)} of ${num(g.total)} models`;
    if (g.capped) return `${num(n)} models (the first ${num(n)} the server lists)`;
    return `${num(n)} ${n === 1 ? 'model' : 'models'}`;
  }
  function _renderServers() {
    if (!OwnKeys.canAddEndpoints || !OwnKeys.canAddEndpoints()) return '';
    const servers = OwnKeys.providerList().filter(p => p.custom);
    const rows = servers.map(p => {
      const g = OwnKeys.groups().get(p.id);
      const status = g && g.error ? `<span class="status-dot dot-r" aria-hidden="true"></span>${_esc(g.error)}`
        : g ? `<span class="status-dot dot-g" aria-hidden="true"></span>${_modelCount(g)}${p.keyed ? ' · key saved' : ''}`
        : 'Checking…';   // its list has not come back yet
      return `
          <div class="vault-key-row" data-provider="${Utils.escAttr(p.id)}">
            <div class="vault-key-hd">
              <span class="vault-key-name vault-server-name">${_esc(p.label)}<span class="vault-server-base">${_esc(p.base)}</span></span>
              <span class="vault-key-status">${status}</span>
              ${_refreshBtn(p, !!(g && g.error), p.label)}
              <button type="button" class="btn btn-sm" data-key-remove="${Utils.escAttr(p.id)}" aria-label="${Utils.escAttr('Remove ' + p.label)}">Remove</button>
            </div>
          </div>`;
    }).join('');
    const first = SERVER_PRESETS[0];
    return `
        <div class="vault-section">
          <div class="vault-section-hdr"><h3 class="vault-section-title" aria-level="2">Your own servers</h3></div>
          <p class="vault-stacks-intro">Run models on this computer with Ollama, LM Studio or llama.cpp, or connect any server that speaks OpenAI's API, on your network or in the cloud. Requests go straight from this computer to the server. Nothing passes through LaForge, and there is nothing to pay us.</p>
          ${rows ? `<div class="vault-key-list">${rows}</div>
          <p class="vault-subsection-note">A server's models are switched on in the chat when you add it. To switch any off or on, go to the bottom of the <a href="#/models">Models page</a>, under "From your keys and servers". Code lists them all.</p>
          <p class="vault-subsection-note vault-server-added" role="status"></p>` : ''}
          <form class="vault-server-form" novalidate>
            <div class="vault-server-grid">
              <label class="vault-key-label" for="vault-server-kind">Server</label>
              <select id="vault-server-kind" name="kind">
                ${SERVER_PRESETS.map(x => `<option value="${x.id}">${_esc(x.label)}</option>`).join('')}
              </select>
              <label class="vault-key-label" for="vault-server-label">Name</label>
              <input type="text" id="vault-server-label" name="label" maxlength="60" autocomplete="off" spellcheck="false" value="${Utils.escAttr(first.label)}">
              <label class="vault-key-label" for="vault-server-base">Address</label>
              <input type="text" id="vault-server-base" name="base" maxlength="500" autocomplete="off" spellcheck="false" inputmode="url" value="${Utils.escAttr(first.base)}" placeholder="https://api.example.com/v1">
              <label class="vault-key-label" for="vault-server-key">Key, if it needs one</label>
              <input type="password" id="vault-server-key" name="key" autocomplete="new-password" spellcheck="false" placeholder="Leave empty for a server on this computer">
            </div>
            <div class="vault-key-line">
              <button type="submit" class="btn btn-sm">Add server</button>
            </div>
            <p class="vault-key-err" role="alert"></p>
          </form>
        </div>`;
  }

  function _renderKeysView() {
    const rows = OwnKeys.providerList().filter(p => !p.custom).map(p => {
      const g = OwnKeys.groups().get(p.id);
      const status = !p.hasKey ? ''
        : g && g.error ? `<span class="status-dot dot-r" aria-hidden="true"></span>${_esc(g.error)}`
        : `<span class="status-dot dot-g" aria-hidden="true"></span>Key saved · ${g ? `${g.models.length} ${g.models.length === 1 ? 'model' : 'models'}` : 'Checking…'}`;
      return `
          <div class="vault-key-row" data-provider="${Utils.escAttr(p.id)}">
            <div class="vault-key-hd">
              <span class="vault-key-name">${_esc(p.label)}</span>
              ${p.hasKey ? `<span class="vault-key-status">${status}</span>
              ${g && g.error ? _refreshBtn(p, true, 'your ' + p.label + ' key') : ''}
              <button type="button" class="btn btn-sm" data-key-remove="${Utils.escAttr(p.id)}" aria-label="${Utils.escAttr('Remove your ' + p.label + ' key')}">Remove</button>` : ''}
            </div>
            ${p.hasKey ? '' : _keyFormHTML(p.id, p.label, null)}
          </div>`;
    }).join('');
    // The rows are drawn as soon as the desktop app names the keys and
    // servers; each one's models follow as its list arrives, so a server
    // that does not answer leaves the rest of the page in reach.
    const known = OwnKeys.checked() || OwnKeys.providerList().length > 0;
    return `
        ${known ? _renderServers() : ''}
        <div class="vault-section">
          <div class="vault-section-hdr"><h3 class="vault-section-title" aria-level="2">Your API keys</h3></div>
          <p class="vault-stacks-intro">Use a model on your own account with its maker: the maker bills you, not LaForge. Each key is checked with its maker, kept encrypted on this computer and sent only to that maker. On a model's card, "Pay with" picks your key or LaForge credit.</p>
          ${!known ? '<p class="vault-subsection-note">Reading your keys…</p>'
            : rows ? `<div class="vault-key-list">${rows}</div>`
            : '<p class="vault-subsection-note"><span class="status-dot dot-r" aria-hidden="true"></span> The desktop app didn\'t say which keys it has. Reload the page to try again.</p>'}
        </div>`;
  }

  /* The models the user's keys unlock that LaForge doesn't list (a key's
     models that are no LaForge model's twin), each with its switch for
     the chat's menu (OwnKeys.setOn; Code's menu lists them all). Desktop
     app only. */
  /* On Models › Keys, draws each row's state again (its models or error,
     and its buttons) and leaves every field as it is, so nothing typed is
     lost. False when the rows themselves changed (a key or server added
     or removed), which takes the whole page. */
  function _repaintKeys(el) {
    if (!_keysView()) return false;
    const fresh = document.createElement('div');
    fresh.innerHTML = _renderKeysView();
    const rowsOf = (root) => [...root.querySelectorAll('.vault-key-row')];
    const now = rowsOf(el), next = rowsOf(fresh);
    const same = now.length > 0 && now.length === next.length && now.every((r, i) => r.dataset.provider === next[i].dataset.provider
      && !!r.querySelector('.vault-key-form') === !!next[i].querySelector('.vault-key-form'));
    if (!same) return false;
    // The keyboard stays on the row's button it was on.
    const at = document.activeElement;
    const held = at && at.closest && el.contains(at) && at.closest('.vault-key-hd');
    const heldAttr = held && (at.hasAttribute('data-key-remove') ? 'data-key-remove' : 'data-key-refresh');
    now.forEach((r, i) => {
      const hd = next[i].querySelector('.vault-key-hd');
      const old = r.querySelector('.vault-key-hd');
      // A list being read again has nothing new to show yet: its row stays
      // as it is, with "Checking…" on the button that was pressed.
      if (OwnKeys.reading(r.dataset.provider) && old.querySelector('[data-key-refresh]:disabled')) return;
      old.replaceWith(hd);
      _bindKeyButtons(el, hd);
      if (old === held) (hd.querySelector(`[${heldAttr}]`) || hd.querySelector('[data-key-remove]'))?.focus();
    });
    return true;
  }

  function _renderOwnSection() {
    if (!_hasOwnKeys()) return '';
    const twins = new Set(MODEL_CATALOG.map(m => OwnKeys.twin(m.id)).filter(Boolean));
    const extra = OwnKeys.models().filter(m => !twins.has(m.id));
    const rows = extra.map(m => `
            <div class="intg-list-row vault-own-row">
              <span class="intg-list-name">${_esc(m.label)}</span>
              <span class="vault-model-row-maker">${_esc(m.providerLabel)}</span>
              <label class="vault-toggle">
                <input type="checkbox" data-own-model="${Utils.escAttr(m.id)}" ${OwnKeys.isOn(m.id) ? 'checked' : ''} aria-label="${Utils.escAttr(m.label + ', ' + m.providerLabel)}">
                <span class="vault-toggle-slider"></span>
              </label>
            </div>`).join('');
    return `
        <!-- Models on the user's own keys (desktop app) -->
        <div class="vault-section">
          <div class="vault-section-hdr">
            <h3 class="vault-section-title" aria-level="2">From your keys and servers</h3>
            <a class="btn btn-sm" href="${OwnKeys.KEYS_ROUTE}">Keys</a>
          </div>
          <p class="vault-stacks-intro">Your keys stay on this computer. A LaForge model above can run on its maker's key instead of credit: pick "Pay with" on its card, and the maker bills you. These are the other models your keys and servers unlock; switch on the ones you want in the chat. A server's models start switched on when you add it. Code lists them all.</p>
          ${rows ? `<div class="intg-list-container vault-own-list">${rows}</div>`
            : `<p class="vault-subsection-note">${OwnKeys.models().length ? 'Every model your keys unlock is on LaForge\'s list above.' : 'Add a key or your own server (Ollama, LM Studio, llama.cpp) under Keys to use models on your own account.'}</p>`}
        </div>`;
  }

  /* ── Which models the menus show (LLMConfig.kind) ────────────── */
  const KIND_CHOICES = [
    { value: 'all', label: 'All', help: 'Show both open-weight and closed models here and in Chat and Code. Existing chats keep their selected model.' },
    { value: 'open', label: 'Open-weight', help: 'You can download the model’s learned settings (weights) and run a copy under its license. Hosted use may still cost credit.' },
    { value: 'closed', label: 'Closed', help: 'The provider keeps the model’s weights private. You use the model online and can’t download a copy to run yourself.' },
  ];

  function _renderKindGroup() {
    if (typeof LLMConfig === 'undefined' || !LLMConfig.kind) return '';
    const k = LLMConfig.kind();
    const keys = _keysView();
    return `
            <div class="vault-kind" role="group" aria-label="Which models to show">
              ${KIND_CHOICES.map(c => `<button type="button" data-kind="${c.value}" aria-description="${Utils.escAttr(c.help)}" aria-pressed="${!keys && c.value === k}">${_esc(c.label)}</button>`).join('')}
              ${_hasOwnKeys() ? `<button type="button" data-show="keys" aria-description="Connect your own API keys or model servers. When you use a key, the model provider bills your account directly." aria-pressed="${keys}">Keys</button>` : ''}
            </div>`;
  }

  function _renderKindPicker() {
    const group = _renderKindGroup();
    if (!group) return '';
    return `
        <div class="vault-section">
          <div class="vault-section-hdr">
            <h3 class="vault-section-title" aria-level="2">Show in model menus</h3>
            ${group}
          </div>
        </div>`;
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
    // "2 of 18 on": one phrase, read as a sentence ("2 on · 18 models" read as two counts).
    box.innerHTML = `<span class="intg-stat"><span class="intg-stat-num">${on}</span> of <span class="intg-stat-num">${shown.length}</span> ${shown.length === 1 ? 'model' : 'models'} on</span>`;
  }

  function _renderModelCard(model, enabled, available, view = 'grid') {
    const isFree = TokenConfig.isFreeModel(model.id);
    const pool = TokenConfig.poolFor(model.id);
    const isOn = !!enabled[model.id] || isFree;
    // Paid with the user's own key, a model needs no sign-in. Its switch
    // follows whether it can run; a card that offers "Pay with" isn't
    // locked (a locked card takes no clicks), so the key can be picked.
    if (!available && typeof LLMConfig !== 'undefined' && LLMConfig.planAllows) available = LLMConfig.planAllows(model.id);
    const pay = _payHTML(model);
    const lockedCls = available || /data-pay=/.test(pay) ? '' : 'vault-model-locked';
    const tierClass = isFree ? 'tier-free' : `tier-${pool}`;
    const weightLabel = typeof LLMConfig !== 'undefined' && LLMConfig.costLabel ? LLMConfig.costLabel(model.id) : '';
    const long = weightLabel && LLMConfig.longLabel ? LLMConfig.longLabel(model.id) : '';
    const costHTML = _esc(weightLabel) + (long ? `<span class="price-long">${_esc(long)}</span>` : '');

    // The Connectors card (mcp-catalog-*), so the two pages match in every
    // theme: the maker's logo, the name over a short line, a footer.
    const icon = ModelCatalog.providerIcon ? ModelCatalog.providerIcon(model.provider) : null;
    // Single-color marks inherit the provider palette. Multicolor marks
    // (Google, for example) keep the fills defined in the sprite.
    const color = ModelCatalog.providerColor?.(model.id) || 'currentColor';
    const logo = icon
      ? `<svg class="${view === 'list' ? 'intg-list-icon-svg' : 'mcp-catalog-icon-svg'}" color="${Utils.escAttr(color)}" role="img" aria-label="${Utils.escAttr(model.provider)}"><use href="#icon-${icon}"/></svg>`
      : `<span class="vault-model-mark${view === 'list' ? ' vault-model-mark--sm' : ''}" role="img" aria-label="${Utils.escAttr(model.provider)}">${_esc(model.provider)}</span>`;
    const docs = ModelCatalog.docsUrl ? ModelCatalog.docsUrl(model.id) : null;
    const open = ModelCatalog.isOpen && ModelCatalog.isOpen(model.id);
    const toggle = `<label class="vault-toggle">
            <input type="checkbox" ${isOn && available ? 'checked' : ''} ${(isFree || !available) ? 'disabled' : ''} data-model="${model.id}" aria-label="${Utils.escAttr(model.name)}">
            <span class="vault-toggle-slider"></span>
          </label>`;
    if (view === 'list') {
      // A Connectors list row: logo, name, maker, description, cost, docs, switch.
      return `
      <div class="intg-list-row vault-model-card vault-model-row ${isOn && available ? 'active' : ''} ${tierClass} ${lockedCls}" data-model="${model.id}">
        <div class="intg-list-icon">${logo}</div>
        <span class="intg-list-name vault-model-row-name">${_esc(model.name)}${open ? ' <span class="vault-model-open">Open</span>' : ''}</span>
        <span class="vault-model-row-maker">${_esc(model.provider)}</span>
        <span class="intg-list-desc">${_esc(model.desc)}</span>
        <span class="intg-list-transport vault-model-row-cost vault-model-cost">${costHTML}</span>
        ${docs ? `<a class="vault-model-docs" href="${Utils.escAttr(docs)}" target="_blank" rel="noopener noreferrer" aria-label="${Utils.escAttr(model.provider + ' docs for ' + model.name)}">Docs <svg class="icon" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><use href="#icon-external"/></svg></a>` : ''}
        ${toggle}
        ${pay ? `<div class="vault-model-row-pay">${pay}</div>` : ''}
      </div>`;
    }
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
        ${pay}
        <div class="vault-model-bars">
          <span class="vault-model-bar"><span class="vault-model-bar-label">Speed</span> <span class="vault-model-speed">${_bars(SPEED_BARS[model.speed])}</span></span>
          <span class="vault-model-bar"><span class="vault-model-bar-label">Quality</span> <span class="vault-model-quality">${_bars(QUALITY_BARS[model.quality])}</span></span>
        </div>
        <div class="mcp-catalog-footer">
          <span class="mcp-catalog-transport vault-model-cost">${costHTML}</span>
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
    const info = el.querySelector('.vault-credit-info');
    info?.addEventListener('click', () => {
      const details = el.querySelector('#vault-credit-details');
      details.hidden = !details.hidden;
      info.setAttribute('aria-expanded', String(!details.hidden));
    });
    const head = typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null;
    const kindBox = el.querySelector('.vault-kind') || head?.querySelector('.vault-kind');
    if (kindBox) {
      const paint = () => {
        kindBox.querySelectorAll('[data-kind]').forEach(b => b.setAttribute('aria-pressed', String(!_keysView() && b.dataset.kind === LLMConfig.kind())));
        _filterCards(el);
      };
      kindBox.addEventListener('click', (e) => {
        if (e.target.closest('[data-show="keys"]')) { if (!_keysView()) location.hash = OwnKeys.KEYS_ROUTE; return; }
        const b = e.target.closest('[data-kind]');
        if (!b) return;
        LLMConfig.setKind(b.dataset.kind);
        // From Keys, a kind goes back to the models.
        if (_keysView()) location.hash = '#/models';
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
      head.querySelector(`.intg-view-toggle [data-view="${_view}"]`)?.focus();
    }));
    el.querySelectorAll('.vault-pay').forEach(group => group.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pay]');
      if (!b) return;
      const id = group.dataset.payModel, how = b.dataset.pay;
      // "My key" with no key for the maker: a field for one, in this card
      // (also when the card was left on a key since removed).
      if (how === 'key' && b.dataset.payAsk && _pasteFor !== id) {
        _pasteFor = id;
        render(el);
        _formFor(el, id)?.querySelector('input')?.focus();
        return;
      }
      if (b.getAttribute('aria-pressed') === 'true') return;
      if (_pasteFor === id) _pasteFor = null;
      OwnKeys.setPayWith(id, how);
      render(el);
      // Focus stays on the choice just made, in the redrawn card.
      const again = [...el.querySelectorAll('.vault-pay')].find(g => g.dataset.payModel === id);
      again?.querySelector(`[data-pay="${how}"]`)?.focus();
    }));
    el.querySelectorAll('input[data-own-model]').forEach(cb => cb.addEventListener('change', () => OwnKeys.setOn(cb.dataset.ownModel, cb.checked)));
    el.querySelectorAll('.vault-key-form').forEach(form => form.addEventListener('submit', (e) => { e.preventDefault(); _saveKey(el, form); }));
    el.querySelectorAll('[data-key-cancel]').forEach(b => b.addEventListener('click', () => {
      const id = b.closest('.vault-key-form').dataset.forModel;
      _pasteFor = null;
      render(el);
      [...el.querySelectorAll('.vault-pay')].find(g => g.dataset.payModel === id)?.querySelector('[data-pay="key"]')?.focus();
    }));
    _bindKeyButtons(el, el);
    el.querySelectorAll('.vault-server-form').forEach(form => {
      form.addEventListener('submit', (e) => { e.preventDefault(); _addServer(el, form); });
      // A preset fills the name and address, unless they were typed over.
      const kind = form.querySelector('[name="kind"]');
      let last = SERVER_PRESETS.find(x => x.id === kind.value) || SERVER_PRESETS[0];
      kind.addEventListener('change', () => {
        const next = SERVER_PRESETS.find(x => x.id === kind.value) || SERVER_PRESETS[SERVER_PRESETS.length - 1];
        const name = form.querySelector('[name="label"]'), base = form.querySelector('[name="base"]');
        if (!name.value.trim() || name.value === last.label) name.value = next.id === 'other' ? '' : next.label;
        if (!base.value.trim() || base.value === last.base) base.value = next.base;
        last = next;
        (next.id === 'other' ? name : base).focus();
      });
    });
    el.querySelectorAll('.vault-toggle input[type="checkbox"]').forEach(cb => {
      cb.addEventListener('change', () => {
        const modelId = cb.dataset.model;
        const model = MODEL_CATALOG.find(m => m.id === modelId);
        if (!model || TokenConfig.isFreeModel(modelId)) return;

        const enabled = { ...(State.get('enabled_models') || _defaultEnabled()), [modelId]: cb.checked };
        State.set('enabled_models', enabled); // _paintSwitches draws it
        try { localStorage.setItem(Utils.KEYS.enabledModels, JSON.stringify(enabled)); } catch {}
      });
    });

  }

  // By dataset, never a selector built from an id.
  const _formFor = (el, modelId) => [...el.querySelectorAll('.vault-key-form')].find(f => f.dataset.forModel === modelId) || null;

  async function _saveKey(el, form) {
    const input = form.querySelector('input[name="key"]');
    const btn = form.querySelector('button[type="submit"]');
    const err = form.querySelector('.vault-key-err');
    const modelId = form.dataset.forModel || null;
    const provider = form.dataset.provider;
    const value = input.value;
    if (!value.trim()) { err.textContent = 'Paste a key first.'; input.focus(); return; }
    input.disabled = true; btn.disabled = true; btn.textContent = 'Checking…'; err.textContent = '';
    _keychainHint(el);
    try {
      await OwnKeys.saveKey(provider, value);
      input.value = '';
      // The card that asked now pays with the key; every card of this maker offers it.
      if (modelId) OwnKeys.setPayWith(modelId, 'key');
      _pasteFor = null;
      if (!_showing(el)) return;
      render(el);
      const after = modelId ? [...el.querySelectorAll('.vault-pay')].find(g => g.dataset.payModel === modelId)?.querySelector('[data-pay="key"]')
        : [...el.querySelectorAll('[data-key-remove]')].find(b => b.dataset.keyRemove === provider);
      after?.focus();
    } catch (e) {
      // The card stays on tokens; the field keeps the key so it can be fixed.
      if (!input.isConnected) return;
      input.disabled = false; btn.disabled = false; btn.textContent = 'Save';
      err.textContent = (e && e.message) || 'The key could not be saved.';
      input.focus();
    } finally {
      _keychainHint(el);
    }
  }

  async function _addServer(el, form) {
    const btn = form.querySelector('button[type="submit"]');
    const err = form.querySelector('.vault-key-err');
    const fields = [...form.querySelectorAll('input, select')];
    const val = (n) => form.querySelector(`[name="${n}"]`).value;
    if (!val('base').trim()) { err.textContent = 'Enter the server\'s address first.'; form.querySelector('[name="base"]').focus(); return; }
    fields.forEach(f => { f.disabled = true; });
    btn.disabled = true; btn.textContent = 'Connecting…'; err.textContent = '';
    _keychainHint(el);
    try {
      const out = await OwnKeys.addEndpoint({ label: val('label'), base: val('base'), key: val('key') });
      form.querySelector('[name="key"]').value = '';
      if (!_showing(el)) return;
      render(el);
      // A server that lists more than are switched on at once says which are.
      const listed = out ? Math.max(Number(out.total) || 0, (out.models || []).length) : 0;
      // An older desktop app gives no total: a list as long as it keeps was likely cut.
      const atLeast = out && !(Number(out.total) > 0) && listed >= (OwnKeys.SERVER_MAX_MODELS || 1000) ? 'at least ' : '';
      const added = el.querySelector('.vault-server-added');
      if (added && out && out.on && listed > out.on) {
        added.textContent = `${out.label || 'The server'} lists ${atLeast}${listed.toLocaleString('en-US')} models. The first ${out.on}, A to Z, are switched on in the chat; switch on others at the bottom of the Models page.`;
      }
      [...el.querySelectorAll('[data-key-remove]')].find(b => b.dataset.keyRemove === (out && out.id))?.focus();
    } catch (e) {
      if (!form.isConnected) return;
      fields.forEach(f => { f.disabled = false; });
      btn.disabled = false; btn.textContent = 'Add server';
      err.textContent = (e && e.message) || 'The server could not be added.';
      form.querySelector('[name="base"]').focus();
    } finally {
      _keychainHint(el);
    }
  }

  // The Remove and Refresh buttons of the key rows under `root`.
  function _bindKeyButtons(el, root) {
    root.querySelectorAll('[data-key-remove]').forEach(b => b.addEventListener('click', () => _removeKey(el, b.dataset.keyRemove)));
    root.querySelectorAll('[data-key-refresh]').forEach(b => b.addEventListener('click', () => _refreshLists(el, b)));
  }

  async function _refreshLists(el, btn) {
    const provider = btn.dataset.keyRefresh;
    btn.disabled = true; btn.textContent = 'Checking…';
    // Every list is read again; this waits for its own row's alone.
    try { await OwnKeys.reload(provider); } catch { /* the redraw shows what was read */ }
    if (!_showing(el) || !_keysView()) return;
    // Only the rows: a server's address or a key typed below, not yet
    // saved, stays in its field.
    if (!_repaintKeys(el)) render(el);
    // Not if the keyboard went to a field while the lists were read.
    const at = document.activeElement;
    if (at && at !== document.body && el.contains(at) && !at.closest('.vault-key-hd')) return;
    // A key whose list loaded has no button any more: its Remove is next to where it was.
    const next = (attr, key) => [...el.querySelectorAll(`[${attr}]`)].find(b => b.dataset[key] === provider);
    (next('data-key-refresh', 'keyRefresh') || next('data-key-remove', 'keyRemove'))?.focus();
  }

  async function _removeKey(el, provider) {
    const p = OwnKeys.providerList().find(x => x.id === provider);
    const label = p ? p.label : provider;
    const ask = p && p.custom
      ? { title: `Remove ${label}?`, message: `Its models leave your menus, and its key, if it had one, is deleted from this computer. Nothing on the server changes.`, confirm: 'Remove', danger: true }
      : { title: `Remove your ${label} key?`, message: `It is deleted from this computer. Models set to pay with it stop until you add a key again or switch them to LaForge credit.`, confirm: 'Remove', danger: true };
    const ok = typeof Confirm !== 'undefined' && Confirm.ask ? await Confirm.ask(ask) : false;
    if (!ok) return;
    try { await OwnKeys.removeKey(provider); } catch { /* the redraw shows what is saved */ }
    if (_showing(el)) {
      render(el);
      // A maker's row now has a field for a new key. A server's row is
      // gone: the next server's Remove takes the keyboard, or the Add
      // server form when none is left, so it is not dropped on the page.
      if (p && p.custom) (el.querySelector('.vault-server-name')?.closest('.vault-key-row')?.querySelector('[data-key-remove]') || el.querySelector('.vault-server-form [name="kind"]'))?.focus();
      else [...el.querySelectorAll('.vault-key-form')].find(f => f.dataset.provider === provider)?.querySelector('input')?.focus();
    }
  }

  /* ── Defaults ───────────────────────────────────────────────── */
  function _defaultEnabled() {
    try {
      const saved = JSON.parse(localStorage.getItem(Utils.KEYS.enabledModels) || 'null');
      if (saved) return saved;
    } catch { /* ignore */ }

    // No saved toggles — defer to the TokenConfig SSOT (every model on). Single source of truth shared with the boot
    // hydration in nice.js so the two never diverge.
    return TokenConfig.defaultEnabledModels();
  }

  /* The sign-in is read after the page can open (a reload on #/models), and
     it opens the paid models: draw again when it changes. */
  let _el = null, _drawn = null;
  let _view = 'grid'; // grid or list, for this visit to the app
  const _signedIn = () => !!(typeof State !== 'undefined' && State.get('user'));
  function _onUser() {
    if (!_el || !_el.isConnected || !_el.querySelector('.vault-wrap')) return;
    if (_signedIn() !== _drawn) render(_el);
  }

  /* The whole page drawn again for something the user did not just do (a
     list that came in late: a server that never answered gives up fifteen
     seconds on). The keyboard stays on the control it was on, in the page
     or its header row, and the page does not scroll to it. The control is
     found again by what it is: its tag, name and link, its own data-
     values and those of the card, row or form it sits in (compared as
     values, never a selector built from an id). Nothing is focused when
     the keyboard was elsewhere, or the control is gone. */
  const _mark = (n) => {
    const box = n.parentElement && n.parentElement.closest('.vault-pay, .vault-key-form, .vault-server-form, .vault-key-row, .vault-model-card');
    return JSON.stringify([n.tagName, n.getAttribute('name'), n.getAttribute('type'), n.getAttribute('href'), { ...n.dataset }, box ? { ...box.dataset } : null]);
  };
  function _redrawInPlace(el) {
    const roots = () => [el, typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null].filter(Boolean);
    const at = document.activeElement;
    const mark = at && roots().some(r => r.contains(at)) ? _mark(at) : null;
    render(el);
    if (!mark) return;
    roots().flatMap(r => [...r.querySelectorAll('a[href], button, input, select')]).find(n => _mark(n) === mark)?.focus({ preventScroll: true });
  }
  // The key lists loaded or changed (a key added or removed under Keys):
  // what the cards can pay with changes.
  if (typeof document !== 'undefined' && typeof OwnKeys !== 'undefined') {
    document.addEventListener(OwnKeys.EVENT, (e) => {
      if (!e.detail || !_el || !_el.isConnected || !_el.querySelector('.vault-wrap')) return;
      // On Models › Keys the rows alone are drawn again, so a list that
      // loaded on a later try shows and the fields and the keyboard stay
      // put. Else the whole page, but not while a key is being typed: the
      // redraw would empty the field.
      if (e.detail.kind === 'models') {
        if (!_repaintKeys(_el) && !_typingKey()) _redrawInPlace(_el);
        _keychainHint(_el);
      }
      // Switched elsewhere: the switches here follow, without a redraw.
      else if (e.detail.kind === 'switched') _el.querySelectorAll('input[data-own-model]').forEach(cb => { cb.checked = OwnKeys.isOn(cb.dataset.ownModel); });
    });
  }
  // Turned on or off, here or in another tab: the switches, their cards and
  // the count follow, without a redraw.
  function _paintSwitches(on) {
    if (!on || !_el || !_showing(_el)) return;
    _el.querySelectorAll('.vault-toggle input[data-model]').forEach(cb => {
      if (cb.disabled) return; // free, so always on, or locked
      cb.checked = !!on[cb.dataset.model];
      cb.closest('.vault-model-card')?.classList.toggle('active', cb.checked);
    });
    _paintCounts(_el, typeof Router !== 'undefined' && Router.headActions ? Router.headActions() : null);
  }
  if (typeof State !== 'undefined' && State.on) State.on('user', _onUser);

  return { title, render, MODEL_CATALOG };
})();
