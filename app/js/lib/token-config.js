/* ═══════════════════════════════════════════════════════════════════
   NICE — Billing configuration (SSOT)
   Which models are free, what the paid ones cost, and what a purchase
   of credit gets.

   BILLING BY REAL TOKENS (Ben, 2026-12-04): a paid reply costs the text
   tokens it really used, at the model provider's rate × MARKUP, from one
   balance in dollars kept in micros (1,000,000 = $1). nice-ai charges it
   (nice-functions _shared/credit.ts): it holds the most a reply could cost
   at send and charges what it used at the end, thinking as output and
   cached input at the provider's cached rate. The rates here mirror
   nice-ai's MODEL_PRICING; change both together. Purchases are whole
   dollars with a volume bonus (bonusCents), mirrored by nice-functions'
   _shared/credit-packs.ts, which credits them.
═══════════════════════════════════════════════════════════════════ */

const TokenConfig = (() => {
  /* One balance: every paid model draws on it, and a free one on none. */
  const POOLS = {
    standard: { id: 'standard', label: 'Credit' },
  };

  /* ── Models ───────────────────────────────────────────────── */
  /* `pricing` is the provider's published rate in $ per 1M tokens for input
     and output, as nice-ai's MODEL_PRICING has it, and `long` what the
     maker asks instead for the whole of a message that sends more than
     `over` tokens (LONG_PRICING). La Forge charges it × MARKUP. Free models
     have no pool and cost nothing. Any model not listed is treated as free
     by isFreeModel(). */
  const MARKUP = 2;
  const MODELS = {
    // ── Free
    'gemini-2-5-flash':   { pool: null,       tier: 'free',     pricing: { input: 0.30,  output: 2.50   } },
    'gemma-4-31b':        { pool: null,       tier: 'free',     pricing: { input: 0,     output: 0      } },

    // ── Paid: all draw on the one balance.
    'gpt-5-mini':         { pool: 'standard', tier: 'standard', pricing: { input: 0.10,  output: 0.50, long: { over: 272_000, input: 0.20, output: 0.75 } } },
    'gpt-oss-120b':       { pool: 'standard', tier: 'standard', pricing: { input: 0.33,  output: 0.71   } },
    'grok-4-3':           { pool: 'standard', tier: 'standard', pricing: { input: 2.00,  output: 6.00, long: { over: 199_999, input: 4.00, output: 12.00 } } },
    'deepseek-v4-flash':  { pool: 'standard', tier: 'standard', pricing: { input: 0.15,  output: 0.60   } },
    'kimi-k2-6':          { pool: 'standard', tier: 'standard', pricing: { input: 2.00,  output: 10.00  } },
    'mistral-large-4':    { pool: 'standard', tier: 'standard', pricing: { input: 0.70,  output: 2.10   } },
    'mistral-small-4':    { pool: 'standard', tier: 'standard', pricing: { input: 0.15,  output: 0.60   } },
    'claude-5-5-haiku':   { pool: 'standard', tier: 'standard', pricing: { input: 0.10,  output: 0.50, long: { over: 100_000, input: 0.50, output: 2.50 } } },
    'gpt-6-1-terra':      { pool: 'standard', tier: 'standard', pricing: { input: 1.00,  output: 5.00, long: { over: 272_000, input: 2.00, output: 7.50 } } },
    'claude-4-6-sonnet':  { pool: 'standard', tier: 'standard', pricing: { input: 2.00,  output: 10.00  } },
    'claude-4-7-opus':    { pool: 'standard', tier: 'standard', pricing: { input: 4.00,  output: 20.00  } },
    'claude-5-2-fable':   { pool: 'standard', tier: 'standard', pricing: { input: 8.00,  output: 40.00  } },
    // These ids run GPT-6.2 Astra, GPT-6.2 Sol and Gemini 4 Carbon (nice-ai's model maps).
    'gpt-5-4-pro':        { pool: 'standard', tier: 'standard', pricing: { input: 8.00,  output: 40.00, long: { over: 272_000, input: 16.00, output: 60.00 } } },
    'openai-o3':          { pool: 'standard', tier: 'standard', pricing: { input: 2.00,  output: 10.00, long: { over: 272_000, input: 4.00, output: 15.00 } } },
    'gemini-2-5-pro':     { pool: 'standard', tier: 'standard', pricing: { input: 4.00,  output: 20.00  } },
  };

  /* Effort: how hard a model thinks, on La Forge's scale low / medium /
     high / max. Mirrors the levels in nice-ai's _shared/effort.ts. Thinking
     is charged as output, so a level has no price of its own: higher effort
     costs more by thinking longer. `default` is the level the model runs at
     when none is chosen: its provider's default (null when it doesn't say),
     or the low nice-ai sends Kimi, Mistral Large 4 and Grok, which at their
     own can spend the whole reply, or minutes, thinking.
     Max runs only on a streamed reply (nice-ai runs it as High otherwise). */
  const LMH = ['low', 'medium', 'high'];
  const EFFORT = {
    'claude-4-6-sonnet': { default: 'high',   levels: [...LMH, 'max'] },
    'claude-4-7-opus':   { default: 'medium', levels: [...LMH, 'max'] },
    'claude-5-2-fable':  { default: 'high',   levels: [...LMH, 'max'] },
    'claude-5-5-haiku':  { default: 'medium', levels: [...LMH, 'max'] },
    'gpt-5-mini':        { default: 'medium', levels: LMH },
    'gpt-6-1-terra':     { default: 'medium', levels: LMH },
    'openai-o3':         { default: null,     levels: LMH },
    'gpt-5-4-pro':       { default: null,     levels: LMH },
    'gemini-2-5-pro':    { default: 'medium', levels: LMH },
    'grok-4-3':          { default: 'low',    levels: [...LMH, 'max'] },
    'gpt-oss-120b':      { default: null,     levels: LMH },
    'deepseek-v4-flash': { default: 'high',   levels: ['low', 'high', 'max'] },
    'kimi-k2-6':         { default: 'low',    levels: ['low', 'high', 'max'] },
    'mistral-large-4':   { default: 'low',    levels: LMH },
    'mistral-small-4':   { default: null,     levels: ['low', 'high'] },
  };
  const EFFORT_LEVELS = ['low', 'medium', 'high', 'max'];

  /* Retired ids that still appear in usage history (fuel_usage rows). Priced
     so analytics over the transition window stay honest; NOT part of
     MODELS, so they never surface in the lineup. */
  const LEGACY_MODELS = {
    'llama-4-scout':  { pool: 'standard', pricing: { input: 0.11, output: 0.34 } },
    'grok-4-1-fast':  { pool: 'standard', pricing: { input: 0.20, output: 0.50 } },
    'nemotron-3-super': { pool: 'standard', pricing: { input: 0.09, output: 0.45 } },
  };

  /* ── Lookups ──────────────────────────────────────────────── */

  function getModel(modelId) { return MODELS[modelId] || null; }

  /** The pool id a model draws on, or null (free model). */
  function poolFor(modelId) {
    return (MODELS[modelId] || LEGACY_MODELS[modelId])?.pool || null;
  }

  /** True if this model never costs anything. */
  function isFreeModel(modelId) {
    const m = MODELS[modelId] || LEGACY_MODELS[modelId];
    return !m || m.pool === null;
  }

  /** The provider's { input, output } rates in $ per 1M tokens, or null. */
  function pricingFor(modelId) {
    return (MODELS[modelId] || LEGACY_MODELS[modelId])?.pricing || null;
  }

  /* What nice-ai said a model costs now, where that is more than MODELS
     has: the page was open, or the app not updated, when it went up. Shown
     and sent (shown_rates) from then on. */
  const _raised = {};
  function raiseRate(modelId, rates) {
    const of = (r) => { const input = Number(r && r.input), output = Number(r && r.output); return input > 0 && output > 0 ? { input, output } : null; };
    const now = of(rates), long = of(rates && rates.long), over = Number(long && rates.long.over);
    if (rateFor(modelId) && now) _raised[modelId] = { ...now, ...(over > 0 ? { long: { over, ...long } } : {}) };
  }

  /** La Forge's rates in $ per 1M tokens (the provider's × MARKUP), with
      `long` where a very long message costs more; null for a free model. */
  function rateFor(modelId) {
    if (isFreeModel(modelId)) return null;
    if (_raised[modelId]) return { ..._raised[modelId] };
    const p = pricingFor(modelId);
    const ours = (r) => ({ input: r.input * MARKUP, output: r.output * MARKUP });
    return p ? { ...ours(p), ...(p.long ? { long: { over: p.long.over, ...ours(p.long) } } : {}) } : null;
  }

  /** What `input` and `output` tokens cost on a model, in micros (rounded up). */
  function costMicros(modelId, input, output) {
    const all = rateFor(modelId);
    if (!all) return 0;
    const r = all.long && input > all.long.over ? all.long : all;
    return Math.ceil(Math.max(0, input || 0) * r.input + Math.max(0, output || 0) * r.output);
  }

  /** The effort levels a model offers, lowest first ([] for none); Max only when `streamed`. */
  function effortLevels(modelId, { streamed = false } = {}) {
    const e = EFFORT[modelId];
    return e ? EFFORT_LEVELS.filter(l => e.levels.includes(l) && (l !== 'max' || streamed)) : [];
  }

  /** The level a model runs at when none is chosen, or null. */
  function effortDefault(modelId) {
    return EFFORT[modelId]?.default || null;
  }

  /* ── Estimates ────────────────────────────────────────────── */
  /* The input a conversation holds, at 4 characters a token (3 on Claude,
     whose tokens hold less: Anthropic gives 2.5 over all text), and a file at
     what it holds on that model (FileTokens), or where nothing can be read
     of it, an image at IMAGE_TOKENS and any other at FILE_TOKENS
     (estimateInputTokens, for the context meter: its system messages left
     out). */
  const charsPerToken = (model) => (/^claude/.test(model || '') ? 3 : 4);
  const IMAGE_TOKENS = 1600;
  const FILE_TOKENS = 3000;
  /* A text's length as the count takes it: a character of Chinese, Japanese
     or Korean is most of a token by itself, so it counts as three (nice-ai's
     _shared/blocks.ts counts the same way). */
  const _charsOf = (text) => text.length + 2 * text.replace(/[^\u2e80-\uffff]+/g, '').length;
  /* What a message costs before it goes (estimateMicros) errs a little high,
     as nice-ai's hold does (_shared/credit.ts creditInputEstimate): it
     counts everything sent, the system prompt and the tools' schemas too,
     plus the lines nice-ai adds to every system prompt
     (SERVER_SYSTEM_CHARS: its house style and the date), with INPUT_MARGIN,
     since code and other languages take more tokens than prose. The reply
     is unknown until it ends, so it allows REPLY_ALLOWANCE_TOKENS: more than
     9 in 10 replies wrote on most paid models (fuel_usage, December 2026). */
  const INPUT_MARGIN = 1.25;
  const SERVER_SYSTEM_CHARS = 150;
  const REPLY_ALLOWANCE_TOKENS = 1000;
  /* A short message, for "about $0.0003 a short message" in the menus. */
  const SHORT_MESSAGE = { input: 100, output: 300 };
  /* Above this Code asks before a step, and the chat before a retry or a
     send with connectors on. 5¢ (Ben, 2026-12-04). */
  const ESTIMATE_LINE_MICROS = 50_000;

  const _fileTokens = (part, model, flat) => (part && part.url && typeof FileTokens !== 'undefined' && FileTokens.of(part.url, model)) || flat;

  function _partTokens(p, model) {
    if (typeof p === 'string') return { chars: _charsOf(p), extra: 0 };
    if (!p || typeof p !== 'object') return { chars: 0, extra: 0 };
    const t = p.type;
    if (t === 'text') return { chars: _charsOf(String(p.text == null ? '' : p.text)), extra: 0 };
    if (t === 'image_url' || t === 'image') return { chars: 0, extra: _fileTokens(p.image_url, model, IMAGE_TOKENS) };
    if (t === 'document' || t === 'media' || t === 'file' || t === 'input_audio') return { chars: 0, extra: _fileTokens(p.document || p.media, model, FILE_TOKENS) };
    if (t === 'tool_use') return { chars: _charsOf(JSON.stringify(p.input || {})) + String(p.name == null ? '' : p.name).length, extra: 0 };
    if (t === 'tool_result') {
      const c = p.content;
      if (Array.isArray(c)) return c.map(x => _partTokens(x, model)).reduce((a, b) => ({ chars: a.chars + b.chars, extra: a.extra + b.extra }), { chars: 0, extra: 0 });
      return { chars: _charsOf(typeof c === 'string' ? c : JSON.stringify(c == null ? '' : c)), extra: 0 };
    }
    return { chars: 0, extra: 0 };
  }

  /** The estimated input tokens of a conversation on a model, its system messages left out. */
  function estimateInputTokens(messages, model) {
    if (!Array.isArray(messages)) return 0;
    let chars = 0, extra = 0;
    for (const m of messages) {
      if (!m || typeof m !== 'object' || m.role === 'system') continue;
      const parts = Array.isArray(m.content) ? m.content : [m.content];
      for (const p of parts) { const t = _partTokens(p, model); chars += t.chars; extra += t.extra; }
    }
    return Math.ceil(chars / charsPerToken(model)) + extra;
  }

  /** The input a send holds, erring high: every message, system ones too,
      the tools' schemas, nice-ai's own lines, and INPUT_MARGIN. With `fit`,
      what it takes of a window: a file's count needs no margin there. */
  function estimateSendTokens(messages, { tools, model, fit } = {}) {
    let chars = SERVER_SYSTEM_CHARS, extra = 0;
    for (const m of Array.isArray(messages) ? messages : []) {
      if (!m || typeof m !== 'object') continue;
      const parts = Array.isArray(m.content) ? m.content : [m.content];
      for (const p of parts) { const t = _partTokens(p, model); chars += t.chars; extra += t.extra; }
    }
    if (Array.isArray(tools) && tools.length) chars += _charsOf(JSON.stringify(tools));
    return Math.ceil((Math.ceil(chars / charsPerToken(model)) + (fit ? 0 : extra)) * INPUT_MARGIN) + (fit ? extra : 0);
  }

  /** About what a message costs on a model, in micros, erring a little
      high: what it sends (estimateSendTokens) and a reply allowance. */
  function estimateMicros(modelId, messages, opts) {
    const { tools, outputTokens = REPLY_ALLOWANCE_TOKENS } = opts || {};
    return costMicros(modelId, estimateSendTokens(messages, { tools, model: modelId }), outputTokens);
  }

  /** About what a short message costs on a model, in micros. */
  function shortMessageMicros(modelId) {
    return costMicros(modelId, SHORT_MESSAGE.input, SHORT_MESSAGE.output);
  }

  /** Dollars for people: "$1.23", "$0.08", "$0.0016", with enough places to show a small cost. */
  function formatDollars(micros) {
    const d = Math.max(0, Number(micros) || 0) / 1_000_000;
    if (d === 0) return '$0.00';
    if (d >= 1) return '$' + d.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (d >= 0.1) return '$' + d.toFixed(2);
    // Under 10¢, enough places to tell models apart ($0.0128, not $0.01),
    // trimmed but never under two ($0.05).
    const places = d >= 0.0001 ? 4 : 6;
    const t = d.toFixed(places).replace(/0+$/, '');
    return '$' + (t.split('.')[1].length < 2 ? Number(t).toFixed(2) : t);
  }

  /** A rate in $ per 1M tokens: "$4", "$0.20", "$16.80". */
  const _rate = (v) => '$' + (Number.isInteger(v) ? String(v) : v.toFixed(2));

  /** A model's rates in and out per 1M tokens: "$4 / $20", or null for a free model. */
  const _pair = (r) => (r ? `${_rate(r.input)} / ${_rate(r.output)}` : null);
  function ratePair(modelId) { return _pair(rateFor(modelId)); }

  /** What a very long message costs per 1M tokens, "$1 / $5 over 100K tokens", or null where it costs no more. */
  function longRate(modelId) {
    const long = rateFor(modelId)?.long;
    return long ? `${_pair(long)} over ${formatTokens(long.over + 1)} tokens` : null;
  }

  /** A model's price per 1M tokens in words: "$4 in · $20 out per 1M tokens". */
  function rateLabel(modelId) {
    const r = rateFor(modelId);
    if (!r) return 'Free';
    return `${_rate(r.input)} in · ${_rate(r.output)} out per 1M tokens`;
  }

  /* ── Voices ───────────────────────────────────────────────── */
  /* A theme's own voice from ElevenLabs, by its model: their price in $ per
     1,000 characters. nice-tts charges it × MARKUP (its PER_1000; change
     both together). */
  const VOICES = { 'eleven_flash_v2_5': 0.04, 'eleven_multilingual_v2': 0.08, 'eleven_v3': 0.08 };
  const isVoice = (model) => Object.keys(VOICES).includes(model);

  /** What a voice costs, in $ per 1,000 characters, or null for another model. */
  function voicePrice(model) {
    return isVoice(model) ? _raisedVoice[model] || VOICES[model] * MARKUP : null;
  }

  /** The same for people: "$0.08 per 1,000 characters". */
  function voiceRate(model) {
    return isVoice(model) ? `${_rate(voicePrice(model))} per 1,000 characters` : null;
  }

  // What nice-tts said a voice costs now, where that is more (see raiseRate).
  const _raisedVoice = {};
  function raiseVoice(model, price) {
    if (isVoice(model) && Number(price) > voicePrice(model)) _raisedVoice[model] = Number(price);
  }

  /* ── Text tokens, for people ──────────────────────────────── */
  /* The model's text tokens, as Claude's and OpenAI's usage pages show
     them: exact under 10,000 ("1,231"), then compact ("48.2K", "1.2M"). */
  function formatTokens(n) {
    const v = Math.max(0, Math.round(Number(n) || 0));
    if (v < 10_000) return v.toLocaleString('en-US');
    const one = (x) => String(Number(x.toFixed(1)));
    if (v < 999_950) return one(v / 1_000) + 'K';
    if (v < 999_950_000) return one(v / 1_000_000) + 'M';
    return one(v / 1_000_000_000) + 'B';
  }

  /* Usage from credit_transactions 'charge' rows, newest first: the text
     tokens in and out, what they cost, how many replies (a voice is none),
     and the model of the newest one with a rate per token (a picture's has
     none). */
  function summarizeUsage(rows) {
    const out = { tokensIn: 0, tokensOut: 0, micros: 0, replies: 0, lastModel: null };
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || (r.type && r.type !== 'charge')) continue;
      out.tokensIn += Math.max(0, Number(r.tokens_in) || 0);
      out.tokensOut += Math.max(0, Number(r.tokens_out) || 0);
      out.micros += Math.abs(Number(r.amount_micros) || 0);
      if (!isVoice(r.model)) out.replies += 1;
      if (!out.lastModel && rateFor(r.model)) out.lastModel = r.model;
    }
    return out;
  }

  /* About how many more text tokens `micros` buys on a model, at a typical
     mix of three input tokens to one output (IN_SHARE). 0 for a free model. */
  const IN_SHARE = 0.75;
  function tokensFor(modelId, micros) {
    const r = rateFor(modelId);
    if (!r) return 0;
    const perToken = IN_SHARE * r.input + (1 - IN_SHARE) * r.output; // micros a token
    return perToken > 0 ? Math.floor(Math.max(0, micros) / perToken) : 0;
  }

  /* ── The balance ──────────────────────────────────────────── */
  /* credit_balances: { balance_micros, held_micros }; replies in progress
     hold part of it, so what's available is the difference. */
  function availableMicros(balance) {
    if (!balance) return 0;
    return Math.max(0, (Number(balance.balance_micros) || 0) - (Number(balance.held_micros) || 0));
  }

  /** SSOT for the default `enabled_models` map: every model starts on. */
  function defaultEnabledModels() {
    const out = {};
    for (const modelId of Object.keys(MODELS)) out[modelId] = true;
    return out;
  }

  /* ── Buying credit ────────────────────────────────────────── */
  /* Whole dollars from $5 to $1,000. Today's volume discount is bonus
     credit: none up to $10, rising in straight lines to 10% at $25 ($25 gets
     $27.50) and 25% at $50, and 25% from $50 on. Mirrors nice-functions'
     _shared/credit-packs.ts exactly, in whole cents. */
  const DOLLARS_MIN = 5, DOLLARS_MAX = 1000;
  const BONUS_POINTS = [[10, 0], [25, 10], [50, 25]];
  /* The amounts the Credit slider stops at: every $1 to $50, every $5 to
     $200, every $25 to $1,000. */
  const BUY_STOPS = (() => {
    const out = [];
    for (let d = DOLLARS_MIN; d <= 50; d++) out.push(d);
    for (let d = 55; d <= 200; d += 5) out.push(d);
    for (let d = 225; d <= DOLLARS_MAX; d += 25) out.push(d);
    return out;
  })();
  /* Quick picks under the slider. */
  const PACKS = [10, 25, 50, 100];

  function validDollars(n) {
    return Number.isInteger(n) && n >= DOLLARS_MIN && n <= DOLLARS_MAX;
  }

  /** The bonus on `dollars`, in whole cents (rounded down). */
  function bonusCents(dollars) {
    const [first, ...rest] = BONUS_POINTS;
    if (dollars <= first[0]) return dollars * first[1];
    let prev = first;
    for (const pt of rest) {
      if (dollars <= pt[0]) {
        const span = pt[0] - prev[0];
        return Math.floor(dollars * (prev[1] * span + (dollars - prev[0]) * (pt[1] - prev[1])) / span);
      }
      prev = pt;
    }
    return dollars * prev[1];
  }

  return {
    POOLS, MODELS, MARKUP,
    getModel, poolFor, isFreeModel, pricingFor, rateFor, raiseRate, costMicros, ratePair, longRate, rateLabel, isVoice, voicePrice, voiceRate, raiseVoice,
    EFFORT_LEVELS, effortLevels, effortDefault,
    availableMicros, defaultEnabledModels,
    charsPerToken, estimateInputTokens, estimateMicros, shortMessageMicros, formatDollars, formatTokens, summarizeUsage, tokensFor, IN_SHARE,
    REPLY_ALLOWANCE_TOKENS, INPUT_MARGIN, SERVER_SYSTEM_CHARS, SHORT_MESSAGE, ESTIMATE_LINE_MICROS, estimateSendTokens,
    DOLLARS_MIN, DOLLARS_MAX, BUY_STOPS, PACKS, validDollars, bonusCents,
  };
})();

// Expose for tests / edge function mirroring
if (typeof module !== 'undefined' && module.exports) module.exports = TokenConfig;
