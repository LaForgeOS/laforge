/* ═══════════════════════════════════════════════════════════════════
   NICE — Model Catalog (SSOT)

   Single source of truth for the AI-model presentation layer:
   display name, provider, speed/quality bars, marketing description,
   and per-model attachment capability flags (vision/pdf/audio/video).

   Pool + weight live in TokenConfig.MODELS; this module's `id` field
   joins to that. The pair forms the complete model record.

   Consumed by:
     • app/js/views/vault.js — "AI Models" picker + re-exports as
       VaultView.MODEL_CATALOG for backwards compatibility
     • LLM_MODELS / LLM_PROVIDERS (below) — the chat, Code, the agent
       builder, the prompt panel and ModelIntel
     • app/js/views/settings.js — model-list checklist
     • app/js/views/docs.js — Models section table
     • scripts/build-pricing.mjs — marketing pricing page generator

   Edit display copy here, then:
     • The app picks up changes on next page load (no build).
     • Re-run `npm run build:pricing` to regenerate www/pricing.html.

   UMD wrapper: works as a browser <script> (assigns ModelCatalog
   global) and as Node require() (returns the module).
═══════════════════════════════════════════════════════════════════ */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ModelCatalog = factory();
    root.LLM_MODELS = root.ModelCatalog.LLM_MODELS;
    root.LLM_PROVIDERS = root.ModelCatalog.LLM_PROVIDERS;
  }
}(typeof self !== 'undefined' ? self : this, function () {

  /* ── Catalog ──────────────────────────────────────────────────
     The 12 entries below match TokenConfig.MODELS (which is the
     SSOT for pool + weight). This catalog adds presentation-only
     fields like provider, speed, quality, and description copy.
     Capability flags drive prompt-panel attachment gating; `search`
     marks a model whose provider can search the web for it (nice-ai's
     SEARCH_PROVIDERS). */
  /* context: the most input a message can send, in the model's own tokens
     (the NICE chat's context meter, ContextMeter), from each maker's page
     for the upstream model nice-ai calls, read 2026-12-04:
       Gemini 3.5 Flash-Lite 1,048,576 input (aistudio.google.com/docs/models/gemini-3.5-flash-lite)
       Gemini 4 Carbon 1,048,576, shared with the reply (…/gemini-4-carbon)
       Gemma 4 31B "256K" (gemma.ai model card; no exact count given)
       GPT-6 Luna, 6.1 Terra, 6.2 Sol, 6.2 Astra: max input 922,000 of a
         1,050,000 window (developers.openai.com/api/docs/models/…)
       Claude Haiku, Sonnet, Opus 5.5 and Fable 5.2: 1M, shared with the
         reply, no beta header (platform.claude.com …/context-windows)
       Grok 4.7 500,000 (docs.grok.com/developers/models/grok-4.7)
       GPT-OSS 120B on Groq 131,072 (console.groq.com/docs/model/openai/gpt-oss-120b)
       DeepSeek Flash "1M" (api-docs.deepseek.com/quick_start/pricing)
       Kimi K3.1 Pro 1,048,576 (platform.kimi.ai/docs/pricing/chat)
       Mistral Large 4 "1M", Small 4 "256K" (docs.mistral.ai/models/…)
       Nemotron 3.5 Super 262,144 (build.nvidia.com's page for it, read 2026-12-24)
     Rounded figures are taken as the round number (1M as 1,000,000). */
  const MODEL_CATALOG = [
    // 2026-11-28 lineup: ids stay so saved chats, agents and settings keep
    // working; nice-ai's *_MODEL_MAP sends each to the model named here.
    // `was` keeps the old names, which saved replies carry as their label.
    // ── Free tier (Gemini 3.5 Flash-Lite, included for everyone)
    { id: 'gemini-2-5-flash', name: 'Gemini 3.5 Flash-Lite', provider: 'Google', speed: 'fastest', quality: 'good',     desc: 'High-volume scaling. Best-in-class economics. Always free.', context: 1048576, icon: 'circle', vision: true,  pdf: true,  audio: true,  video: true, search: true, was: ['Gemini 2.5 Flash'] },
    // Gemma 4 31B: Google's open-weight model, free on the Gemini API (upstream
    // gemma-4-31b-it). Google offers it no Search grounding.
    { id: 'gemma-4-31b',      name: 'Gemma 4 31B',       provider: 'Google',    speed: 'fast',    quality: 'good',      desc: 'Google\'s open-weight model. Free for everyone, and it reads images.', context: 256000, icon: 'circle', vision: true,  pdf: false, audio: false, video: false, open: true, docs: 'https://ai.google.dev/gemma/docs' },

    // ── Standard pool (Pro)
    { id: 'gpt-5-mini',       name: 'GPT-6 Luna',        provider: 'OpenAI',    speed: 'fast',    quality: 'good',      desc: 'Low-cost, reliable general intelligence. 1M context.',        context: 922000, icon: 'circle', vision: true,  pdf: false, audio: false, video: false, search: true, was: ['GPT-5 mini'] },
    // GPT-OSS 120B replaced Llama 4 Scout 2026-07-26: Groq deprecated
    // llama-4-scout on 2026-06-17 and recommends this as the migration
    // target. Open-weights OpenAI model served on Groq hardware with the
    // GROQ_API_KEY; vision stays false (no image support on this host).
    { id: 'gpt-oss-120b',     name: 'GPT-OSS 120B',      provider: 'OpenAI',    speed: 'fastest', quality: 'good',      desc: 'Open-weights frontier reasoning on Groq silicon. 128K context.',     context: 131072, icon: 'circle', vision: false, pdf: false, audio: false, video: false, search: true, open: true, docs: 'https://openai.com/open-models/' },
    // xAI supports vision upstream, but it is not smoke-tested through
    // nice-ai's OpenAI-compat translator yet; flip once verified.
    { id: 'grok-4-3',         name: 'Grok 4.7',          provider: 'xAI',       speed: 'fast',    quality: 'excellent', desc: '500K token context and always-on reasoning. Real-time research.',    context: 500000, icon: 'circle', vision: false, pdf: false, audio: false, video: false, search: true, was: ['Grok 4.3'] },
    { id: 'deepseek-v4-flash', name: 'DeepSeek V4.1 Flash', provider: 'DeepSeek',  speed: 'fast',    quality: 'excellent', desc: 'Frontier open-source intelligence at commodity prices. 1M context.', context: 1000000, icon: 'circle', vision: false, pdf: false, audio: false, video: false, search: true, was: ['DeepSeek V4 Flash'], open: true },
    // Kimi supports visual input upstream, but the image passthrough is
    // not smoke-tested through nice-ai yet. Flip vision once verified.
    { id: 'kimi-k2-6',        name: 'Kimi K3.1 Pro',     provider: 'Moonshot AI', speed: 'slow',   quality: 'excellent', desc: 'Agentic open-source model built for long-horizon tool work.',        context: 1048576, icon: 'circle', vision: false, pdf: false, audio: false, video: false, was: ['Kimi K2.6'], open: true },
    { id: 'gpt-6-1-terra',    name: 'GPT-6.1 Terra',     provider: 'OpenAI',    speed: 'fast',    quality: 'excellent', desc: 'OpenAI\'s mid-range model, between Luna and Sol. Coding and computer use.', context: 922000, icon: 'circle', vision: true,  pdf: false, audio: false, video: false, search: true },
    { id: 'claude-5-5-haiku', name: 'Claude Haiku 5.5',  provider: 'Anthropic', speed: 'fastest', quality: 'good',      desc: 'Anthropic\'s fastest model. Quick answers and everyday tasks.',      context: 1000000, icon: 'circle', vision: true,  pdf: true,  audio: false, video: false, search: true },
    { id: 'nemotron-3-super', name: 'Nemotron 3.5 Super', provider: 'NVIDIA',    speed: 'fast',    quality: 'good',      desc: 'Efficient open reasoning. 120B parameters, 12B active per pass.',    context: 262144, icon: 'circle', vision: false, pdf: false, audio: false, video: false, open: true },
    // Mistral's open-weight models, on Mistral's own API (pinned upstream
    // mistral-large-4-0 / mistral-small-2603 in nice-ai).
    { id: 'mistral-large-4',  name: 'Mistral Large 4',   provider: 'Mistral AI', speed: 'medium', quality: 'excellent', desc: 'Mistral\'s open-weight flagship. Long context, and it reads images.', context: 1000000, icon: 'circle', vision: true,  pdf: false, audio: false, video: false, open: true },
    { id: 'mistral-small-4',  name: 'Mistral Small 4',   provider: 'Mistral AI', speed: 'fast',   quality: 'good',      desc: 'Mistral\'s small open model. Quick and inexpensive, and it reads images.', context: 256000, icon: 'circle', vision: true,  pdf: false, audio: false, video: false, open: true },

    // ── Claude (paid, from the credit)
    { id: 'claude-4-6-sonnet', name: 'Claude Sonnet 5.5', provider: 'Anthropic', speed: 'fast',    quality: 'excellent', desc: 'Best balance of speed, cost, and intelligence. Production default.', context: 1000000, icon: 'circle', vision: true,  pdf: true,  audio: false, video: false, search: true, was: ['Claude 4.6 Sonnet'] },
    { id: 'claude-4-7-opus',   name: 'Claude Opus 5.5',   provider: 'Anthropic', speed: 'slow',    quality: 'best',      desc: 'Expert writing and nuanced synthesis. Premium flagship.',            context: 1000000, icon: 'circle', vision: true,  pdf: true,  audio: false, video: false, search: true, was: ['Claude 4.7 Opus'] },
    { id: 'claude-5-2-fable',  name: 'Claude Fable 5.2',  provider: 'Anthropic', speed: 'slow',    quality: 'best',      desc: 'Anthropic\'s most capable model, for the hardest reasoning and long agent work.', context: 1000000, icon: 'circle', vision: true,  pdf: true,  audio: false, video: false, search: true },

    // ── Flagships (paid, from the credit)
    { id: 'gpt-5-4-pro',      name: 'GPT-6.2 Astra',     provider: 'OpenAI',    speed: 'medium',  quality: 'best',      desc: 'Complex reasoning and coding, multimodal. OpenAI\'s large model.',        context: 922000, icon: 'circle', vision: true,  pdf: false, audio: false, video: false, search: true, was: ['GPT-5.4 Pro'] },
    { id: 'openai-o3',        name: 'GPT-6.2 Sol',       provider: 'OpenAI',    speed: 'medium',  quality: 'best',      desc: 'Frontier reasoning and STEM solving at a working price.',       context: 922000, icon: 'circle', vision: true,  pdf: false, audio: false, video: false, search: true, was: ['OpenAI o3'] },
    { id: 'gemini-2-5-pro',   name: 'Gemini 4 Carbon',   provider: 'Google',    speed: 'medium',  quality: 'excellent', desc: 'Native multimodal synthesis. 1M+ token context window.',             context: 1048576, icon: 'circle', vision: true,  pdf: true,  audio: true,  video: true, search: true, was: ['Gemini 2.5 Pro'] },
  ];

  function getById(id) {
    return MODEL_CATALOG.find(m => m.id === id) || null;
  }

  /* Open-weight: the maker publishes the model's weights, so anyone can run
     it. The catalog's are flagged `open`. On the user's own keys it goes by
     model: DeepSeek's are open; Moonshot's Kimi K models are open and its
     older moonshot-v1 ones aren't; Google's Gemma is open where Gemini isn't.
     Groq and NVIDIA host models from many makers, so a model there is open
     by its maker and family, not by the host. Checked 2026-12-04 against
     each maker's model card (every chat model both listed then publishes its
     weights; MiniMax M2.7 only for non-commercial use, which still counts).
     A maker not on the list reads as closed until it is checked. Ids are
     "publisher/model" (NVIDIA, some of Groq's) or bare (Groq's Llama).
     Makers of both open and closed models count only for their open
     families: Google's Gemma, OpenAI's GPT-OSS, Mistral's open ones (not
     Medium or Saba), Meta's Llama and its Muse "-open" models. */
  const OPEN_PUBLISHERS = new Set([
    'nvidia', 'qwen', 'moonshotai', 'minimaxai', 'stepfun-ai', 'poolside', 'thinkingmachines',
    'z-ai', 'zai-org', 'deepseek-ai',
  ]);
  // Mistral's open-weight families (Medium, Saba and the Magistral Medium are API-only).
  const MISTRAL_OPEN = /^(mistral-(large-4|small|nemo|7b)|mixtral|ministral|devstral|magistral-small|pixtral-12b|codestral-mamba)/;
  // A maker of both open and closed models: only its open families.
  const OPEN_FAMILY = {
    google: /^gemma/,
    openai: /^gpt-oss/,
    mistralai: MISTRAL_OPEN,
    'meta-llama': /^llama/,
    meta: /^llama/,
    'meta-models': /(^llama|-open\b)/,
  };
  function _openOnHost(model) {
    const at = model.indexOf('/');
    if (at > 0) {
      const pub = model.slice(0, at), name = model.slice(at + 1);
      if (OPEN_FAMILY[pub]) return OPEN_FAMILY[pub].test(name);
      return OPEN_PUBLISHERS.has(pub);
    }
    return /^(llama|gemma|gpt-oss|qwen|deepseek)/.test(model) || MISTRAL_OPEN.test(model);
  }

  function isOpen(id) {
    if (typeof id === 'string' && id.startsWith('byo:')) {
      const rest = id.slice(4), at = rest.indexOf(':');
      const provider = rest.slice(0, at), model = rest.slice(at + 1).toLowerCase();
      if (at <= 0 || !model) return false;
      if (provider === 'groq' || provider === 'nvidia') return _openOnHost(model);
      if (provider === 'deepseek') return true;
      if (provider === 'moonshot') return /^kimi-k\d/.test(model);
      if (provider === 'google') return /^gemma/.test(model);
      // A server the user added (desktop/llm-host.js: 'c' + 8 letters or
      // digits). One on their own computer or network runs open weights,
      // whatever the model is called; one in the cloud is judged by name.
      if (/^c[a-z0-9]{8}$/.test(provider)) {
        if (typeof OwnKeys !== 'undefined' && OwnKeys.isLocal && OwnKeys.isLocal(provider)) return true;
        return _openOnHost(model);
      }
      return false;
    }
    const m = getById(id);
    return !!(m && m.open);
  }

  function listProviders() {
    return [...new Set(MODEL_CATALOG.map(m => m.provider))];
  }

  /* ── Provider colors ──────────────────────────────────────────
     Agent cards on the crew view are framed in their model's provider
     color, so a glance shows which model does which job. Fixed across
     themes, like card colors always were. */
  const PROVIDER_COLORS = {
    'Google':      '#4f8df5',
    'Anthropic':   '#d97757',
    'OpenAI':      '#19a37f',
    'xAI':         '#9aa0a6',
    'DeepSeek':    '#6d7cfe',
    'Moonshot AI': '#8b6cff',
    'NVIDIA':      '#76b900',
    'Mistral AI':  '#fa520f',
  };
  const FALLBACK_COLOR = '#94a3b8';

  // Each maker's logo in the app's icon sprite (#icon-<name> in index.html).
  // xAI has none there yet, so its cards show a lettered mark.
  const PROVIDER_ICONS = {
    'Google':      'brand-google',
    'Anthropic':   'brand-anthropic',
    'OpenAI':      'brand-openai',
    'DeepSeek':    'brand-deepseek',
    'Moonshot AI': 'brand-moonshot',
    'NVIDIA':      'brand-nvidia',
    'Mistral AI':  'brand-mistral',
  };
  function providerIcon(provider) {
    return PROVIDER_ICONS[provider] || null;
  }

  // Where each maker documents its models (a model's own `docs` wins).
  const PROVIDER_DOCS = {
    'Google':      'https://aistudio.google.com/docs/models',
    'Anthropic':   'https://platform.claude.com/docs/en/models/overview',
    'OpenAI':      'https://developers.openai.com/api/docs/models',
    'xAI':         'https://docs.grok.com/developers/models',
    'DeepSeek':    'https://api-docs.deepseek.com/',
    'Moonshot AI': 'https://platform.kimi.ai/docs/introduction',
    'NVIDIA':      'https://build.nvidia.com/models',
    'Mistral AI':  'https://docs.mistral.ai/models',
  };
  function docsUrl(id) {
    const m = getById(id);
    return m ? (m.docs || PROVIDER_DOCS[m.provider] || null) : null;
  }

  // Providers of models on the user's own keys ('byo:<provider>:<model>'),
  // by the desktop app's provider id. Groq hosts other makers' models.
  /* The same model on the maker's own API, for a user who pays with their
     own key (desktop app; OwnKeys.resolve). Mirrors nice-ai's
     ANTHROPIC_ / OPENAI_ / GEMINI_MODEL_MAP: when a client id is pointed at
     a new upstream model there, point it here too. A twin the key's model
     list doesn't have is simply not offered, so a stale entry falls back to
     tokens rather than calling a model that isn't there. No twin: the free
     models (nothing to save), GPT-5.3 Codex (the desktop app's OpenAI path
     has no Responses API) and Gemma (not on Gemini's list). */
  const OWN_KEY_TWINS = {
    'claude-5-5-haiku':  'anthropic:claude-haiku-5-5',
    'claude-4-6-sonnet': 'anthropic:claude-sonnet-5-5',
    'claude-4-7-opus':   'anthropic:claude-opus-5-5',
    'claude-5-2-fable':  'anthropic:claude-fable-5-2',
    'gpt-5-mini':        'openai:gpt-6-luna',
    'gpt-6-1-terra':     'openai:gpt-6.1-terra',
    'openai-o3':         'openai:gpt-6.2-sol',
    'gpt-5-4-pro':       'openai:gpt-6.2-astra',
    'gemini-2-5-pro':    'google:gemini-4-carbon',
  };
  /** { provider, model } of a catalog model's twin on its maker's API, or null. */
  function ownTwin(id) {
    const t = OWN_KEY_TWINS[id];
    if (!t) return null;
    const at = t.indexOf(':');
    return { provider: t.slice(0, at), model: t.slice(at + 1) };
  }

  const OWN_KEY_PROVIDERS = {
    anthropic: 'Anthropic', google: 'Google', openai: 'OpenAI', xai: 'xAI',
    deepseek: 'DeepSeek', moonshot: 'Moonshot AI', nvidia: 'NVIDIA',
  };

  function providerColor(modelId) {
    if (typeof modelId === 'string' && modelId.startsWith('byo:')) {
      return PROVIDER_COLORS[OWN_KEY_PROVIDERS[modelId.split(':')[1]]] || FALLBACK_COLOR;
    }
    const m = getById(modelId);
    return (m && PROVIDER_COLORS[m.provider]) || FALLBACK_COLOR;
  }

  /* ── The model registry most callers read ─────────────────────
     LLM_MODELS / LLM_PROVIDERS: the catalog in the shape the chat,
     Code, the agent builder and the prompt panel use (label, a
     provider id, capability flags). Browser scripts read them as
     globals of the same name. */
  const providerId = p => p.toLowerCase().replace(/\s/g, '');
  const LLM_MODELS = MODEL_CATALOG.map(m => ({
    id: m.id, label: m.name, provider: providerId(m.provider),
    vision: m.vision === true,
    pdf:    m.pdf    === true,
    audio:  m.audio  === true,
    video:  m.video  === true,
  }));
  const LLM_PROVIDERS = [...new Set(MODEL_CATALOG.map(m => m.provider))].map(p => {
    const model = MODEL_CATALOG.find(m => m.provider === p);
    return { id: providerId(p), name: p, icon: model?.icon || '🤖', color: '#666', url: '' };
  });

  return { MODEL_CATALOG, LLM_MODELS, LLM_PROVIDERS, PROVIDER_COLORS, OWN_KEY_PROVIDERS, getById, isOpen, listProviders, providerColor, providerIcon, docsUrl, ownTwin };
}));
