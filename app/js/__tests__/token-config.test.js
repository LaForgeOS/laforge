import { describe, it, expect } from 'vitest';

// Load TokenConfig as a global IIFE (same pattern as other blueprints test)
const { readFileSync } = await import('fs');
const { resolve, dirname } = await import('path');
const { fileURLToPath } = await import('url');
const __dir = dirname(fileURLToPath(import.meta.url));
let code = readFileSync(resolve(__dir, '../lib/token-config.js'), 'utf-8');
code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
eval(code);

describe('TokenConfig — one token balance', () => {
  it('has a single pool, the balance, with no allowance or add-on', () => {
    expect(Object.keys(TokenConfig.POOLS)).toEqual(['standard']);
    expect(TokenConfig.POOLS.standard.label).toBe('Tokens');
    expect(TokenConfig.monthlyAllowance('standard')).toBe(0);
    expect(TokenConfig.requiredAddon('standard')).toBeNull();
  });

  it('puts every paid model on that balance', () => {
    for (const [id, m] of Object.entries(TokenConfig.MODELS)) {
      if (m.weight === 0) expect(m.pool, `${id} free`).toBeNull();
      else expect(m.pool, `${id} paid`).toBe('standard');
    }
  });

  it('gives no Pro or add-on a part in running a model', () => {
    const pools = { standard: { allowance: 0, used: 0, purchased: 20 } };
    expect(TokenConfig.canRunModel(pools, 'claude-4-7-opus')).toBe(true); // 20 ≥ 8
    expect(TokenConfig.canRunModel(pools, 'claude-5-2-fable')).toBe(true); // 20 ≥ 16
    expect(TokenConfig.canRunModel({ standard: { purchased: 3 } }, 'claude-4-7-opus')).toBe(false);
    expect(TokenConfig.canRunModel({}, 'gemini-2-5-flash')).toBe(true);
  });
});

describe('TokenConfig — prices a message', () => {
  it('keeps the free models free', () => {
    for (const id of ['gemini-2-5-flash', 'gemma-4-31b']) {
      expect(TokenConfig.isFreeModel(id)).toBe(true);
      expect(TokenConfig.weightFor(id)).toBe(0);
    }
  });

  it('prices each paid model at its weight (2026-12-03)', () => {
    const want = {
      'gpt-5-mini': 1, 'gpt-oss-120b': 1, 'deepseek-v4-flash': 1, 'nemotron-3-super': 1,
      'mistral-small-4': 1, 'claude-5-5-haiku': 1, 'mistral-large-4': 2,
      'grok-4-3': 3, 'kimi-k2-6': 3, 'gpt-6-1-terra': 3,
      'claude-4-6-sonnet': 4, 'openai-o3': 4, 'gemini-2-5-pro': 8,
      'claude-4-7-opus': 8, 'claude-5-2-fable': 16, 'gpt-5-4-pro': 16,
    };
    for (const [id, w] of Object.entries(want)) expect(TokenConfig.weightFor(id), id).toBe(w);
  });

  it('covers a long message at the cheapest pack rate on every paid model', () => {
    // ~15K tokens in, 3K out, at the provider's list price, against the
    // model's weight at 2¢ a token (the 2,500-token rate).
    for (const [id, m] of Object.entries(TokenConfig.MODELS)) {
      if (!m.weight) continue;
      const costCents = (15000 * m.pricing.input + 3000 * m.pricing.output) / 1e6 * 100;
      expect(m.weight * 2.0, `${id} loses money on a long message`).toBeGreaterThanOrEqual(costCents - 1e-9);
    }
  });

  it('treats an unknown model as free', () => {
    expect(TokenConfig.isFreeModel('not-a-model')).toBe(true);
    expect(TokenConfig.previewDebit('not-a-model')).toBeNull();
  });

  it('previews a debit from the one balance', () => {
    expect(TokenConfig.previewDebit('claude-4-7-opus')).toEqual({ pool: 'standard', amount: 8 });
    expect(TokenConfig.previewDebit('gemini-2-5-flash')).toBeNull();
  });
});

describe('TokenConfig — effort levels', () => {
  it('prices each level, Max more where it thinks much longer (measured 2026-12-03)', () => {
    expect(TokenConfig.weightFor('claude-4-7-opus', 'medium')).toBe(8);
    expect(TokenConfig.weightFor('claude-4-7-opus', 'max')).toBe(16);
    expect(TokenConfig.weightFor('claude-4-6-sonnet', 'max')).toBe(10);
    expect(TokenConfig.weightFor('claude-5-2-fable', 'max')).toBe(24);
    expect(TokenConfig.weightFor('gemini-2-5-pro', 'low')).toBe(6);
    expect(TokenConfig.weightFor('gemini-2-5-pro', 'high')).toBe(10);
  });

  it('offers only priced levels, and none on the free models', () => {
    expect(TokenConfig.effortLevels('kimi-k2-6')).toEqual(['low', 'high']); // Max only on a streamed reply
    expect(TokenConfig.effortLevels('kimi-k2-6', { streamed: true })).toEqual(['low', 'high', 'max']);
    expect(TokenConfig.effortLevels('claude-4-7-opus')).toEqual(['low', 'medium', 'high']);
    expect(TokenConfig.effortLevels('gpt-6-1-terra')).toEqual(['low', 'medium', 'high']);
    expect(TokenConfig.effortLevels('gemini-2-5-flash')).toEqual([]);
    expect(TokenConfig.effortDefault('kimi-k2-6')).toBe('max');
    expect(TokenConfig.effortDefault('gpt-5-4-pro')).toBeNull();
  });

  it('falls back to the model price for a level it lacks', () => {
    expect(TokenConfig.weightFor('gemini-2-5-pro', 'max')).toBe(8);
    expect(TokenConfig.weightFor('claude-4-7-opus')).toBe(8);
  });

  it('covers a long message at every priced level, at the cheapest pack rate', () => {
    // A long message: about 15K tokens in, plus the most output measured at
    // that level (90th percentile) on the 2026-12-03 run.
    const p90 = { 'claude-4-6-sonnet': { max: 5861 }, 'claude-4-7-opus': { max: 4811 }, 'claude-5-2-fable': { max: 3364 }, 'gemini-2-5-pro': { high: 2436, medium: 1937 } };
    for (const [id, levels] of Object.entries(p90)) {
      const m = TokenConfig.MODELS[id];
      for (const [level, out] of Object.entries(levels)) {
        const costCents = (15000 * m.pricing.input + out * m.pricing.output) / 1e6 * 100;
        expect(TokenConfig.weightFor(id, level) * 2 * 0.65, `${id} ${level}`).toBeGreaterThanOrEqual(costCents);
      }
    }
  });
});

describe('TokenConfig — buying tokens', () => {
  it('lands the packs on round prices', () => {
    expect(TokenConfig.PACKS).toEqual([{ tokens: 400, cents: 1000 }, { tokens: 1100, cents: 2500 }, { tokens: 2500, cents: 5000 }]);
    for (const p of TokenConfig.PACKS) expect(TokenConfig.packPrice(p.tokens)).toBe(p.cents);
  });

  it('charges 2.5¢ a token for small buys and 2¢ from 2,500 on', () => {
    expect(TokenConfig.packPrice(100)).toBe(250);
    expect(TokenConfig.rateCents(300)).toBe(2.5);
    expect(TokenConfig.rateCents(2500)).toBe(2);
    expect(TokenConfig.packPrice(5000)).toBe(10000);
  });

  it('never charges more a token for a bigger buy', () => {
    let last = Infinity;
    for (let n = TokenConfig.TOKENS_MIN; n <= TokenConfig.TOKENS_MAX; n += TokenConfig.TOKENS_STEP) {
      expect(TokenConfig.rateCents(n)).toBeLessThanOrEqual(last + 1e-9);
      last = TokenConfig.rateCents(n);
    }
  });

  it('sells whole hundreds from 100 to 50,000 ($1,000)', () => {
    expect(TokenConfig.validTokens(100)).toBe(true);
    expect(TokenConfig.validTokens(5000)).toBe(true);
    expect(TokenConfig.validTokens(50000)).toBe(true);
    expect(TokenConfig.packPrice(50000)).toBe(100000);
    expect(TokenConfig.validTokens(150)).toBe(false);
    expect(TokenConfig.validTokens(0)).toBe(false);
    expect(TokenConfig.validTokens(50100)).toBe(false);
  });
});

describe('TokenConfig — the slider\'s stops', () => {
  it('runs from 100 to 50,000, fine at the low end, every stop a valid buy', () => {
    const stops = TokenConfig.BUY_STOPS;
    expect(stops[0]).toBe(100);
    expect(stops.at(-1)).toBe(50000);
    expect(stops.slice(0, 3)).toEqual([100, 200, 300]);
    for (let i = 1; i < stops.length; i++) expect(stops[i]).toBeGreaterThan(stops[i - 1]);
    for (const n of stops) expect(TokenConfig.validTokens(n), n).toBe(true);
    for (const p of TokenConfig.PACKS) expect(stops).toContain(p.tokens);
  });
});

describe('TokenConfig — balance math', () => {
  it('remainingInPool counts allowance left + purchased', () => {
    expect(TokenConfig.remainingInPool({ standard: { allowance: 100, used: 30, purchased: 50 } }, 'standard')).toBe(120);
    expect(TokenConfig.remainingInPool({ standard: { allowance: 10, used: 40, purchased: 5 } }, 'standard')).toBe(5);
    expect(TokenConfig.remainingInPool({}, 'standard')).toBe(0);
  });

  it('messagesRemainingFor divides the balance by the model weight', () => {
    const pools = { standard: { allowance: 0, used: 0, purchased: 100 } };
    expect(TokenConfig.messagesRemainingFor(pools, 'claude-4-7-opus')).toBe(12);
    expect(TokenConfig.messagesRemainingFor(pools, 'gpt-5-mini')).toBe(100);
    expect(TokenConfig.messagesRemainingFor(pools, 'gemini-2-5-flash')).toBe(Infinity);
  });

  it('starts a fresh balance at zero', () => {
    expect(TokenConfig.initialPools()).toEqual({ standard: { allowance: 0, used: 0, purchased: 0 } });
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
    expect(TokenConfig.weightFor('grok-4-1-fast')).toBe(2);
    expect(TokenConfig.pricingFor('llama-4-scout')).toEqual({ input: 0.11, output: 0.34 });
    expect(TokenConfig.modelsInPool('standard')).not.toContain('grok-4-1-fast');
    expect(TokenConfig.defaultEnabledModels()['llama-4-scout']).toBeUndefined();
  });
});

describe('TokenConfig — defaultEnabledModels', () => {
  it('starts every model on: paid ones run while the balance covers them', () => {
    const d = TokenConfig.defaultEnabledModels();
    for (const id of Object.keys(TokenConfig.MODELS)) expect(d[id], id).toBe(true);
  });
});

describe('TokenConfig price by size', () => {
  // The same vectors as nice-functions' _shared/blocks.test.ts: the app and
  // nice-ai must count a message the same way.
  const long = (n) => 'x'.repeat(n);
  it('estimates input at 4 characters a token, leaving the system prompt out', () => {
    expect(TokenConfig.estimateInputTokens([{ role: 'system', content: long(40000) }, { role: 'user', content: long(400) }])).toBe(100);
    expect(TokenConfig.estimateInputTokens([{ role: 'user', content: [{ type: 'text', text: long(10) }, { type: 'image_url', image_url: { url: 'data:' } }] }])).toBe(3 + 1600);
    expect(TokenConfig.estimateInputTokens([{ role: 'user', content: [{ type: 'document', document: { url: 'data:' } }] }])).toBe(3000);
    expect(TokenConfig.estimateInputTokens(null)).toBe(0);
  });
  it('prices a message by blocks: one up to the block, one more for each further block or part', () => {
    const opus = TokenConfig.BLOCK_TOKENS['claude-4-7-opus'];
    expect(TokenConfig.inputBlocks('claude-4-7-opus', [{ role: 'user', content: long(opus * 4) }])).toBe(1);
    expect(TokenConfig.inputBlocks('claude-4-7-opus', [{ role: 'user', content: long(opus * 4 + 1) }])).toBe(2);
    expect(TokenConfig.inputBlocks('claude-4-7-opus', [{ role: 'user', content: long(opus * 4 * 3) }])).toBe(3);
    expect(TokenConfig.inputBlocks('claude-4-7-opus', [])).toBe(1);
  });
  it('keeps free and unknown models at one block, and gives every paid model a block', () => {
    expect(TokenConfig.inputBlocks('gemini-2-5-flash', [{ role: 'user', content: long(10000000) }])).toBe(1);
    expect(TokenConfig.inputBlocks('nope', [{ role: 'user', content: long(10000000) }])).toBe(1);
    for (const id of Object.keys(TokenConfig.MODELS)) {
      if (!TokenConfig.isFreeModel(id)) expect(TokenConfig.blockTokens(id), id).toBeGreaterThan(0);
    }
  });
});
