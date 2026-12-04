/* ═══════════════════════════════════════════════════════════════════
   NICE — Token Configuration (SSOT)
   Defines the billing-visible token pools, which pool each model
   consumes from, and how many tokens a single message on that model
   costs. The proprietary `nice-ai` edge function mirrors this exact
   structure server-side when computing debits; any change here must
   be mirrored there.

   DESIGN: "1 token" is defined as roughly "one message on a 1× model".
   Real LLM token counts are ~3× higher per message, but the user sees
   a single round-number credit unit ("1,000 tokens remaining") that
   maps cleanly to mission count. See fuelToMessages() below.

   ONE BALANCE (2026-12-03): La Forge sells tokens in packs, with no plans
   or add-ons. Every paid model draws on one balance, the `standard` pool
   (the id stays; users just see "tokens"), and runs while the balance
   covers its weight. Purchased tokens never expire. packPrice() is the
   price rule for a purchase, mirrored by nice-functions'
   _shared/token-packs.ts, which charges and credits it.
═══════════════════════════════════════════════════════════════════ */

const TokenConfig = (() => {
  /* ── The balance ──────────────────────────────────────────── */
  /* One pool: the token balance. Kept as a map so code that walks pools
     keeps working; nothing refills it monthly and no add-on unlocks it. */
  const POOLS = {
    standard: {
      id: 'standard',
      label: 'Tokens',
      description: 'Your token balance. Every paid model draws on it.',
      monthlyAllowance: 0,
      requiresAddon: null,
    },
  };

  /* ── Model → pool + weight + pricing map ──────────────────── */
  /* Weight is how many pool tokens a SINGLE message on that model
     consumes. Weights roughly mirror the provider's real cost ratio
     so every SKU stays profitable regardless of which model a user
     prefers. Models with weight 0 never debit (e.g. Gemini Flash).

     `pricing` is the per-million-token rate ($/MTok) the provider
     publishes for input and output. Used by analytics + cost views
     to estimate spend; the proprietary `nice-ai` edge function is
     the source of truth for the actual debit on each request.
     Rates fetched from each provider's published page as of May
     2026 — refresh on a quarterly cadence (or whenever a provider
     announces a price change) to keep cost analytics accurate.

     The 12 entries below correspond to the current LLM lineup; any
     model not listed is treated as `free` by isFreeModel(). */
  const MODELS = {
    // ── Free tier (no pool, always free)
    'gemini-2-5-flash':   { pool: null,       weight: 0,  tier: 'free',     pricing: { input: 0.30,  output: 2.50   } },
    'gemma-4-31b':        { pool: null,       weight: 0,  tier: 'free',     pricing: { input: 0,     output: 0      } },

    // ── Paid models: all draw on the one balance. Weights are tokens a
    // message, set so a long message (about 15K tokens in, 3K out) still
    // covers the provider's cost at 2¢ a token, the cheapest pack rate.
    'gpt-5-mini':         { pool: 'standard', weight: 1,  tier: 'standard', pricing: { input: 0.10,  output: 0.50   } },
    // Rates below are the 2026-11-28 lineup's (OpenRouter's list prices for
    // the model each id now runs; see model-catalog.js). Grok 4.7 and Kimi
    // K3.1 Pro cost several times the other standard models, hence weight 3.
    'gpt-oss-120b':       { pool: 'standard', weight: 1,  tier: 'standard', pricing: { input: 0.15,  output: 0.60   } },
    'grok-4-3':           { pool: 'standard', weight: 3,  tier: 'standard', pricing: { input: 2.00,  output: 6.00   } },
    'deepseek-v4-flash':  { pool: 'standard', weight: 1,  tier: 'standard', pricing: { input: 0.15,  output: 0.60   } },
    'kimi-k2-6':          { pool: 'standard', weight: 3,  tier: 'standard', pricing: { input: 0.24,  output: 8.40   } },
    'nemotron-3-super':   { pool: 'standard', weight: 1,  tier: 'standard', pricing: { input: 0.09,  output: 0.45   } },
    'mistral-large-4':    { pool: 'standard', weight: 2,  tier: 'standard', pricing: { input: 0.70,  output: 2.10   } },
    'mistral-small-4':    { pool: 'standard', weight: 1,  tier: 'standard', pricing: { input: 0.15,  output: 0.60   } },
    // Haiku's rate for prompts up to 100K tokens; longer prompts cost 5x.
    'claude-5-5-haiku':   { pool: 'standard', weight: 1,  tier: 'standard', pricing: { input: 0.10,  output: 0.50   } },
    // Terra costs ten times Luna on output, about Grok 4.7's rate, hence weight 3.
    'gpt-6-1-terra':      { pool: 'standard', weight: 3,  tier: 'standard', pricing: { input: 1.00,  output: 5.00   } },

    'claude-4-6-sonnet':  { pool: 'standard', weight: 4,  tier: 'standard', pricing: { input: 2.00,  output: 10.00  } },
    'claude-4-7-opus':    { pool: 'standard', weight: 8,  tier: 'standard', pricing: { input: 4.00,  output: 20.00  } },
    // Fable costs twice Opus per token, so it weighs twice Opus per message.
    'claude-5-2-fable':   { pool: 'standard', weight: 16, tier: 'standard', pricing: { input: 8.00,  output: 40.00  } },

    // 2026-11-28: these ids run GPT-6.2 Astra, GPT-6.2 Sol and Gemini 4
    // Carbon (nice-ai's model maps). Astra ties Fable as the priciest.
    'gpt-5-4-pro':        { pool: 'standard', weight: 16, tier: 'standard', pricing: { input: 8.00,  output: 40.00  } },
    'openai-o3':          { pool: 'standard', weight: 4,  tier: 'standard', pricing: { input: 2.00,  output: 10.00  } },
    // Its thinking tokens went uncounted when 6 was set; measured, its
    // default level (medium) costs 8.
    'gemini-2-5-pro':     { pool: 'standard', weight: 8,  tier: 'standard', pricing: { input: 4.00,  output: 20.00  } },
  };

  /* Effort: how hard a model thinks, on La Forge's scale low / medium /
     high / max. Mirrors nice-ai's _shared/effort.ts (nice-functions), which
     is what charges: `prices` is each level's price in tokens a message, and
     only priced levels are offered. `default` is the level the model runs at
     when none is chosen (its provider's default; null when the provider
     doesn't say). Set 2026-12-03 from 544 measured calls: a long message
     costs well under its price at 2¢ a token. Max thinks several times
     longer on the Claude models, so it costs more there. A reply that isn't
     streamed runs Max as High, at High's price (Max can outlast the
     server's time limit); the reply's own `effort` says what ran and cost. */
  const LMH = ['low', 'medium', 'high'];
  const _flat = (w, levels) => Object.fromEntries(levels.map(l => [l, w]));
  const EFFORT = {
    'claude-4-6-sonnet': { default: 'high',   prices: { ..._flat(4, LMH), max: 10 } },
    'claude-4-7-opus':   { default: 'medium', prices: { ..._flat(8, LMH), max: 16 } },
    'claude-5-2-fable':  { default: 'high',   prices: { ..._flat(16, LMH), max: 24 } },
    'claude-5-5-haiku':  { default: 'medium', prices: { ..._flat(1, LMH), max: 2 } },
    'gpt-5-mini':        { default: 'medium', prices: _flat(1, LMH) },
    'gpt-6-1-terra':     { default: 'medium', prices: _flat(3, LMH) },
    'openai-o3':         { default: null,     prices: _flat(4, LMH) },
    'gpt-5-4-pro':       { default: null,     prices: _flat(16, LMH) },
    'gemini-2-5-pro':    { default: 'medium', prices: { low: 6, medium: 8, high: 10 } },
    'grok-4-3':          { default: 'high',   prices: _flat(3, [...LMH, 'max']) },
    'gpt-oss-120b':      { default: null,     prices: _flat(1, LMH) },
    'deepseek-v4-flash': { default: 'high',   prices: _flat(1, ['low', 'high', 'max']) },
    'kimi-k2-6':         { default: 'max',    prices: _flat(3, ['low', 'high', 'max']) },
    'nemotron-3-super':  { default: 'high',   prices: _flat(1, LMH) },
    'mistral-large-4':   { default: 'high',   prices: _flat(2, LMH) },
    'mistral-small-4':   { default: null,     prices: _flat(1, ['low', 'high']) },
  };
  const EFFORT_LEVELS = ['low', 'medium', 'high', 'max'];

  /* Retired ids that still appear in usage history (fuel_usage rows,
     token_transactions, trailing-window burn math). poolFor/weightFor keep
     pricing them at their as-billed weight so analytics over the transition
     window stay honest. NOT part of MODELS: they must not surface in
     defaultEnabledModels, modelsInPool, or the Vault lineup. */
  const LEGACY_MODELS = {
    // Replaced 2026-07-26: Groq deprecated Scout; xAI retires 4.1 Fast 2026-08-15.
    // Pricing is the provider's last published rate for the id. Rows written
    // in the transition window are billed at the REPLACEMENT's rate server
    // side (nice-ai maps the retired ids upstream), so per-row USD estimates
    // over that window run low; the stored fuel_cost on each row is exact.
    'llama-4-scout':  { pool: 'standard', weight: 1, pricing: { input: 0.11, output: 0.34 } },
    'grok-4-1-fast':  { pool: 'standard', weight: 2, pricing: { input: 0.20, output: 0.50 } },
  };

  /* ── Lookups ──────────────────────────────────────────────── */

  /** Returns { pool, weight, tier } for a model, or null if unknown. */
  function getModel(modelId) {
    return MODELS[modelId] || null;
  }

  /** Returns the pool id a model belongs to, or null (free model). */
  function poolFor(modelId) {
    return (MODELS[modelId] || LEGACY_MODELS[modelId])?.pool || null;
  }

  /** Returns the message weight for a model, or 0 if free/unknown. With an
      effort level the model offers, that level's price. */
  function weightFor(modelId, level) {
    const p = level && EFFORT[modelId]?.prices[level];
    if (p) return p;
    return (MODELS[modelId] || LEGACY_MODELS[modelId])?.weight || 0;
  }

  /** The effort levels a model offers, lowest first ([] for none). Max
      runs only on a streamed reply (the server runs it as High otherwise),
      so it is listed only when `streamed` is set. */
  function effortLevels(modelId, { streamed = false } = {}) {
    const e = EFFORT[modelId];
    return e ? EFFORT_LEVELS.filter(l => l in e.prices && (l !== 'max' || streamed)) : [];
  }

  /** The level a model runs at when none is chosen, or null. */
  function effortDefault(modelId) {
    return EFFORT[modelId]?.default || null;
  }

  /** Returns true if this model never debits any pool. */
  function isFreeModel(modelId) {
    const m = MODELS[modelId] || LEGACY_MODELS[modelId];
    return !m || m.pool === null || m.weight === 0;
  }

  /** Returns the per-million-token { input, output } rates for a model,
      or null if unknown. Callers should canonicalize stale aliases
      (via LLMConfig.canonicalize) before lookup. */
  function pricingFor(modelId) {
    return (MODELS[modelId] || LEGACY_MODELS[modelId])?.pricing || null;
  }

  /** Returns the list of model ids that consume from a given pool. */
  function modelsInPool(poolId) {
    return Object.keys(MODELS).filter(k => MODELS[k].pool === poolId);
  }

  /** Returns the monthly allowance Pro (or an addon) grants for a pool. */
  function monthlyAllowance(poolId) {
    return POOLS[poolId]?.monthlyAllowance || 0;
  }

  /** Returns the addon id required to unlock a pool, or null if included in Pro. */
  function requiredAddon(poolId) {
    return POOLS[poolId]?.requiresAddon || null;
  }

  /* ── Balance helpers ──────────────────────────────────────── */
  /* The `pools` column on token_balances is shaped:
       { [poolId]: { allowance, used, purchased } }
     `allowance` is the current period grant; `used` burns down as
     the user runs messages; `purchased` is the top-up balance that
     layers underneath (spent after allowance is exhausted, never
     resets). */

  /** Total remaining tokens in a pool: allowance left + purchased. */
  function remainingInPool(pools, poolId) {
    const p = pools?.[poolId];
    if (!p) return 0;
    const allowanceLeft = Math.max(0, (p.allowance || 0) - (p.used || 0));
    return allowanceLeft + (p.purchased || 0);
  }

  /** Estimate how many messages of a model a user can still run. */
  function messagesRemainingFor(pools, modelId, level) {
    if (isFreeModel(modelId)) return Infinity;
    const pool = poolFor(modelId);
    const weight = weightFor(modelId, level);
    if (!pool || weight <= 0) return Infinity;
    return Math.floor(remainingInPool(pools, pool) / weight);
  }

  /** Can a user send at least one message on a model right now? */
  function canRunModel(pools, modelId, addons = [], level) {
    if (isFreeModel(modelId)) return true;
    const pool = poolFor(modelId);
    const addon = requiredAddon(pool);
    if (addon && !addons.includes(addon)) return false;
    return messagesRemainingFor(pools, modelId, level) >= 1;
  }

  /** Compute the debit that results from sending one message on a model.
      Returns { pool, amount } or null for free models. The actual
      debit against DB state happens in the proprietary nice-ai edge
      function; this helper lets the UI preview costs consistently. */
  function previewDebit(modelId, level) {
    if (isFreeModel(modelId)) return null;
    return { pool: poolFor(modelId), amount: weightFor(modelId, level) };
  }

  /** SSOT for the default `enabled_models` map. With one token balance
      and no plans, every model starts on: free ones always, paid ones run
      while the balance covers them (nice-ai checks). The arguments are
      left from the plan days and ignored. */
  function defaultEnabledModels() {
    const out = {};
    for (const modelId of Object.keys(MODELS)) out[modelId] = true;
    return out;
  }

  /** A fresh empty balance: one pool, nothing in it. */
  function initialPools() {
    const out = {};
    for (const poolId of Object.keys(POOLS)) out[poolId] = { allowance: 0, used: 0, purchased: 0 };
    return out;
  }

  /* ── Buying tokens ────────────────────────────────────────── */
  /* The price rule for a purchase. Mirrors nice-functions'
     _shared/token-packs.ts, which charges and credits it, so the slider
     shows exactly what Stripe will take. Tokens come in hundreds from 100
     to 50,000 ($1,000); 2.5¢ a token up to 400, falling in straight lines
     through the packs to 2¢ from 2,500 on. */
  const TOKENS_MIN = 100, TOKENS_MAX = 50000, TOKENS_STEP = 100;

  /* The amounts the Billing slider stops at: every 100 up to 5,000, every
     500 up to 20,000, every 1,000 up to 50,000. Fine where most people buy,
     and still a short drag to $1,000. Each is a valid purchase. */
  const BUY_STOPS = (() => {
    const out = [];
    for (let n = 100; n <= 5000; n += 100) out.push(n);
    for (let n = 5500; n <= 20000; n += 500) out.push(n);
    for (let n = 21000; n <= TOKENS_MAX; n += 1000) out.push(n);
    return out;
  })();
  const PACKS = [{ tokens: 400, cents: 1000 }, { tokens: 1100, cents: 2500 }, { tokens: 2500, cents: 5000 }];
  const RATE_POINTS = [[400, 2.5], [1100, 25 / 11], [2500, 2.0]];

  function validTokens(n) {
    return Number.isInteger(n) && n >= TOKENS_MIN && n <= TOKENS_MAX && n % TOKENS_STEP === 0;
  }

  /** Cents a token at a purchase of `n` tokens. */
  function rateCents(n) {
    const [first, ...rest] = RATE_POINTS;
    if (n <= first[0]) return first[1];
    let prev = first;
    for (const pt of rest) {
      if (n <= pt[0]) return prev[1] + (n - prev[0]) / (pt[0] - prev[0]) * (pt[1] - prev[1]);
      prev = pt;
    }
    return prev[1];
  }

  /** What `n` tokens cost, in whole cents. */
  /* ── Price by size ──
     A message's price covers its input up to the model's block; each
     further block, or part of one, adds the price again (same model, same
     effort level). Mirrors nice-ai's _shared/blocks.ts exactly (the same
     block sizes and the same estimate, checked by the same test vectors):
     change both together. The estimate: the conversation's messages, the
     system prompt left out, at 4 characters a token, an image at
     IMAGE_TOKENS and any other attached file at FILE_TOKENS. */
  const BLOCK_TOKENS = {
    'gemini-2-5-pro': 4000,
    'claude-4-6-sonnet': 8000, 'claude-4-7-opus': 8000, 'claude-5-2-fable': 8000,
    'gpt-5-4-pro': 8000, 'openai-o3': 8000, 'grok-4-3': 8000,
    'gpt-6-1-terra': 16000, 'mistral-large-4': 16000, 'gpt-5-3-codex': 16000,
    'gpt-oss-120b': 32000, 'deepseek-v4-flash': 32000, 'kimi-k2-6': 32000, 'mistral-small-4': 32000,
    'gpt-5-mini': 64000, 'claude-5-5-haiku': 64000, 'nemotron-3-super': 64000,
  };
  const CHARS_PER_TOKEN = 4;
  const IMAGE_TOKENS = 1600;
  const FILE_TOKENS = 3000;

  function _partTokens(p) {
    if (typeof p === 'string') return { chars: p.length, extra: 0 };
    if (!p || typeof p !== 'object') return { chars: 0, extra: 0 };
    const t = p.type;
    if (t === 'text') return { chars: String(p.text == null ? '' : p.text).length, extra: 0 };
    if (t === 'image_url' || t === 'image') return { chars: 0, extra: IMAGE_TOKENS };
    if (t === 'document' || t === 'media' || t === 'file' || t === 'input_audio') return { chars: 0, extra: FILE_TOKENS };
    if (t === 'tool_use') return { chars: JSON.stringify(p.input || {}).length + String(p.name == null ? '' : p.name).length, extra: 0 };
    if (t === 'tool_result') {
      const c = p.content;
      if (Array.isArray(c)) return c.map(_partTokens).reduce((a, b) => ({ chars: a.chars + b.chars, extra: a.extra + b.extra }), { chars: 0, extra: 0 });
      return { chars: typeof c === 'string' ? c.length : JSON.stringify(c == null ? '' : c).length, extra: 0 };
    }
    return { chars: 0, extra: 0 };
  }

  /** The estimated input tokens of a conversation, its system messages left out. */
  function estimateInputTokens(messages) {
    if (!Array.isArray(messages)) return 0;
    let chars = 0, extra = 0;
    for (const m of messages) {
      if (!m || typeof m !== 'object' || m.role === 'system') continue;
      const parts = Array.isArray(m.content) ? m.content : [m.content];
      for (const p of parts) { const t = _partTokens(p); chars += t.chars; extra += t.extra; }
    }
    return Math.ceil(chars / CHARS_PER_TOKEN) + extra;
  }

  /** How many of the model's blocks a message's input takes (at least 1). */
  function inputBlocks(modelId, messages) {
    const block = BLOCK_TOKENS[modelId];
    if (!block) return 1;
    return Math.max(1, Math.ceil(estimateInputTokens(messages) / block));
  }

  /** The model's block in tokens, or 0 when it has none (free, or unknown). */
  const blockTokens = (modelId) => BLOCK_TOKENS[modelId] || 0;

  function packPrice(n) {
    return Math.round(n * rateCents(n));
  }

  return {
    POOLS, MODELS,
    getModel, poolFor, weightFor, isFreeModel, modelsInPool, pricingFor,
    EFFORT_LEVELS, effortLevels, effortDefault,
    monthlyAllowance, requiredAddon,
    remainingInPool, messagesRemainingFor, canRunModel, previewDebit,
    initialPools, defaultEnabledModels,
    TOKENS_MIN, TOKENS_MAX, TOKENS_STEP, BUY_STOPS, PACKS, validTokens, rateCents, packPrice,
    BLOCK_TOKENS, estimateInputTokens, inputBlocks, blockTokens,
  };
})();

// Expose for tests / edge function mirroring
if (typeof module !== 'undefined' && module.exports) module.exports = TokenConfig;
