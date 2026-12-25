import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));

function loadModule(rel) {
  let code = readFileSync(resolve(__dir, '..', rel), 'utf-8');
  code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
  eval(code);
}

loadModule('lib/llm-config.js');
// model-catalog.js is UMD; take the CommonJS branch (same shim as
// model-catalog.test.js) and promote it for the reachability test.
{
  const code = readFileSync(resolve(__dir, '..', 'lib/model-catalog.js'), 'utf-8');
  const mod = { exports: {} };
  new Function('module', 'exports', code)(mod, mod.exports);
  globalThis.ModelCatalog = mod.exports;
}

describe('LLMConfig', () => {
  describe('fromStats', () => {
    it('should return default-ish config for mid-range stats', () => {
      const cfg = LLMConfig.fromStats({ spd: 50, acc: 50, pwr: 50, cap: 50 });
      expect(cfg.stream).toBe(false);
      expect(cfg.temperature).toBeCloseTo(0.5, 1);
      expect(cfg.max_tokens).toBeGreaterThan(3000);
      expect(cfg.rate_limit).toBe(30);
    });

    it('should enable streaming when spd >= 60', () => {
      expect(LLMConfig.fromStats({ spd: 60 }).stream).toBe(true);
      expect(LLMConfig.fromStats({ spd: 59 }).stream).toBe(false);
    });

    it('should clamp temperature between 0.1 and 0.9', () => {
      expect(LLMConfig.fromStats({ acc: 100 }).temperature).toBe(0.1);
      expect(LLMConfig.fromStats({ acc: 0 }).temperature).toBe(0.9);
    });

    it('should scale max_tokens with pwr (512 to 8192)', () => {
      const low = LLMConfig.fromStats({ pwr: 0 });
      const high = LLMConfig.fromStats({ pwr: 100 });
      expect(low.max_tokens).toBe(512);
      expect(high.max_tokens).toBe(8192);
    });

    it('should scale rate_limit with cap (0 to 60)', () => {
      expect(LLMConfig.fromStats({ cap: 0 }).rate_limit).toBe(0);
      expect(LLMConfig.fromStats({ cap: 100 }).rate_limit).toBe(60);
    });

    it('should handle empty/missing stats with defaults', () => {
      const cfg = LLMConfig.fromStats({});
      expect(cfg).toHaveProperty('stream');
      expect(cfg).toHaveProperty('temperature');
      expect(cfg).toHaveProperty('max_tokens');
    });
  });

  describe('forBlueprint', () => {
    it('should combine fromStats with model from config', () => {
      const bp = { stats: { spd: 80, acc: 90, pwr: 70, cap: 50 }, config: { llm_engine: 'gpt-4o' } };
      const cfg = LLMConfig.forBlueprint(bp);
      expect(cfg.model).toBe('gpt-4o');
      expect(cfg.stream).toBe(true);
    });

    it('should default model to gemini-2-5-flash (free) when no profile or llm_engine', () => {
      // Free Gemini is the safe default — agents without an explicit
      // profile can never accidentally drain a paid pool.
      const cfg = LLMConfig.forBlueprint({ stats: {} });
      expect(cfg.model).toBe('gemini-2-5-flash');
    });

    it('should handle blueprint with no stats', () => {
      const cfg = LLMConfig.forBlueprint({});
      expect(cfg).toHaveProperty('temperature');
      expect(cfg).toHaveProperty('model');
    });
  });

  describe('forBlueprint with model_profile', () => {
    it('uses model_profile.preferred over llm_engine', () => {
      const bp = {
        config: {
          llm_engine: 'gpt-4o',
          model_profile: { preferred: 'claude-opus-4-6' },
        },
      };
      expect(LLMConfig.forBlueprint(bp).model).toBe('claude-opus-4-6');
    });

    it('falls back to llm_engine when model_profile is absent', () => {
      const bp = { config: { llm_engine: 'gpt-4o' } };
      expect(LLMConfig.forBlueprint(bp).model).toBe('gpt-4o');
    });

    it('overrides stat-derived temperature with model_profile.temperature', () => {
      const bp = {
        stats: { acc: 100 }, // would otherwise produce temperature: 0.1
        config: { model_profile: { preferred: 'gemini-2.5-flash', temperature: 0.85 } },
      };
      expect(LLMConfig.forBlueprint(bp).temperature).toBe(0.85);
    });

    it('clamps temperature to [0, 2]', () => {
      const high = LLMConfig.forBlueprint({ config: { model_profile: { temperature: 5 } } });
      const low  = LLMConfig.forBlueprint({ config: { model_profile: { temperature: -1 } } });
      expect(high.temperature).toBe(2);
      expect(low.temperature).toBe(0);
    });

    it('overrides max_tokens with model_profile.max_output_tokens', () => {
      const bp = {
        stats: { pwr: 50 }, // would otherwise produce ~4352
        config: { model_profile: { max_output_tokens: 1024 } },
      };
      expect(LLMConfig.forBlueprint(bp).max_tokens).toBe(1024);
    });

    it('exposes fallback model and tier when present (canonicalized to catalog ids)', () => {
      const bp = {
        config: {
          model_profile: {
            preferred: 'claude-sonnet-4-6', // legacy id form
            fallback:  'gemini-2.5-flash',  // dot form
            tier:      'premium',
          },
        },
      };
      const cfg = LLMConfig.forBlueprint(bp);
      expect(cfg.model).toBe('claude-4-6-sonnet');
      expect(cfg.fallback).toBe('gemini-2-5-flash');
      expect(cfg.tier).toBe('premium');
    });

    it('uses model_profile.fallback when nice-auto cannot resolve (canonicalized)', () => {
      // ModelIntel is undefined in test env so nice-auto cannot learn
      const bp = {
        config: {
          model_profile: {
            preferred: 'nice-auto',
            fallback:  'gemini-2.5-flash',
            tier:      'free',
          },
        },
      };
      expect(LLMConfig.forBlueprint(bp).model).toBe('gemini-2-5-flash');
    });

    it('falls back to gemini-2-5-flash (free tier) when nice-auto has no profile fallback', () => {
      const bp = { config: { llm_engine: 'nice-auto' } };
      expect(LLMConfig.forBlueprint(bp).model).toBe('gemini-2-5-flash');
    });

    it('does not silently upgrade free-tier nice-auto agents to premium models', () => {
      const bp = {
        config: {
          model_profile: {
            preferred: 'nice-auto',
            fallback:  'gemini-2.5-flash',
            tier:      'free',
          },
        },
      };
      const cfg = LLMConfig.forBlueprint(bp);
      expect(cfg.model).not.toMatch(/claude/);
      expect(cfg.tier).toBe('free');
    });

    const withState = (enabledModels, fn) => {
      const prev = globalThis.State;
      globalThis.State = { get: () => enabledModels };
      try { fn(); } finally {
        if (prev === undefined) delete globalThis.State; else globalThis.State = prev;
      }
    };

    it('demotes inaccessible model to free Flash when user has no other access', () => {
      // Captain blueprints ship with `claude-sonnet-4-6` but a free-tier
      // user only has Gemini Flash enabled — without demotion, nice-ai
      // rejects with "subscription is inactive".
      withState({ 'gemini-2-5-flash': true }, () => {
        const bp = { config: { llm_engine: 'claude-sonnet-4-6' } };
        expect(LLMConfig.forBlueprint(bp).model).toBe('gemini-2-5-flash');
      });
    });

    it('demotes to the highest-capability enabled model below the primary', () => {
      // User has GPT-5 Mini + Llama enabled; primary is Claude Opus (above both).
      // Should walk DOWN the chain and pick GPT-5 Mini (higher than Llama).
      withState({ 'gpt-5-mini': true, 'llama-4-scout': true, 'gemini-2-5-flash': true }, () => {
        const bp = { config: { llm_engine: 'claude-4-7-opus' } };
        expect(LLMConfig.forBlueprint(bp).model).toBe('gpt-5-mini');
      });
    });

    it('grants access when enabled_models still carries a retired id', () => {
      // A returning user whose saved toggles predate the 2026 swap: the
      // legacy key must unlock its replacement.
      withState({ 'grok-4-1-fast': true, 'gemini-2-5-flash': true }, () => {
        const bp = { config: { llm_engine: 'grok-4-3' } };
        expect(LLMConfig.forBlueprint(bp).model).toBe('grok-4-3');
      });
    });

    it('never moves a switched-off model to one that costs more', () => {
      const rates = (id) => (TokenConfig.isFreeModel(id) ? { input: 0, output: 0 } : TokenConfig.pricingFor(id));
      const allBut = (off) => Object.fromEntries(Object.keys(TokenConfig.MODELS).map(id => [id, id !== off]));
      // Haiku off: the next model down in capability that is on is Grok, at
      // many times Haiku's price. The chat still shows Haiku.
      withState(allBut('claude-5-5-haiku'), () => {
        expect(LLMConfig.forBlueprint({ config: { llm_engine: 'claude-5-5-haiku' } }).model).not.toBe('grok-4-3');
      });
      // Whichever model is off, what answers in its place costs no more, in or out.
      for (const off of Object.keys(TokenConfig.MODELS)) {
        if (TokenConfig.isFreeModel(off)) continue;
        withState(allBut(off), () => {
          const got = LLMConfig.forBlueprint({ config: { llm_engine: off } }).model;
          expect(got, off).not.toBe(off);
          expect(rates(got).input, `${off} → ${got} input`).toBeLessThanOrEqual(rates(off).input);
          expect(rates(got).output, `${off} → ${got} output`).toBeLessThanOrEqual(rates(off).output);
        });
      }
      // Still the most capable one that fits: Opus off goes to Gemini Pro
      // (the same price), not straight to the free model.
      withState(allBut('claude-4-7-opus'), () => {
        expect(LLMConfig.forBlueprint({ config: { llm_engine: 'claude-4-7-opus' } }).model).toBe('gemini-2-5-pro');
      });
    });

    it('keeps a free model the saved switches predate, as the menus offer it', () => {
      // Gemma was added after this user saved their switches: no key for it.
      withState({ 'gemini-2-5-flash': true, 'claude-4-6-sonnet': true }, () => {
        expect(LLMConfig.available()).toContain('gemma-4-31b');
        expect(LLMConfig.forBlueprint({ config: { llm_engine: 'gemma-4-31b' } }).model).toBe('gemma-4-31b');
      });
    });

    it('still moves a model the catalog no longer lists, and never to one that costs', () => {
      // A chat or agent saved on a model since removed, with no alias. It is
      // not a free model that was picked: it is not sent as it is, and what
      // answers in its place is free, since what it cost is not known.
      const allOn = Object.fromEntries(Object.keys(TokenConfig.MODELS).map(id => [id, true]));
      for (const gone of ['made-up-model', 'gpt-4o', 'claude-3-opus']) {
        expect(TokenConfig.getModel(LLMConfig.canonicalize(gone)), gone).toBeNull();
        for (const map of [allOn, { 'gemini-2-5-flash': true, 'claude-4-6-sonnet': true }]) {
          withState(map, () => {
            const got = LLMConfig.forBlueprint({ config: { llm_engine: gone } }).model;
            expect(got, gone).not.toBe(gone);
            expect(TokenConfig.getModel(got), `${gone} → ${got}`).not.toBeNull();
            expect(TokenConfig.isFreeModel(got), `${gone} → ${got}`).toBe(true);
          });
        }
      }
      withState(allOn, () => {
        expect(LLMConfig.forBlueprint({ config: { llm_engine: 'made-up-model' } }).model).toBe('gemma-4-31b');
      });
    });

    it('keeps the resolved model when the user has it enabled', () => {
      withState({ 'claude-4-6-sonnet': true, 'gemini-2-5-flash': true }, () => {
        const bp = { config: { llm_engine: 'claude-sonnet-4-6' } };
        expect(LLMConfig.forBlueprint(bp).model).toBe('claude-4-6-sonnet');
      });
    });

    it('ignores invalid max_output_tokens (non-number, zero, negative)', () => {
      const bp1 = { stats: { pwr: 50 }, config: { model_profile: { max_output_tokens: 0 } } };
      const bp2 = { stats: { pwr: 50 }, config: { model_profile: { max_output_tokens: -100 } } };
      const bp3 = { stats: { pwr: 50 }, config: { model_profile: { max_output_tokens: '1024' } } };
      // All three should fall back to stat-derived max_tokens (~4352 for pwr 50)
      expect(LLMConfig.forBlueprint(bp1).max_tokens).toBeGreaterThan(1000);
      expect(LLMConfig.forBlueprint(bp2).max_tokens).toBeGreaterThan(1000);
      expect(LLMConfig.forBlueprint(bp3).max_tokens).toBeGreaterThan(1000);
    });
  });

  describe('canonicalizeEnabledMap', () => {
    it('rewrites retired keys, preserves values, reports changed', () => {
      const { changed, map } = LLMConfig.canonicalizeEnabledMap({
        'grok-4-1-fast': true, 'llama-4-scout': true,
        'gpt-5-mini': false, 'gemini-2-5-flash': true,
      });
      expect(changed).toBe(true);
      expect(map).toEqual({
        'grok-4-3': true, 'gpt-oss-120b': true,
        'gpt-5-mini': false, 'gemini-2-5-flash': true,
      });
    });

    it('reports unchanged for an all-canonical map', () => {
      const input = { 'gpt-5-mini': true, 'gemini-2-5-flash': true };
      const { changed, map } = LLMConfig.canonicalizeEnabledMap(input);
      expect(changed).toBe(false);
      expect(map).toEqual(input);
    });

    it('lets access win when both key generations are present', () => {
      const { map } = LLMConfig.canonicalizeEnabledMap({ 'grok-4-3': false, 'grok-4-1-fast': true });
      expect(map['grok-4-3']).toBe(true);
    });

    it('passes through non-object input untouched', () => {
      expect(LLMConfig.canonicalizeEnabledMap(null).changed).toBe(false);
      expect(LLMConfig.canonicalizeEnabledMap([1, 2]).changed).toBe(false);
      expect(LLMConfig.canonicalizeEnabledMap('hi').changed).toBe(false);
    });
  });

  describe('buildFallbackChain', () => {
    it('returns models below the primary in the chain', () => {
      // Enabled key uses the retired llama id on purpose: the alias must
      // still unlock its replacement's chain entry.
      const chain = LLMConfig.buildFallbackChain('claude-sonnet-4-6', { 'llama-4-scout': true, 'gemini-2-5-flash': true });
      const ids = chain.map(m => m.id);
      expect(ids).toContain('gpt-oss-120b');
      expect(ids).toContain('gemini-2-5-flash');
      expect(ids).not.toContain('claude-sonnet-4-6');
      expect(ids).not.toContain('claude-opus-4-7'); // above primary
    });

    it('always includes gemini-2-5-flash even when not in enabledModels', () => {
      const chain = LLMConfig.buildFallbackChain('claude-sonnet-4-6', {});
      expect(chain.map(m => m.id)).toContain('gemini-2-5-flash');
    });

    it('excludes models not enabled by the user (except free Flash)', () => {
      const chain = LLMConfig.buildFallbackChain('claude-sonnet-4-6', { 'gemini-2-5-flash': true });
      const ids = chain.map(m => m.id);
      expect(ids).not.toContain('gpt-oss-120b');
      expect(ids).not.toContain('gpt-5-mini');
      expect(ids).toContain('gemini-2-5-flash');
    });

    it('keeps tools enabled for the tool-smoke-verified standard models', () => {
      // Retired ids as enabled keys: aliases must resolve to the replacements.
      // All five passed the live tool-call smoke 2026-08-02, so none may
      // regress to noTools without a fresh failure investigation.
      const chain = LLMConfig.buildFallbackChain('claude-4-6-sonnet', { 'llama-4-scout': true, 'grok-4-1-fast': true, 'kimi-k2-6': true, 'deepseek-v4-flash': true });
      for (const id of ['gpt-oss-120b', 'grok-4-3', 'kimi-k2-6', 'deepseek-v4-flash']) {
        expect(chain.find(m => m.id === id)?.noTools, `${id} should allow tools`).toBe(false);
      }
    });

    it('never falls back to a model that costs more than the one picked', () => {
      const all = Object.fromEntries(Object.keys(TokenConfig.MODELS).map(id => [id, true]));
      // Kimi K3.1 Pro is next below GPT-OSS 120B in capability, at several times its price.
      expect(LLMConfig.buildFallbackChain('gpt-oss-120b', all).map(m => m.id))
        .toEqual(['deepseek-v4-flash', 'mistral-small-4', 'gemma-4-31b', 'gemini-2-5-flash']);
      for (const primary of Object.keys(TokenConfig.MODELS)) {
        const own = TokenConfig.isFreeModel(primary) ? { input: 0, output: 0 } : TokenConfig.pricingFor(primary);
        for (const fb of LLMConfig.buildFallbackChain(primary, all)) {
          const r = TokenConfig.isFreeModel(fb.id) ? { input: 0, output: 0 } : TokenConfig.pricingFor(fb.id);
          expect(r.input, `${primary} → ${fb.id} input`).toBeLessThanOrEqual(own.input);
          expect(r.output, `${primary} → ${fb.id} output`).toBeLessThanOrEqual(own.output);
        }
      }
      // A free model only ever falls back to a free one.
      expect(LLMConfig.buildFallbackChain('gemma-4-31b', all).map(m => m.id)).toEqual(['gemini-2-5-flash']);
    });

    it('keeps a step that falls back within the price shown for the model picked', () => {
      const all = Object.fromEntries(Object.keys(TokenConfig.MODELS).map(id => [id, true]));
      // What Code's long-step prompt shows: the estimate for the model picked.
      const sent = [{ role: 'system', content: 'x'.repeat(4000) }, { role: 'user', content: 'y'.repeat(200000) }];
      for (const primary of Object.keys(TokenConfig.MODELS)) {
        const shown = TokenConfig.estimateMicros(primary, sent);
        for (const fb of LLMConfig.buildFallbackChain(primary, all)) {
          expect(TokenConfig.estimateMicros(fb.id, sent), `${primary} → ${fb.id}`).toBeLessThanOrEqual(shown);
        }
      }
      // A model on the user's own key is never asked about, so it only
      // falls back to a model that charges nothing.
      for (const fb of LLMConfig.buildFallbackChain('own:anthropic:claude-opus', all)) {
        expect(TokenConfig.estimateMicros(fb.id, sent), fb.id).toBe(0);
      }
    });

    // Most chats start on the last step of the ladder. When it was busy the
    // chat gave up, with another free model standing by.
    it('goes from the free model at the bottom to the other free one, never to a paid one', () => {
      const all = Object.fromEntries(Object.keys(TokenConfig.MODELS).map(id => [id, true]));
      for (const on of [all, {}]) {   // free models are on whatever the switches say
        expect(LLMConfig.buildFallbackChain('gemini-2-5-flash', on).map(m => m.id)).toEqual(['gemma-4-31b']);
      }
    });

    it('returns full chain from unknown primary model', () => {
      const chain = LLMConfig.buildFallbackChain('unknown-model', { 'llama-4-scout': true });
      expect(chain.length).toBeGreaterThan(0);
      expect(chain.map(m => m.id)).toContain('gemini-2-5-flash');
    });
  });

  describe('forBlueprint fallbackChain', () => {
    it('includes fallbackChain in forBlueprint result', () => {
      const bp = { config: { llm_engine: 'claude-sonnet-4-6' } };
      const cfg = LLMConfig.forBlueprint(bp);
      expect(cfg).toHaveProperty('fallbackChain');
      expect(Array.isArray(cfg.fallbackChain)).toBe(true);
    });

    it('fallbackChain always ends with gemini-2-5-flash', () => {
      const bp = { config: { llm_engine: 'claude-sonnet-4-6' } };
      const cfg = LLMConfig.forBlueprint(bp);
      const ids = cfg.fallbackChain.map(m => m.id);
      expect(ids[ids.length - 1]).toBe('gemini-2-5-flash');
    });

    it('fallbackChain holds only free models when primary is gemini-2-5-flash', () => {
      const bp = { config: { llm_engine: 'gemini-2-5-flash' } };
      const cfg = LLMConfig.forBlueprint(bp);
      expect(cfg.fallbackChain.map(m => m.id)).toEqual(['gemma-4-31b']);
    });
  });

  // Discovered 2026-05-15: ship-setup-wizard auto-created slot agents with
  // llm_engine='claude-4' (default in many UI defaults), which nice-ai 404s
  // because no Anthropic model has that id. Pin the canonical-id resolution
  // so the bug can't return when new aliases drift into seed data.
  describe('canonicalize / MODEL_ALIASES', () => {
    it('goes on with a free model where Nemotron was picked, and keeps its name on old replies', () => {
      expect(LLMConfig.canonicalize('nemotron-3-super')).toBe('gemma-4-31b');
      expect(TokenConfig.isFreeModel('gemma-4-31b')).toBe(true);
      expect(LLMConfig.label('nemotron-3-super')).toBe('Nemotron 3.5 Super');
      expect(ModelCatalog.getById('nemotron-3-super')).toBeNull();
    });

    it('resolves the stale "claude-4" alias to the current sonnet catalog id', () => {
      expect(LLMConfig.canonicalize('claude-4')).toBe('claude-4-6-sonnet');
    });

    it('resolves "claude-4-opus" to the catalog opus id', () => {
      expect(LLMConfig.canonicalize('claude-4-opus')).toBe('claude-4-7-opus');
    });

    it('resolves bare "grok" to "grok-4-3" (catalog id)', () => {
      expect(LLMConfig.canonicalize('grok')).toBe('grok-4-3');
    });

    it('resolves the retired 2026 ids to their replacements', () => {
      expect(LLMConfig.canonicalize('grok-4-1-fast')).toBe('grok-4-3');
      expect(LLMConfig.canonicalize('llama-4-scout')).toBe('gpt-oss-120b');
    });

    it('normalizes legacy claude id form to the catalog form', () => {
      expect(LLMConfig.canonicalize('claude-sonnet-4-6')).toBe('claude-4-6-sonnet');
      expect(LLMConfig.canonicalize('claude-opus-4-7')).toBe('claude-4-7-opus');
    });

    it('normalizes dot-form gemini ids to dash-form catalog ids', () => {
      expect(LLMConfig.canonicalize('gemini-2.5-flash')).toBe('gemini-2-5-flash');
      expect(LLMConfig.canonicalize('gemini-2.5-pro')).toBe('gemini-2-5-pro');
    });

    it('leaves canonical catalog ids unchanged', () => {
      expect(LLMConfig.canonicalize('claude-4-6-sonnet')).toBe('claude-4-6-sonnet');
      expect(LLMConfig.canonicalize('gpt-5-mini')).toBe('gpt-5-mini');
      expect(LLMConfig.canonicalize('gemini-2-5-flash')).toBe('gemini-2-5-flash');
    });

    it('passes unknown ids through unchanged (nice-ai gets the original id)', () => {
      expect(LLMConfig.canonicalize('nice-auto')).toBe('nice-auto');
      expect(LLMConfig.canonicalize('mystery-model')).toBe('mystery-model');
    });

    it('returns the input unchanged for null / non-string', () => {
      expect(LLMConfig.canonicalize(null)).toBe(null);
      expect(LLMConfig.canonicalize(undefined)).toBe(undefined);
      expect(LLMConfig.canonicalize(123)).toBe(123);
    });

    it('forBlueprint resolves a stale llm_engine alias before returning', () => {
      // Reproduces the live bug: Engineering Lead auto-created with
      // llm_engine='claude-4' produced a 404 from nice-ai post-#514.
      const bp = { config: { llm_engine: 'claude-4' } };
      expect(LLMConfig.forBlueprint(bp).model).toBe('claude-4-6-sonnet');
    });

    it('buildFallbackChain canonicalizes the primary and the enabledModels keys', () => {
      // User toggles the catalog id, but a blueprint passes the legacy
      // primary form — chain must still recognize the user's enabled set.
      const chain = LLMConfig.buildFallbackChain('claude-opus-4-7', {
        'claude-4-6-sonnet': true,
        'gemini-2-5-flash': true,
      });
      const ids = chain.map(m => m.id);
      expect(ids).toContain('claude-4-6-sonnet'); // below opus, enabled
      expect(ids).toContain('gemini-2-5-flash');
      expect(ids).not.toContain('claude-4-7-opus'); // the primary
    });

    it('CAPABILITY_CHAIN uses canonical catalog ids (no legacy drift)', () => {
      const ids = LLMConfig.CAPABILITY_CHAIN.map(m => m.id);
      // Spot-check the entries that previously drifted from MODEL_CATALOG
      expect(ids).toContain('claude-4-6-sonnet');
      expect(ids).toContain('claude-4-7-opus');
      expect(ids).toContain('grok-4-3');
      expect(ids).not.toContain('claude-sonnet-4-6');
      expect(ids).not.toContain('claude-opus-4-7');
      expect(ids).not.toContain('grok');
      expect(ids).not.toContain('grok-4-1-fast');
      expect(ids).not.toContain('llama-4-scout');
    });

    it('CAPABILITY_CHAIN covers every model in the TokenConfig cost SSOT', () => {
      // A model absent from the chain has findIndex === -1, so an overload
      // slices from index 0 and "falls back" UP to the most expensive model
      // instead of degrading. Keep the chain in parity with TokenConfig.MODELS.
      const chainIds = LLMConfig.CAPABILITY_CHAIN.map(m => m.id);
      const catalogIds = Object.keys(TokenConfig.MODELS);
      const missing = catalogIds.filter(id => !chainIds.includes(id));
      expect(missing).toEqual([]);
      // openai-o3 was the one that had been missing.
      expect(chainIds).toContain('openai-o3');
      // No duplicates.
      expect(new Set(chainIds).size).toBe(chainIds.length);
    });
  });

  describe('_num (via fromStats)', () => {
    it('should handle string percentages', () => {
      // acc of "94%" → 94 numeric → temperature ≈ 0.06 → clamped to 0.1
      const cfg = LLMConfig.fromStats({ acc: '94%' });
      expect(cfg.temperature).toBe(0.1);
    });

    it('should handle K suffix', () => {
      const cfg = LLMConfig.fromStats({ cap: '2K' });
      expect(cfg.rate_limit).toBeGreaterThan(0);
    });

    it('should handle infinity symbol', () => {
      const cfg = LLMConfig.fromStats({ cap: '∞' });
      expect(cfg.rate_limit).toBe(60);
    });

    it('should default NaN to 50', () => {
      const cfg = LLMConfig.fromStats({ spd: 'fast' });
      expect(cfg.stream).toBe(false); // 50 < 60
    });
  });

  describe('forBlueprint with a model on the user\'s own key', () => {
    const withState = (enabledModels, fn) => {
      const prev = globalThis.State;
      globalThis.State = { get: () => enabledModels };
      try { fn(); } finally {
        if (prev === undefined) delete globalThis.State; else globalThis.State = prev;
      }
    };

    it('keeps the own-key model, with no plan check and no NICE fallbacks', () => {
      withState({ 'gemini-2-5-flash': true, 'gpt-5-mini': true }, () => {
        const cfg = LLMConfig.forBlueprint({ config: { llm_engine: 'byo:openai:gpt-5', temperature: 0.3 } });
        expect(cfg.model).toBe('byo:openai:gpt-5');
        expect(cfg.fallbackChain).toEqual([]);
        expect(cfg.temperature).toBe(0.3);
        expect(cfg.max_tokens).toBeNull();
      });
    });

    it('wins over model_profile.preferred, and takes its output limit', () => {
      const cfg = LLMConfig.forBlueprint({ config: { llm_engine: 'byo:anthropic:claude-x', model_profile: { preferred: 'gpt-5-mini', max_output_tokens: 900 } } });
      expect(cfg.model).toBe('byo:anthropic:claude-x');
      expect(cfg.max_tokens).toBe(900);
    });
  });
});

describe('LLMConfig: the models this user can use', () => {
  const ALL_ON = {
    'gemini-2-5-flash': true, 'grok-4-3': true, 'deepseek-v4-flash': true,
    'claude-4-6-sonnet': true, 'gpt-5-4-pro': true, 'nice-auto': true,
  };
  // Paid models run on the one credit balance: anyone signed in gets them.
  const signIn = () => State.set('user', { id: 'u1' });

  beforeEach(() => {
    State.set('user', null);
    State.set('enabled_models', ALL_ON);
  });
  afterEach(() => { State.set('user', null); State.set('token_balance', null); });

  describe('LLMConfig.available', () => {
    it('gives a guest only the free cards', () => {
      expect(LLMConfig.available()).toEqual(['gemini-2-5-flash', 'gemma-4-31b']);
    });

    it('adds every paid model once signed in, in catalog order, never NICE Auto', () => {
      signIn();
      expect(LLMConfig.available()).toEqual(['gemini-2-5-flash', 'gemma-4-31b', 'grok-4-3', 'deepseek-v4-flash', 'claude-4-6-sonnet', 'gpt-5-4-pro']);
    });

    it('leaves out models switched off in Settings', () => {
      signIn();
      State.set('enabled_models', { 'gemini-2-5-flash': true, 'grok-4-3': false, 'gpt-5-4-pro': true });
      expect(LLMConfig.available()).toEqual(['gemini-2-5-flash', 'gemma-4-31b', 'gpt-5-4-pro']);
    });

    it('keeps a free model on even when the saved switches predate it', () => {
      State.set('enabled_models', { 'gemini-2-5-flash': true });
      expect(LLMConfig.available()).toContain('gemma-4-31b');
    });

    it('reads retired model ids under their current names', () => {
      State.set('enabled_models', { 'gemini-2.5-flash': true });
      expect(LLMConfig.available()).toEqual(['gemini-2-5-flash', 'gemma-4-31b']);
    });

    it('keeps a card when the balance is empty: the reply explains it', () => {
      signIn();
      State.set('token_balance', { balance_micros: 0, held_micros: 0, lifetime_purchased_micros: 10_000_000 });
      expect(LLMConfig.available()).toContain('grok-4-3');
    });
  });

  describe('LLMConfig.label, provider and poolLabel', () => {
    it('names NICE models from the catalog and labels what pays for them', () => {
      expect(LLMConfig.label('grok-4-3')).toBe('Grok 4.7');
      expect(LLMConfig.provider('grok-4-3')).toBe('xAI');
      expect(LLMConfig.poolLabel('gemini-2-5-flash')).toBe('Free');
      expect(LLMConfig.poolLabel('claude-4-6-sonnet')).toBe('Credit');
      expect(LLMConfig.label('not-a-model')).toBe('not-a-model');
    });
  });

  describe('LLMConfig.cost and costLabel', () => {
    it('prices a short message by the model\'s real rate, in plain words', () => {
      expect(LLMConfig.cost('gemini-2-5-flash')).toBe(0);
      expect(LLMConfig.costLabel('gemini-2-5-flash')).toBe('Free');
      expect(LLMConfig.cost('claude-4-7-opus')).toBe(TokenConfig.shortMessageMicros('claude-4-7-opus'));
      expect(LLMConfig.cost('claude-4-6-sonnet')).toBe(6400);
      expect(LLMConfig.costLabel('claude-4-6-sonnet')).toBe('$4 / $20 per 1M tokens · about $0.0064 a short message');
      expect(LLMConfig.costLabel('gpt-5-mini')).toBe('$0.20 / $1 per 1M tokens · about $0.0003 a short message');
      // Cards and Help say what a very long message costs too, where it is more.
      expect(['claude-5-5-haiku', 'claude-4-6-sonnet', 'gemini-2-5-flash'].map(LLMConfig.longLabel)).toEqual(['$1 / $5 over 100K tokens', '', '']);
    });

    it('gives the price list La Forge\'s cost, and nothing for a free model', () => {
      expect(LLMConfig.listCost('claude-4-7-opus')).toBe(TokenConfig.shortMessageMicros('claude-4-7-opus'));
      expect(LLMConfig.listCost('gemini-2-5-flash')).toBe(0);
    });
  });

  describe('open-weight / closed filter', () => {
    beforeEach(() => localStorage.removeItem('nice-model-kind'));

    it('defaults to all and ignores values it does not know', () => {
      expect(LLMConfig.kind()).toBe('all');
      localStorage.setItem('nice-model-kind', 'weird');
      expect(LLMConfig.kind()).toBe('all');
    });

    it('saves a choice and tells the page', () => {
      const seen = [];
      const on = (e) => seen.push(e.detail.kind);
      document.addEventListener(LLMConfig.KIND_EVENT, on);
      LLMConfig.setKind('open');
      LLMConfig.setKind('open');
      LLMConfig.setKind('nope');
      document.removeEventListener(LLMConfig.KIND_EVENT, on);
      expect(LLMConfig.kind()).toBe('open');
      expect(seen).toEqual(['open']);
    });

    it('fits models to the choice by ModelCatalog.isOpen', () => {
      expect(LLMConfig.fitsKind('gpt-oss-120b', 'open')).toBe(true);
      expect(LLMConfig.fitsKind('grok-4-3', 'open')).toBe(false);
      expect(LLMConfig.fitsKind('grok-4-3', 'closed')).toBe(true);
      expect(LLMConfig.fitsKind('gpt-oss-120b', 'closed')).toBe(false);
      expect(LLMConfig.fitsKind('grok-4-3', 'all')).toBe(true);
    });
  });
});
