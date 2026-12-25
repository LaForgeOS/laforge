import { describe, it, expect } from 'vitest';

// Load TokenConfig as a global IIFE (same pattern as other blueprints test)
const { readFileSync } = await import('fs');
const { resolve, dirname } = await import('path');
const { fileURLToPath } = await import('url');
const __dir = dirname(fileURLToPath(import.meta.url));
let code = readFileSync(resolve(__dir, '../lib/token-config.js'), 'utf-8');
code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
eval(code);

describe('TokenConfig — one balance in dollars', () => {
  it('has a single pool, the credit balance', () => {
    expect(Object.keys(TokenConfig.POOLS)).toEqual(['standard']);
    expect(TokenConfig.POOLS.standard.label).toBe('Credit');
  });

  it('puts every paid model on that balance', () => {
    for (const [id, m] of Object.entries(TokenConfig.MODELS)) {
      if (m.tier === 'free') expect(m.pool, `${id} free`).toBeNull();
      else expect(m.pool, `${id} paid`).toBe('standard');
    }
  });

  it('counts what is available as the balance less what replies in progress hold', () => {
    expect(TokenConfig.availableMicros({ balance_micros: 5_000_000, held_micros: 1_250_000 })).toBe(3_750_000);
    expect(TokenConfig.availableMicros({ balance_micros: 5_000_000 })).toBe(5_000_000);
    expect(TokenConfig.availableMicros({ balance_micros: 100, held_micros: 500 })).toBe(0);
    expect(TokenConfig.availableMicros(null)).toBe(0);
  });
});

describe('TokenConfig — prices by real tokens', () => {
  it('keeps the free models free', () => {
    for (const id of ['gemini-2-5-flash', 'gemma-4-31b']) {
      expect(TokenConfig.isFreeModel(id)).toBe(true);
      expect(TokenConfig.rateFor(id)).toBeNull();
      expect(TokenConfig.costMicros(id, 1e6, 1e6)).toBe(0);
      expect(TokenConfig.rateLabel(id)).toBe('Free');
    }
  });

  it('charges the provider rate times the markup', () => {
    expect(TokenConfig.MARKUP).toBe(2);
    for (const [id, m] of Object.entries(TokenConfig.MODELS)) {
      if (m.tier === 'free') continue;
      const { long, ...rate } = TokenConfig.rateFor(id);
      expect(rate, id).toEqual({ input: m.pricing.input * 2, output: m.pricing.output * 2 });
      expect(long, id).toEqual(m.pricing.long && { over: m.pricing.long.over, input: m.pricing.long.input * 2, output: m.pricing.long.output * 2 });
    }
    expect(TokenConfig.rateFor('claude-4-7-opus')).toEqual({ input: 8, output: 40 });
  });

  it('costs tokens in micros, rounded up', () => {
    // $8 / $40 per 1M is 8 and 40 micros a token.
    expect(TokenConfig.costMicros('claude-4-7-opus', 1000, 1000)).toBe(48_000);
    expect(TokenConfig.costMicros('claude-4-7-opus', 1e6, 0)).toBe(8_000_000);
    expect(TokenConfig.costMicros('gpt-5-mini', 1, 0)).toBe(1); // 0.20 micros rounds up
    expect(TokenConfig.costMicros('claude-4-7-opus', -5, undefined)).toBe(0);
  });

  // The makers' own steps, as nice-ai charges them (its LONG_PRICING).
  it('costs a very long message its higher rate, all of it, and says so', () => {
    const says = Object.fromEntries(Object.keys(TokenConfig.MODELS).map(id => [id, TokenConfig.longRate(id)]).filter(([, l]) => l));
    expect(says).toEqual({
      'claude-5-5-haiku': '$1 / $5 over 100K tokens', 'grok-4-3': '$8 / $24 over 200K tokens',
      'gpt-5-mini': '$0.40 / $1.50 over 272K tokens', 'gpt-6-1-terra': '$4 / $15 over 272K tokens',
      'openai-o3': '$8 / $30 over 272K tokens', 'gpt-5-4-pro': '$32 / $120 over 272K tokens',
    });
    expect(TokenConfig.costMicros('claude-5-5-haiku', 100_000, 1000)).toBe(21_000);
    expect(TokenConfig.costMicros('claude-5-5-haiku', 100_001, 1000)).toBe(105_001);
    expect(TokenConfig.costMicros('grok-4-3', 200_000, 1000)).toBe(1_624_000);
    // Before it goes, too: 360,000 characters are 120,000 tokens, and 150,000 with the margin.
    const long = TokenConfig.estimateMicros('claude-5-5-haiku', [{ role: 'user', content: 'x'.repeat(360_000 - 150) }]);
    expect(long).toBe(150_000 + 1000 * 5);
  });

  it('names the rate per 1M tokens', () => {
    expect(TokenConfig.rateLabel('claude-4-6-sonnet')).toBe('$4 in · $20 out per 1M tokens');
    expect(TokenConfig.rateLabel('gpt-oss-120b')).toBe('$0.66 in · $1.42 out per 1M tokens');
  });

  it('prices a short message at 100 tokens in and 300 out', () => {
    expect(TokenConfig.SHORT_MESSAGE).toEqual({ input: 100, output: 300 });
    expect(TokenConfig.shortMessageMicros('claude-4-6-sonnet')).toBe(6400);
    expect(TokenConfig.shortMessageMicros('gpt-5-mini')).toBe(320);
    expect(TokenConfig.shortMessageMicros('gemini-2-5-flash')).toBe(0);
  });

  it('estimates a message from all it sends, erring high, and a reply allowance', () => {
    const msgs = [{ role: 'system', content: 'x'.repeat(40000) }, { role: 'user', content: 'x'.repeat(4000) }];
    expect(TokenConfig.REPLY_ALLOWANCE_TOKENS).toBe(1000);
    expect(TokenConfig.INPUT_MARGIN).toBe(1.25);
    expect(TokenConfig.SERVER_SYSTEM_CHARS).toBe(150);
    // The system prompt counts too: (40,000 + 4,000 + 150) chars / 4 = 11,038 tokens, × 1.25.
    expect(TokenConfig.estimateSendTokens(msgs)).toBe(13798);
    // On GPT-6.2 Sol ($4 / $20 a million): 13,798 in and 1,000 out.
    expect(TokenConfig.estimateMicros('openai-o3', msgs)).toBe(13798 * 4 + 1000 * 20);
    expect(TokenConfig.estimateMicros('openai-o3', msgs, { outputTokens: 0 })).toBe(13798 * 4);
    expect(TokenConfig.estimateMicros('openai-o3', msgs, null)).toBe(13798 * 4 + 1000 * 20);
    expect(TokenConfig.estimateMicros('gemini-2-5-flash', msgs)).toBe(0);
    // Claude's tokens hold less, about 3 characters: 14,717 of them, × 1.25, on Opus ($8 / $40).
    expect(TokenConfig.estimateSendTokens(msgs, { model: 'claude-4-7-opus' })).toBe(18397);
    expect(TokenConfig.estimateMicros('claude-4-7-opus', msgs)).toBe(18397 * 8 + 1000 * 40);
    expect(TokenConfig.estimateInputTokens(msgs, 'claude-5-5-haiku')).toBe(1334);
    // The context meter's count leaves system messages out, as before.
    expect(TokenConfig.estimateInputTokens(msgs)).toBe(1000);
  });

  it("counts the tools' schemas and attachments in what a send holds", () => {
    const tools = [{ name: 'read_file', description: 'Read a file', parameters: { type: 'object', properties: { path: { type: 'string' } } } }];
    const json = JSON.stringify(tools).length;
    const msgs = [{ role: 'user', content: [{ type: 'text', text: 'abcd'.repeat(10) }, { type: 'image_url', image_url: { url: 'data:' } }] }];
    expect(TokenConfig.estimateSendTokens(msgs)).toBe(Math.ceil((Math.ceil((40 + 150) / 4) + 1600) * 1.25));
    expect(TokenConfig.estimateSendTokens(msgs, { tools })).toBe(Math.ceil((Math.ceil((40 + 150 + json) / 4) + 1600) * 1.25));
    expect(TokenConfig.estimateSendTokens(null)).toBe(Math.ceil(Math.ceil(150 / 4) * 1.25));
  });

  /* Before and after, against what a send really holds (measured from
     the request body AgentExecutor builds, December 2026). A Code step on
     Opus: a 1,500-character prompt becomes a 4,202-character system message
     with the tools described in it, and 5,458 characters of tool schemas go
     beside it; a 20,000-character conversation so far. */
  it('no longer leaves a Code step\'s system prompt and tools out', () => {
    const convo = [{ role: 'user', content: 'y'.repeat(20000) }];
    const sent = [{ role: 'system', content: 's'.repeat(4202) }, ...convo];
    const tools = [{ name: 't', description: 'd'.repeat(5458 - 31) }];
    expect(JSON.stringify(tools).length).toBe(5458);
    // What the step sends, at 4 characters a token, before any margin:
    // 29,810 characters, 7,453 tokens: 59,624 micros of input on Opus.
    const sentTokens = Math.ceil((20000 + 4202 + 5458 + 150) / 4);
    expect(sentTokens).toBe(7453);
    // Before: the conversation only, 5,000 tokens, and 500 out: 60,000.
    const before = 5000 * 8 + 500 * 40;
    expect(before).toBe(60000);
    // After: all of it with the margin, and 1,000 out.
    const after = TokenConfig.estimateMicros('claude-4-7-opus', sent, { tools });
    expect(after).toBe(Math.ceil(Math.ceil(29810 / 3) * 1.25) * 8 + 1000 * 40);
    expect(after).toBeGreaterThan(sentTokens * 8 + 1000 * 40);
  });

  // A page left open, or an app not updated, when a model got dearer.
  it('shows the price nice-ai says a model has now, once it says a higher one', () => {
    TokenConfig.raiseRate('kimi-k2-6', { input: 6, output: 30 });
    expect(TokenConfig.rateFor('kimi-k2-6')).toEqual({ input: 6, output: 30 });
    expect(TokenConfig.ratePair('kimi-k2-6')).toBe('$6 / $30');
    expect(TokenConfig.costMicros('kimi-k2-6', 1000, 1000)).toBe(36_000);
    // Nothing that is no price, and none for a free model.
    TokenConfig.raiseRate('grok-4-3', { input: 'x' });
    TokenConfig.raiseRate('grok-4-3', null);
    TokenConfig.raiseRate('gemma-4-31b', { input: 4, output: 20 });
    expect([TokenConfig.ratePair('grok-4-3'), TokenConfig.rateFor('gemma-4-31b')]).toEqual(['$4 / $12', null]);
    TokenConfig.raiseRate('kimi-k2-6', { input: 4, output: 20 });
    // The price of a very long message goes up with it.
    TokenConfig.raiseRate('grok-4-3', { input: 5, output: 12, long: { over: 100_000, input: 10, output: 24 } });
    expect([TokenConfig.ratePair('grok-4-3'), TokenConfig.longRate('grok-4-3')]).toEqual(['$5 / $12', '$10 / $24 over 100K tokens']);
    TokenConfig.raiseRate('grok-4-3', { input: 4, output: 12, long: { over: 199_999, input: 8, output: 24 } });
  });

  it('shows an estimate above 5 cents', () => {
    expect(TokenConfig.ESTIMATE_LINE_MICROS).toBe(50_000);
  });

  it('treats an unknown model as free', () => {
    expect(TokenConfig.isFreeModel('not-a-model')).toBe(true);
    expect(TokenConfig.costMicros('not-a-model', 1000, 1000)).toBe(0);
  });
});

describe('TokenConfig — dollars for people', () => {
  it('shows cents at a dollar and up, and enough places for a small cost', () => {
    expect(TokenConfig.formatDollars(0)).toBe('$0.00');
    expect(TokenConfig.formatDollars(-5)).toBe('$0.00');
    expect(TokenConfig.formatDollars(null)).toBe('$0.00');
    expect(TokenConfig.formatDollars(1_234_567)).toBe('$1.23');
    expect(TokenConfig.formatDollars(1_000_000_000)).toBe('$1,000.00');
    expect(TokenConfig.formatDollars(50_000)).toBe('$0.05');
    expect(TokenConfig.formatDollars(9_200)).toBe('$0.0092');
    expect(TokenConfig.formatDollars(50)).toBe('$0.00005');
    expect(TokenConfig.formatDollars(1)).toBe('$0.000001');
  });
});

describe('TokenConfig — effort levels', () => {
  it('offers its levels, Max only on a streamed reply, and none on the free models', () => {
    expect(TokenConfig.effortLevels('kimi-k2-6')).toEqual(['low', 'high']);
    expect(TokenConfig.effortLevels('kimi-k2-6', { streamed: true })).toEqual(['low', 'high', 'max']);
    expect(TokenConfig.effortLevels('claude-4-7-opus')).toEqual(['low', 'medium', 'high']);
    expect(TokenConfig.effortLevels('claude-4-7-opus', { streamed: true })).toEqual(['low', 'medium', 'high', 'max']);
    expect(TokenConfig.effortLevels('gpt-6-1-terra')).toEqual(['low', 'medium', 'high']);
    expect(TokenConfig.effortLevels('gemini-2-5-pro', { streamed: true })).toEqual(['low', 'medium', 'high']);
    expect(TokenConfig.effortLevels('gemini-2-5-flash')).toEqual([]);
    // Ours, not their makers': at those the thinking used up the reply.
    expect(TokenConfig.effortDefault('kimi-k2-6')).toBe('low');
    expect(TokenConfig.effortDefault('mistral-large-4')).toBe('low');
    expect(TokenConfig.effortDefault('claude-4-7-opus')).toBe('medium');
    expect(TokenConfig.effortDefault('gpt-5-4-pro')).toBeNull();
    expect(TokenConfig.effortDefault('gemini-2-5-flash')).toBeNull();
  });
});

describe('TokenConfig — buying credit', () => {
  it('sells whole dollars from $5 to $1,000', () => {
    expect(TokenConfig.DOLLARS_MIN).toBe(5);
    expect(TokenConfig.DOLLARS_MAX).toBe(1000);
    expect(TokenConfig.validDollars(5)).toBe(true);
    expect(TokenConfig.validDollars(37)).toBe(true);
    expect(TokenConfig.validDollars(1000)).toBe(true);
    expect(TokenConfig.validDollars(4)).toBe(false);
    expect(TokenConfig.validDollars(1001)).toBe(false);
    expect(TokenConfig.validDollars(10.5)).toBe(false);
    expect(TokenConfig.validDollars('10')).toBe(false);
  });

  it('offers $10, $25, $50 and $100 as quick picks', () => {
    expect(TokenConfig.PACKS).toEqual([10, 25, 50, 100]);
  });

  // The same vectors as nice-functions' _shared/credit-packs.ts: the page and
  // the server must agree on the bonus to the cent.
  it('adds no bonus up to $10, rising to 10% at $25 and 25% at $50, then 25%', () => {
    expect(TokenConfig.bonusCents(5)).toBe(0);
    expect(TokenConfig.bonusCents(10)).toBe(0);
    expect(TokenConfig.bonusCents(15)).toBe(50);
    expect(TokenConfig.bonusCents(25)).toBe(250);
    expect(TokenConfig.bonusCents(40)).toBe(760);
    expect(TokenConfig.bonusCents(50)).toBe(1250);
    expect(TokenConfig.bonusCents(100)).toBe(2500);
    expect(TokenConfig.bonusCents(1000)).toBe(25000);
  });

  it('never gives a smaller bonus share for a bigger buy', () => {
    let last = 0;
    for (let d = TokenConfig.DOLLARS_MIN; d <= TokenConfig.DOLLARS_MAX; d++) {
      const share = TokenConfig.bonusCents(d) / (d * 100);
      expect(Number.isInteger(TokenConfig.bonusCents(d)), d).toBe(true);
      expect(share, d).toBeGreaterThanOrEqual(last - 1e-9);
      last = share;
    }
  });
});

describe('TokenConfig — the slider\'s stops', () => {
  it('runs from $5 to $1,000, fine at the low end, every stop a valid buy', () => {
    const stops = TokenConfig.BUY_STOPS;
    expect(stops[0]).toBe(5);
    expect(stops.at(-1)).toBe(1000);
    expect(stops.slice(0, 3)).toEqual([5, 6, 7]);
    for (let i = 1; i < stops.length; i++) expect(stops[i]).toBeGreaterThan(stops[i - 1]);
    for (const n of stops) expect(TokenConfig.validDollars(n), n).toBe(true);
    for (const p of TokenConfig.PACKS) expect(stops).toContain(p);
  });
});

describe('TokenConfig — pricing table', () => {
  it('every model in the catalog has a pricing object with numeric input + output', () => {
    for (const [id, m] of Object.entries(TokenConfig.MODELS)) {
      expect(m.pricing, `${id} missing pricing`).toBeDefined();
      expect(typeof m.pricing.input, `${id} input not numeric`).toBe('number');
      expect(typeof m.pricing.output, `${id} output not numeric`).toBe('number');
      expect(m.pricing.output, `${id} output should be ≥ input`).toBeGreaterThanOrEqual(m.pricing.input);
    }
  });

  it('pricingFor returns the model\'s rates, and null for unknown ids', () => {
    expect(TokenConfig.pricingFor('claude-4-6-sonnet')).toEqual({ input: 2.00, output: 10.00 });
    expect(TokenConfig.pricingFor('gpt-4o')).toBeNull();
    expect(TokenConfig.pricingFor('')).toBeNull();
    expect(TokenConfig.pricingFor(null)).toBeNull();
  });

  it('prices retired ids for history rows but keeps them out of the lineup', () => {
    expect(TokenConfig.rateFor('grok-4-1-fast')).toEqual({ input: 0.4, output: 1 });
    expect(TokenConfig.pricingFor('llama-4-scout')).toEqual({ input: 0.11, output: 0.34 });
    expect(TokenConfig.MODELS['grok-4-1-fast']).toBeUndefined();
    expect(TokenConfig.defaultEnabledModels()['llama-4-scout']).toBeUndefined();
  });
});

describe('TokenConfig — defaultEnabledModels', () => {
  it('starts every model on: paid ones run while the balance covers them', () => {
    const d = TokenConfig.defaultEnabledModels();
    for (const id of Object.keys(TokenConfig.MODELS)) expect(d[id], id).toBe(true);
  });
});

describe('TokenConfig estimates a message', () => {
  // The same counting as nice-ai: the app and the server must estimate a
  // message the same way.
  const long = (n) => 'x'.repeat(n);
  it('estimates input at 4 characters a token, leaving the system prompt out', () => {
    expect(TokenConfig.estimateInputTokens([{ role: 'system', content: long(40000) }, { role: 'user', content: long(400) }])).toBe(100);
    expect(TokenConfig.estimateInputTokens([{ role: 'user', content: [{ type: 'text', text: long(10) }, { type: 'image_url', image_url: { url: 'data:' } }] }])).toBe(3 + 1600);
    expect(TokenConfig.estimateInputTokens([{ role: 'user', content: [{ type: 'document', document: { url: 'data:' } }] }])).toBe(3000);
    expect(TokenConfig.estimateInputTokens(null)).toBe(0);
    // Chinese, Japanese, Korean and emoji: three quarters of a token a letter, wherever they stand.
    const kana = '日本語のメモ'.repeat(100); // 600 letters
    expect(TokenConfig.estimateInputTokens([{ role: 'user', content: kana }])).toBe(450);
    expect(TokenConfig.estimateInputTokens([{ role: 'user', content: [{ type: 'text', text: kana + long(400) }, { type: 'tool_result', content: '한국어' }] }])).toBe(553);
    expect(TokenConfig.estimateInputTokens([{ role: 'user', content: 'Привет, мир!' }])).toBe(3);
  });
});

describe('text tokens beside dollars', () => {
  it('formats token counts compactly', () => {
    expect(TokenConfig.formatTokens(0)).toBe('0');
    expect(TokenConfig.formatTokens(75)).toBe('75');
    expect(TokenConfig.formatTokens(1231)).toBe('1,231');
    expect(TokenConfig.formatTokens(9999)).toBe('9,999');
    expect(TokenConfig.formatTokens(10_000)).toBe('10K');
    expect(TokenConfig.formatTokens(48_200)).toBe('48.2K');
    expect(TokenConfig.formatTokens(999_949)).toBe('999.9K');
    expect(TokenConfig.formatTokens(999_950)).toBe('1M');
    expect(TokenConfig.formatTokens(1_200_000)).toBe('1.2M');
    expect(TokenConfig.formatTokens(16_540_000)).toBe('16.5M');
    expect(TokenConfig.formatTokens(2_000_000_000)).toBe('2B');
    expect(TokenConfig.formatTokens(-5)).toBe('0');
    expect(TokenConfig.formatTokens(null)).toBe('0');
  });

  it('sums the charges of the last 30 days: tokens in and out, dollars, replies, newest model', () => {
    const rows = [
      { type: 'charge', model: null, tokens_in: null, tokens_out: null, amount_micros: -1_000 },
      { type: 'charge', model: 'deepseek-v4-flash', tokens_in: 1000, tokens_out: 50, amount_micros: -200 },
      { type: 'topup', model: null, amount_micros: 5_000_000 },
      { type: 'charge', model: 'claude-4-6-sonnet', tokens_in: 156, tokens_out: 25, amount_micros: -100 },
    ];
    expect(TokenConfig.summarizeUsage(rows)).toEqual({ tokensIn: 1156, tokensOut: 75, micros: 1_300, replies: 3, lastModel: 'deepseek-v4-flash' });
    expect(TokenConfig.summarizeUsage(null)).toEqual({ tokensIn: 0, tokensOut: 0, micros: 0, replies: 0, lastModel: null });
  });

  it('knows a voice: its price by the characters, and no reply', () => {
    // Twice what ElevenLabs asks: $0.04 and $0.08 (nice-tts's PER_1000).
    expect(['eleven_flash_v2_5', 'eleven_v3', 'gpt-5-mini', 'toString', undefined].map(TokenConfig.voiceRate)).toEqual(['$0.08 per 1,000 characters', '$0.16 per 1,000 characters', null, null, null]);
    expect(['eleven_flash_v2_5', 'eleven_v3', 'gpt-5-mini'].map(TokenConfig.voicePrice)).toEqual([0.08, 0.16, null]);
    const rows = [{ type: 'charge', model: 'eleven_v3', amount_micros: -48_000 }, { type: 'charge', model: 'grok-4-3', amount_micros: -2_000, tokens_in: 100, tokens_out: 100 }];
    expect(TokenConfig.summarizeUsage(rows)).toEqual({ tokensIn: 100, tokensOut: 100, micros: 50_000, replies: 1, lastModel: 'grok-4-3' });
  });

  it('shows what a voice costs now, where the server says it is more', () => {
    TokenConfig.raiseVoice('eleven_multilingual_v2', 0.2);
    expect(TokenConfig.voiceRate('eleven_multilingual_v2')).toBe('$0.20 per 1,000 characters');
    for (const [model, price] of [['eleven_multilingual_v2', 0.1], ['eleven_multilingual_v2', 'dear'], ['gpt-5-mini', 1]]) TokenConfig.raiseVoice(model, price);
    expect([TokenConfig.voicePrice('eleven_multilingual_v2'), TokenConfig.voicePrice('gpt-5-mini')]).toEqual([0.2, null]);
  });

  it('says about how many tokens credit buys at a 3:1 mix of input to output', () => {
    const r = TokenConfig.rateFor('claude-4-6-sonnet');
    const perToken = 0.75 * r.input + 0.25 * r.output;
    expect(TokenConfig.tokensFor('claude-4-6-sonnet', 5_000_000)).toBe(Math.floor(5_000_000 / perToken));
    // $1 at a blended $1 a million tokens is a million tokens.
    expect(TokenConfig.tokensFor('claude-4-6-sonnet', perToken * 1_000_000)).toBe(1_000_000);
    expect(TokenConfig.tokensFor('claude-4-6-sonnet', 0)).toBe(0);
    expect(TokenConfig.tokensFor('claude-4-6-sonnet', -10)).toBe(0);
    expect(TokenConfig.tokensFor('gemini-2-5-flash', 5_000_000)).toBe(0);
    expect(TokenConfig.tokensFor('no-such-model', 5_000_000)).toBe(0);
  });
});
