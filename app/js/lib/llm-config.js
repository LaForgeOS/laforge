/* ═══════════════════════════════════════════════════════════════════
   NICE — LLM Config
   Maps blueprint stats to functional LLM parameters, routes NICE Auto,
   and says which models this user can use (available, planAllows) and
   what to call them (label, provider, poolLabel).
═══════════════════════════════════════════════════════════════════ */

const LLMConfig = (() => {

  // Stale or naming-convention aliases that legacy seed data, hardcoded UI
  // defaults, and older blueprints still emit. Resolved to the canonical
  // model id from ModelCatalog so nice-ai sees a known model and the
  // fallback-chain filter (which compares against enabledModels keys —
  // also canonical) works correctly.
  //
  // Surfaced 2026-05-15: an Engineering Lead slot agent (auto-created with
  // llm_engine='claude-4' from ship-setup-wizard.js) reached nice-ai after
  // #514 fixed the streaming/routing path, then 404'd because 'claude-4'
  // is not a real model id. Add new aliases here when seed data drifts;
  // do not silently let unknown ids reach nice-ai.
  const MODEL_ALIASES = {
    // Hardcoded UI defaults / broken legacy aliases (404 from nice-ai)
    'claude-4':           'claude-4-6-sonnet',
    'claude-4-opus':      'claude-4-7-opus',
    'grok':               'grok-4-3',

    // Retired upstream 2026: xAI retires grok-4-1-fast 2026-08-15 (the slug
    // already serves 4.3); Groq deprecated llama-4-scout 2026-06-17. Old
    // enabled_models keys and stored agent configs resolve to the
    // replacements.
    'grok-4-1-fast':      'grok-4-3',
    'llama-4-scout':      'gpt-oss-120b',
    // Taken out December 2026: NVIDIA's hosted Nemotron is for trials only.
    // Gemma is open-weight too, and free, so nobody pays more for the change.
    'nemotron-3-super':   'gemma-4-31b',

    // Naming-convention drift — both forms accepted by nice-ai today, but
    // MODEL_CATALOG (the SSOT) uses the year-family-tier form.
    'claude-sonnet-4-6':  'claude-4-6-sonnet',
    'claude-opus-4-7':    'claude-4-7-opus',
    'gemini-2.5-flash':   'gemini-2-5-flash',
    'gemini-2.5-pro':     'gemini-2-5-pro',
  };

  function _canonicalize(id) {
    if (!id || typeof id !== 'string') return id;
    return MODEL_ALIASES[id] || id;
  }

  // Rewrites an enabled-models map's keys to canonical ids. Used by the
  // boot-time localStorage migration in nice.js so every consumer of
  // enabled_models sees current ids. When both a retired key and its
  // replacement are present, access wins (true beats false) on purpose:
  // the server still gates every pool, so the merge can only re-show a
  // toggle, never grant paid access.
  function canonicalizeEnabledMap(map) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return { changed: false, map };
    let changed = false;
    const out = {};
    for (const [id, on] of Object.entries(map)) {
      const canonical = _canonicalize(id);
      if (canonical !== id) changed = true;
      out[canonical] = out[canonical] || !!on;
    }
    return { changed, map: out };
  }

  // Ordered capability ladder — most to least capable.
  // IDs match MODEL_CATALOG so the buildFallbackChain filter matches the
  // user's enabledModels keys (which come from MODEL_CATALOG too).
  // Used to build per-call fallback chains: if the primary model is overloaded,
  // we walk down to the next model the user has enabled.
  // noTools: true — provider tool-use schema not compatible; strip tools on fallback.
  const CAPABILITY_CHAIN = [
    { id: 'claude-5-2-fable',  tier: 'premium',  noTools: false },
    { id: 'openai-o3',         tier: 'premium',  noTools: false },
    { id: 'claude-4-7-opus',   tier: 'premium',  noTools: false },
    { id: 'gpt-5-4-pro',       tier: 'premium',  noTools: false },
    { id: 'gemini-2-5-pro',    tier: 'premium',  noTools: false },
    { id: 'claude-4-6-sonnet', tier: 'standard', noTools: false },
    { id: 'gpt-6-1-terra',     tier: 'standard', noTools: false },
    { id: 'gpt-5-mini',        tier: 'standard', noTools: false },
    { id: 'mistral-large-4',   tier: 'standard', noTools: false },
    { id: 'claude-5-5-haiku',  tier: 'standard', noTools: false },
    // All five open/standard models passed a live TOOL-CALL smoke through
    // nice-ai's translator on 2026-08-02 (Ben's Pro session, both legs:
    // tool_use emission + tool_result round trip, grounded final answer),
    // so tools flow to them natively. Vision remains unverified.
    { id: 'grok-4-3',          tier: 'standard', noTools: false },
    { id: 'gpt-oss-120b',      tier: 'standard', noTools: false },
    { id: 'kimi-k2-6',         tier: 'standard', noTools: false },
    { id: 'deepseek-v4-flash', tier: 'standard', noTools: false },
    { id: 'mistral-small-4',   tier: 'standard', noTools: false },
    { id: 'gemma-4-31b',       tier: 'free',     noTools: false },
    { id: 'gemini-2-5-flash',  tier: 'free',     noTools: false },
  ];

  // What the same text costs on a model, in and out: its rates by how much a
  // token of its holds. Zero for the free models, null when unknown.
  function _rates(id) {
    if (typeof TokenConfig === 'undefined' || !TokenConfig.pricingFor) return null;
    if (TokenConfig.isFreeModel && TokenConfig.isFreeModel(id)) return { input: 0, output: 0 };
    const p = TokenConfig.pricingFor(id);
    const chars = TokenConfig.charsPerToken ? TokenConfig.charsPerToken(id) : 1;
    return p && { input: p.input / chars, output: p.output / chars };
  }

  // Whether a model costs more than `primary`, in or out. Unknown rates
  // (either side) count as not dearer.
  function _dearerThan(primary) {
    const own = _rates(primary);
    return (id) => {
      const r = own && _rates(id);
      return !!r && (r.input > own.input || r.output > own.output);
    };
  }

  // Returns ordered fallback entries for a given primary model.
  // Only includes models the user has enabled; gemini-2-5-flash always included last.
  // Never one that costs more than the primary, in or out: the chain is in
  // capability order, not price order (Kimi K3.1 Pro sits below GPT-OSS 120B
  // at several times its price), and a switch the user did not pick must not
  // raise what a reply costs them.
  // The free models are the last steps, and most chats start on the very last
  // one: a free model's way on is the other free ones, which are always on.
  function buildFallbackChain(primaryModel, enabledModels) {
    const canonical = _canonicalize(primaryModel);
    const enabled = enabledModels && typeof enabledModels === 'object'
      ? Object.keys(enabledModels).filter(k => enabledModels[k]).map(_canonicalize)
      : [];
    const idx = CAPABILITY_CHAIN.findIndex(m => m.id === canonical);
    if (idx >= 0 && CAPABILITY_CHAIN[idx].tier === 'free') return CAPABILITY_CHAIN.filter(m => m.tier === 'free' && m.id !== canonical);
    const dearer = _dearerThan(canonical);
    return CAPABILITY_CHAIN
      .slice(idx >= 0 ? idx + 1 : 0)
      .filter(m => (m.id === 'gemini-2-5-flash' || enabled.includes(m.id)) && !dearer(m.id));
  }

  /**
   * Convert numeric stats (0-100) to LLM request parameters.
   * @param {Object} stats  - { spd, acc, cap, pwr } each 0-100
   * @returns {Object} { stream, temperature, max_tokens, rate_limit }
   */
  function fromStats(stats) {
    const spd = _num(stats.spd);
    const acc = _num(stats.acc);
    const pwr = _num(stats.pwr);
    const cap = _num(stats.cap);

    return {
      stream:      spd >= 60,
      temperature: Math.max(0.1, Math.min(0.9, +(1 - acc / 100).toFixed(2))),
      max_tokens:  Math.round(512 + (pwr / 100) * 7680),
      rate_limit:  Math.round((cap / 100) * 60),
    };
  }

  /**
   * Full config from a blueprint object.
   *
   * Resolution order for model + params:
   *   0. blueprint.config.llm_engine on the user's own key ('byo:…')
   *   1. blueprint.config.model_profile (preferred — explicit declaration)
   *   2. blueprint.config.llm_engine    (legacy — single field)
   *   3. blueprint.stats                (cosmetic — derived envelope)
   *
   * @param {Object} bp - Blueprint with stats & config
   * @returns {Object} { model, fallback?, temperature, max_tokens, stream, rate_limit, tier? }
   */
  function forBlueprint(bp) {
    const params = fromStats((bp && bp.stats) || {});
    const cfg = (bp && bp.config) || {};
    const profile = cfg.model_profile || null;

    // A model on the user's own key (desktop app) is the user's explicit
    // pick: it wins over model_profile, takes no plan check and has no NICE
    // fallback chain. max_tokens is left to the desktop host, which knows
    // each provider's limits, unless the agent sets one.
    if (typeof cfg.llm_engine === 'string' && cfg.llm_engine.startsWith('byo:')) {
      params.model = cfg.llm_engine;
      if (typeof cfg.temperature === 'number') params.temperature = cfg.temperature;
      params.max_tokens = (profile && typeof profile.max_output_tokens === 'number' && profile.max_output_tokens > 0)
        ? Math.round(profile.max_output_tokens) : (cfg.max_tokens || null);
      params.fallbackChain = [];
      return params;
    }

    // Model selection — model_profile.preferred wins, then llm_engine.
    // For nice-auto, ask ModelIntel; if it returns nothing, fall back to
    // model_profile.fallback (NOT a hardcoded premium default — that would
    // silently upgrade free-tier agents to premium models).
    // Default model is the always-free Gemini 3.5 Flash-Lite so an agent
    // without an explicit profile can never accidentally drain a paid
    // pool. Premium models must be set explicitly via model_profile.
    let model = (profile && profile.preferred) || cfg.llm_engine || 'gemini-2-5-flash';
    if (model === 'nice-auto') {
      let learned = null;
      if (typeof ModelIntel !== 'undefined') {
        const enabled = (typeof State !== 'undefined' && State.get('enabled_models')) || {};
        const connected = Object.keys(enabled).filter(k => enabled[k]);
        learned = ModelIntel.bestModel(bp && bp.id, connected);
      }
      model = learned || (profile && profile.fallback) || 'gemini-2-5-flash';
    }
    model = _canonicalize(model);

    // Capability fallback: if the resolved model isn't accessible to the
    // user (not in enabled_models and not the always-free Flash), walk
    // DOWN the capability chain to the first accessible model, so an agent
    // that names a paid model still answers for someone who switched that
    // model off. (The fallbackChain below only fires on 503/429 overload.)
    // Guard: skip the check when enabled_models is unset/empty (test
    // env, pre-bootstrap state) so the existing free-default behavior
    // is preserved when we can't determine access.
    // Canonicalize keys like routeAuto does: saved toggles may still carry
    // retired ids (grok-4-1-fast, llama-4-scout) that alias to the current
    // lineup, and a raw-key lookup would wrongly deny access.
    const rawEnabled = (typeof State !== 'undefined' && State.get('enabled_models')) || {};
    const enabledModels = {};
    for (const k of Object.keys(rawEnabled)) enabledModels[_canonicalize(k)] = rawEnabled[k];
    const knowsAccess = Object.keys(enabledModels).length > 0;
    const isAccessible = (id) => id === 'gemini-2-5-flash' || !!enabledModels[id];
    // A free model that was picked is always on, as in available(): one
    // added after the user saved their switches has no key in the map, and
    // the menus offer it all the same. Only one TokenConfig lists:
    // isFreeModel is also true of any id it does not know, and a model
    // since removed (a chat saved on it) is still moved to one that is on.
    const free = (id) => typeof TokenConfig !== 'undefined' && !!TokenConfig.getModel && !!TokenConfig.getModel(id) && TokenConfig.isFreeModel(id);
    if (knowsAccess && !isAccessible(model) && !free(model)) {
      // Never to one that costs more, as in buildFallbackChain: the walk is
      // in capability order, not price order (Grok sits below Haiku at many
      // times its price), and a chat whose model was switched off must not
      // quietly cost more than the model it shows.
      const dearer = _dearerThan(model);
      const idx = CAPABILITY_CHAIN.findIndex(m => m.id === model);
      const next = CAPABILITY_CHAIN
        .slice(idx >= 0 ? idx + 1 : 0)
        .find(m => isAccessible(m.id) && !dearer(m.id));
      model = next ? next.id : 'gemini-2-5-flash';
    }
    params.model = model;

    // model_profile overrides — explicit values trump stat-derived envelope
    if (profile) {
      if (profile.fallback) params.fallback = _canonicalize(profile.fallback);
      if (typeof profile.temperature === 'number') {
        params.temperature = Math.max(0, Math.min(2, profile.temperature));
      }
      if (typeof profile.max_output_tokens === 'number' && profile.max_output_tokens > 0) {
        params.max_tokens = Math.round(profile.max_output_tokens);
      }
      if (profile.tier) params.tier = profile.tier;
    }

    // Overload fallback chain — ordered list of models to retry if the primary
    // is unavailable (503/429). Filtered to the user's enabled models so we
    // never silently charge a pool the user hasn't subscribed to.
    params.fallbackChain = buildFallbackChain(model, enabledModels);

    return params;
  }

  /**
   * Parse stat strings (e.g. "4.2s", "94%", "2K", "82") to 0-100 numeric.
   * Blueprint stats come as display strings — normalize them.
   */
  function _num(val) {
    if (typeof val === 'number') return Math.max(0, Math.min(100, val));
    if (!val) return 50;
    const s = String(val).replace(/[%s]/g, '');
    if (s === '∞' || s === '&#8734;') return 100;
    // Handle K/M suffixes
    if (/\d+K$/i.test(s)) return Math.min(100, parseFloat(s) * 1000 / 100);
    if (/\d+M$/i.test(s)) return 100;
    // Handle "50/mo" style
    if (/\/mo/i.test(s)) return Math.min(100, parseFloat(s));
    const n = parseFloat(s);
    return isNaN(n) ? 50 : Math.max(0, Math.min(100, n));
  }

  // The model menu's NICE Auto entry (it routes between models and is not
  // one of them, so `available` leaves it out).
  const AUTO_ID = 'nice-auto';

  /* ── The models this user can use, and what to call them ── */
  function _catalog() {
    return (typeof ModelCatalog !== 'undefined' && ModelCatalog.MODEL_CATALOG) || [];
  }
  function _entry(id) {
    return (typeof ModelCatalog !== 'undefined' && ModelCatalog.getById) ? ModelCatalog.getById(id) : null;
  }

  /* The model a request on `id` goes to: a La Forge model the user pays
     for with their own key (OwnKeys.resolve, desktop app) goes to its twin
     on that key; anything else as given. Prices, effort levels and the
     sign-in check follow where it goes; its name stays the catalog's. */
  const resolve = (id) => (typeof OwnKeys !== 'undefined' && OwnKeys.resolve ? OwnKeys.resolve(id) : id);
  const _isOwn = (id) => typeof OwnKeys !== 'undefined' && OwnKeys.isOwnKey(id);
  // On the key: resolved to its twin, or set to the key and failing closed
  // (OwnKeys.blocked): never priced in tokens it won't spend.
  const _own = (id) => _isOwn(resolve(id)) || (typeof OwnKeys !== 'undefined' && !!OwnKeys.blocked && OwnKeys.blocked(id));
  // Old replies and Usage keep the name of a model since taken out.
  const GONE = { 'nemotron-3-super': 'Nemotron 3.5 Super' };
  function label(id) { return _isOwn(id) ? OwnKeys.label(id) : (_entry(id)?.name || GONE[id] || id); }
  function provider(id) { return _own(id) ? OwnKeys.providerLabel(resolve(id)) : (_entry(id)?.provider || ''); }
  function poolLabel(id) {
    if (_own(id)) return '';
    if (typeof TokenConfig === 'undefined' || TokenConfig.isFreeModel(id)) return 'Free';
    const pool = TokenConfig.poolFor(id);
    return (pool && TokenConfig.POOLS[pool] && TokenConfig.POOLS[pool].label) || 'Paid';
  }

  /* What a short message on a model costs, in micros: 0 for the free models
     and for the user's own keys (their provider bills them). A reply is
     charged the tokens it really used (TokenConfig); this shows at a glance
     what a model costs. */
  function cost(id) {
    return _own(id) ? 0 : listCost(id);
  }

  /* La Forge's own short-message cost for a model, whatever this user pays
     it with: for price lists (the Credit page). */
  function listCost(id) {
    if (_isOwn(id) || typeof TokenConfig === 'undefined' || TokenConfig.isFreeModel(id)) return 0;
    return TokenConfig.shortMessageMicros(id);
  }

  /* The effort levels to offer for a model: none for the free models and
     the user's own keys, and no Max while replies aren't streamed (the
     server would run it as High). Lowest first. */
  function effortChoices(id, { streamed = false } = {}) {
    // On the user's key: the same levels as on tokens, for a La Forge
    // model's twin where the desktop app sends them (OwnKeys.effortOnKey).
    if (_own(id) && !(typeof OwnKeys !== 'undefined' && OwnKeys.effortOnKey && OwnKeys.effortOnKey(id))) return [];
    if (typeof TokenConfig === 'undefined' || !TokenConfig.effortLevels || TokenConfig.isFreeModel(id)) return [];
    const levels = TokenConfig.effortLevels(id, { streamed });
    // On the key, Max where the maker's model takes it though La Forge
    // doesn't sell it on tokens (OwnKeys.maxOnKey).
    if (streamed && !levels.includes('max') && _own(id) && OwnKeys.maxOnKey && OwnKeys.maxOnKey(id)) return [...levels, 'max'];
    return levels;
  }

  /* The price in words, for model cards, menus and Help: the rate per 1M
     tokens in and out, and about what a short message costs. */
  function costLabel(id) {
    if (_own(id)) return OwnKeys.payNote ? OwnKeys.payNote(id) : 'Your own key';
    const n = cost(id);
    if (!n) return 'Free';
    return `${TokenConfig.ratePair(id)} per 1M tokens · about ${TokenConfig.formatDollars(n)} a short message`;
  }

  /* The line under it on cards and in Help: what a very long message costs
     ('' where it costs no more, or on the user's own key). */
  const longLabel = (id) => (!_own(id) && TokenConfig.longRate(id)) || '';

  /* The user can run the model: free models always, paid ones once signed
     in (they draw on the credit, which nice-ai holds per reply;
     an empty balance keeps the model, and the reply says so). */
  function planAllows(id) {
    // The user's own key: their provider bills them, not La Forge.
    if (_own(id)) return true;
    if (typeof TokenConfig === 'undefined' || TokenConfig.isFreeModel(id)) return true;
    return !!(typeof State !== 'undefined' && State.get && State.get('user'));
  }

  /* Which models the menus show: every one, only open-weight ones or only
     closed ones (ModelCatalog.isOpen). A preference on this device, set from
     the chat's model menu or the Models page; KIND_EVENT tells both, and a
     change in another tab does too. It only hides models from the menus: a
     chat keeps the model it has. */
  const KINDS = ['all', 'open', 'closed'];
  const KIND_EVENT = 'nice:model-kind';
  function kind() {
    let k = null;
    try { k = localStorage.getItem(Utils.KEYS.modelKind); } catch {}
    return KINDS.includes(k) ? k : 'all';
  }
  function _kindChanged() {
    if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent(KIND_EVENT, { detail: { kind: kind() } }));
  }
  function setKind(k) {
    if (!KINDS.includes(k) || k === kind()) return;
    try { localStorage.setItem(Utils.KEYS.modelKind, k); } catch {}
    _kindChanged();
  }
  const isOpen = (id) => typeof ModelCatalog !== 'undefined' && !!ModelCatalog.isOpen && ModelCatalog.isOpen(id);
  function fitsKind(id, k = kind()) {
    return k === 'all' || (k === 'open') === isOpen(id);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key === Utils.KEYS.modelKind) _kindChanged();
      // Models turned on or off in another tab: this one goes by them too,
      // and doesn't write its older list over them.
      if (e.key === Utils.KEYS.enabledModels) {
        try { const map = JSON.parse(e.newValue); if (map && typeof map === 'object') State.set('enabled_models', map); } catch { /* as it was */ }
      }
    });
  }

  /* The models the user can pick, in catalog order: the ones switched on in
     Settings that the plan can run, then the ones on the user's own keys
     switched on on the Models page (desktop app). NICE Auto routes between models
     and is not one of them. The NICE chat's and Code's model menus. */
  function available() {
    let enabled = typeof State !== 'undefined' ? State.get('enabled_models') : null;
    if (!enabled && typeof TokenConfig !== 'undefined' && TokenConfig.defaultEnabledModels) enabled = TokenConfig.defaultEnabledModels();
    enabled = enabled || {};
    const on = new Set(Object.keys(enabled).filter(id => enabled[id]).map(_canonicalize));
    const own = typeof OwnKeys !== 'undefined' ? OwnKeys.switchedOn() : [];
    // A free model is always on (its switch can't turn off): one added after a
    // user saved their switches still reaches them.
    const free = (id) => typeof TokenConfig !== 'undefined' && TokenConfig.isFreeModel && TokenConfig.isFreeModel(id);
    return [..._catalog().map(m => m.id).filter(id => id !== AUTO_ID && (on.has(id) || free(id)) && planAllows(id)), ...own];
  }

  return { fromStats, forBlueprint, buildFallbackChain, canonicalize: _canonicalize, canonicalizeEnabledMap, CAPABILITY_CHAIN, MODEL_ALIASES, AUTO_ID,
    available, planAllows, label, provider, poolLabel, cost, listCost, costLabel, longLabel, effortChoices, resolve, KINDS, KIND_EVENT, kind, setKind, isOpen, fitsKind };
})();
