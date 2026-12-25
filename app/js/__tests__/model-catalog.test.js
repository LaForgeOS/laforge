/**
 * ModelCatalog tests — the SSOT for the AI-model presentation layer (display
 * name, provider, speed/quality, marketing copy, and the per-model attachment
 * capability flags that drive prompt-panel gating). The `id` field joins to
 * TokenConfig.MODELS (the SSOT for pool + weight); the headline test here pins
 * that join so a model added to one SSOT but not the other fails CI.
 *
 * model-catalog.js is a UMD module (ends `}));`), so the setup.js loadScript
 * regex won't promote it — load it through a CommonJS shim and read
 * module.exports. TokenConfig is already a global (setup.js loads it).
 */

import { describe, it, expect } from 'vitest';

const { readFileSync } = await import('fs');
const { resolve, dirname } = await import('path');
const { fileURLToPath } = await import('url');
const __dir = dirname(fileURLToPath(import.meta.url));

function loadUMD(rel) {
  const code = readFileSync(resolve(__dir, rel), 'utf-8');
  const mod = { exports: {} };
  new Function('module', 'exports', code)(mod, mod.exports); // CommonJS branch
  return mod.exports;
}
const { MODEL_CATALOG, LLM_MODELS, LLM_PROVIDERS, PROVIDER_COLORS, getById, isOpen, listProviders, providerColor, providerIcon, docsUrl } = loadUMD('../lib/model-catalog.js');

describe('ModelCatalog.MODEL_CATALOG — shape', () => {
  it('gives every entry the required presentation + capability fields', () => {
    for (const m of MODEL_CATALOG) {
      expect(typeof m.id, m.id).toBe('string');
      expect(m.id).toBeTruthy();
      expect(typeof m.name, m.id).toBe('string');
      expect(m.name).toBeTruthy();
      expect(typeof m.provider, m.id).toBe('string');
      expect(typeof m.speed, m.id).toBe('string');
      expect(typeof m.quality, m.id).toBe('string');
      expect(typeof m.desc, m.id).toBe('string');
      expect(m.desc).toBeTruthy();
      // Capability flags are read as booleans by the prompt-panel gate — a
      // missing/undefined flag would read as "no capability". Pin the type.
      for (const cap of ['vision', 'pdf', 'audio', 'video']) {
        expect(typeof m[cap], `${m.id}.${cap}`).toBe('boolean');
      }
    }
  });

  it('describes each model as its maker does now', () => {
    // A size in the words is the size the context meter goes by.
    const sized = MODEL_CATALOG.map(m => [m, /(\d+)([KM]) (?:token )?context/.exec(m.desc)]).filter(([, said]) => said);
    expect(sized.length).toBeGreaterThan(1);
    for (const [m, [, n, unit]] of sized) expect(Math.abs(Number(n) * (unit === 'M' ? 1e6 : 1e3) / m.context - 1), m.id).toBeLessThan(0.1);
    // OpenAI's page gives that name to GPT-6.3 Astra.
    expect(getById('gpt-5-4-pro').desc).not.toMatch(/flagship/i);
  });

  it('has unique model ids', () => {
    const ids = MODEL_CATALOG.map(m => m.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps the free Gemini Flash fully multimodal (the attachment fallback target)', () => {
    const flash = getById('gemini-2-5-flash');
    expect(flash).not.toBeNull();
    expect(flash.vision).toBe(true);
    expect(flash.pdf).toBe(true);
    expect(flash.audio).toBe(true);
    expect(flash.video).toBe(true);
  });
});

describe('ModelCatalog.getById', () => {
  it('returns the entry for a known id', () => {
    const m = getById('claude-4-7-opus');
    expect(m).not.toBeNull();
    expect(m.name).toBe('Claude Opus 5.5');
    expect(m.provider).toBe('Anthropic');
  });

  it('returns null for an unknown id', () => {
    expect(getById('gpt-9-ultra')).toBeNull();
  });

  it('returns null for missing / empty input', () => {
    expect(getById()).toBeNull();
    expect(getById('')).toBeNull();
  });

  it('returns the live catalog object, not a copy', () => {
    expect(getById('gpt-5-mini')).toBe(MODEL_CATALOG.find(m => m.id === 'gpt-5-mini'));
  });
});

describe('ModelCatalog.listProviders', () => {
  it('returns the provider set with no duplicates', () => {
    const provs = listProviders();
    expect(new Set(provs).size).toBe(provs.length);
  });

  it('covers every provider present in the catalog', () => {
    const provs = listProviders();
    for (const m of MODEL_CATALOG) expect(provs).toContain(m.provider);
  });

  it('matches the current provider roster', () => {
    expect([...listProviders()].sort()).toEqual(['Anthropic', 'DeepSeek', 'Google', 'Mistral AI', 'Moonshot AI', 'NVIDIA', 'OpenAI', 'xAI']);
  });
});

describe('ModelCatalog ↔ TokenConfig.MODELS join (SSOT invariant)', () => {
  it('gives every catalog id a TokenConfig.MODELS entry (pool + weight)', () => {
    for (const m of MODEL_CATALOG) {
      expect(TokenConfig.MODELS[m.id], `${m.id} missing from TokenConfig.MODELS`).toBeDefined();
    }
  });

  it('gives every TokenConfig.MODELS id a catalog entry (presentation)', () => {
    for (const id of Object.keys(TokenConfig.MODELS)) {
      expect(getById(id), `${id} missing from MODEL_CATALOG`).not.toBeNull();
    }
  });

  it('describes the exact same model set across both SSOTs', () => {
    const catalogIds = MODEL_CATALOG.map(m => m.id).sort();
    const configIds = Object.keys(TokenConfig.MODELS).sort();
    expect(catalogIds).toEqual(configIds);
  });
});

describe('ModelCatalog.providerColor — models on the user\'s own key', () => {
  it('frames an own-key model in its maker\'s color', () => {
    expect(providerColor('byo:anthropic:claude-x')).toBe(PROVIDER_COLORS.Anthropic);
    expect(providerColor('byo:google:gemini-3-pro')).toBe(PROVIDER_COLORS.Google);
    expect(providerColor('byo:moonshot:kimi-k2')).toBe(PROVIDER_COLORS['Moonshot AI']);
  });

  it('falls back for a host of other makers\' models', () => {
    expect(providerColor('byo:groq:llama-x')).toBe(providerColor('no-such-model'));
  });
});

describe('ModelCatalog.LLM_MODELS / LLM_PROVIDERS — the registry shape', () => {
  it('gives one model per catalog entry with its label, provider id and strict capability flags', () => {
    expect(LLM_MODELS.map(m => m.id)).toEqual(MODEL_CATALOG.map(m => m.id));
    for (const m of LLM_MODELS) {
      const src = MODEL_CATALOG.find(c => c.id === m.id);
      expect(m.label).toBe(src.name);
      expect(m.provider).toBe(src.provider.toLowerCase().replace(/\s/g, ''));
      for (const flag of ['vision', 'pdf', 'audio', 'video']) expect(m[flag]).toBe(src[flag] === true);
    }
    expect(LLM_MODELS.find(m => m.id === 'kimi-k2-6').provider).toBe('moonshotai');
  });

  it('gives one provider per distinct catalog provider, with the icon of its first model', () => {
    const names = [...new Set(MODEL_CATALOG.map(m => m.provider))];
    expect(LLM_PROVIDERS.map(p => p.name)).toEqual(names);
    for (const p of LLM_PROVIDERS) {
      expect(p.id).toBe(p.name.toLowerCase().replace(/\s/g, ''));
      expect(p.icon).toBe(MODEL_CATALOG.find(m => m.provider === p.name).icon);
    }
  });

  it('sets the LLM_MODELS and LLM_PROVIDERS globals when loaded as a browser script', () => {
    const code = readFileSync(resolve(__dir, '../lib/model-catalog.js'), 'utf-8');
    const root = {};
    new Function('module', 'self', code)(undefined, root);
    expect(root.ModelCatalog.MODEL_CATALOG).toHaveLength(MODEL_CATALOG.length);
    expect(root.LLM_MODELS).toBe(root.ModelCatalog.LLM_MODELS);
    expect(root.LLM_PROVIDERS).toBe(root.ModelCatalog.LLM_PROVIDERS);
  });
});

describe('ModelCatalog.isOpen — open-weight models', () => {
  it('flags exactly the catalog models with published weights', () => {
    expect(MODEL_CATALOG.filter(m => isOpen(m.id)).map(m => m.id).sort())
      .toEqual(['deepseek-v4-flash', 'gemma-4-31b', 'gpt-oss-120b', 'kimi-k2-6', 'mistral-large-4', 'mistral-small-4', 'nemotron-3-super']);
  });

  it("judges a Groq or NVIDIA model by its maker, as checked on each model card (2026-12-04)", () => {
    // Every chat model either host listed that day: all publish their weights.
    const listed = {
      nvidia: [
        'google/gemma-3-12b-it', 'google/gemma-3-4b-it', 'minimaxai/minimax-m3.1-flash', 'mistralai/mistral-large-4-1t-a52b',
        'moonshotai/kimi-k3.1-pro', 'nvidia/cosmos-reason2-8b', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia/nemotron-3-ultra-550b-a55b', 'nvidia/nemotron-3.5-bolt-e4b', 'nvidia/nemotron-3.5-lightning-30b-a3b',
        'nvidia/nemotron-3.5-super-vl-120b-a12b', 'poolside/laguna-xs-2.1', 'stepfun-ai/step-5-preview',
        'thinkingmachines/inkling-2-small', 'z-ai/glm-5.3-flash',
      ],
      groq: [
        'llama-3.1-8b-instant', 'llama-3.3-70b-versatile', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b',
        'meta-models/muse-spark-open', 'minimaxai/minimax-m2.7', 'qwen/qwen3.8-27b',
      ],
    };
    for (const [host, ids] of Object.entries(listed)) for (const m of ids) expect(isOpen(`byo:${host}:${m}`), `${host} ${m}`).toBe(true);
    // A maker not checked, or a closed model from a maker of both, is not.
    expect(isOpen('byo:nvidia:acme/secret-model')).toBe(false);
    expect(isOpen('byo:nvidia:google/gemini-3.5-flash')).toBe(false);
    expect(isOpen('byo:groq:openai/gpt-6-luna')).toBe(false);
    expect(isOpen('byo:groq:compound-beta')).toBe(false);
    // Makers of both: only their open families.
    expect(isOpen('byo:nvidia:mistralai/mistral-medium-3-instruct')).toBe(false);
    expect(isOpen('byo:groq:mistral-saba-24b')).toBe(false);
    expect(isOpen('byo:nvidia:mistralai/mixtral-8x22b-instruct-v0.1')).toBe(true);
    expect(isOpen('byo:nvidia:meta-models/muse-spark-816b')).toBe(false);
    expect(isOpen('byo:groq:meta-llama/llama-4-scout-17b-16e-instruct')).toBe(true);
    // Case and extra slashes.
    expect(isOpen('byo:groq:Meta-Llama/Llama-4-Scout')).toBe(true);
    expect(isOpen('byo:nvidia:nvidia/llama-3.1-nemotron/variant:latest')).toBe(true);
  });

  it('counts every model on a server on the user\'s own computer or network as open, and judges a cloud one by name', () => {
    const servers = { clocal001: true, ccloud001: false };
    globalThis.OwnKeys = { isLocal: (p) => !!servers[p] };
    try {
      expect(isOpen('byo:clocal001:phi4:latest')).toBe(true);
      expect(isOpen('byo:clocal001:my-finetune')).toBe(true);
      expect(isOpen('byo:ccloud001:meta-llama/llama-4-scout')).toBe(true);
      expect(isOpen('byo:ccloud001:anthropic/claude-sonnet-5-5')).toBe(false);
    } finally {
      delete globalThis.OwnKeys;
    }
  });

  it('judges own-key models by model, not only provider', () => {
    expect(isOpen('byo:groq:llama-4-maverick')).toBe(true);
    expect(isOpen('byo:deepseek:deepseek-chat')).toBe(true);
    expect(isOpen('byo:nvidia:nvidia/nemotron-3-super')).toBe(true);
    expect(isOpen('byo:moonshot:kimi-k2-turbo')).toBe(true);
    expect(isOpen('byo:moonshot:moonshot-v1-8k')).toBe(false);
    expect(isOpen('byo:google:gemma-3-27b-it')).toBe(true);
    expect(isOpen('byo:google:gemini-3.5-flash')).toBe(false);
    expect(isOpen('byo:anthropic:claude-opus-5-5')).toBe(false);
    expect(isOpen('byo:openai:gpt-6-luna')).toBe(false);
    expect(isOpen('byo:broken')).toBe(false);
    expect(isOpen('unknown-model')).toBe(false);
  });
});

describe('ModelCatalog.providerIcon', () => {
  const sprite = readFileSync(resolve(__dir, '../../index.html'), 'utf-8');
  it('names a logo that exists in the icon sprite for every maker that has one', () => {
    const makers = [...new Set(MODEL_CATALOG.map(m => m.provider))];
    for (const p of makers) {
      const icon = providerIcon(p);
      if (icon) expect(sprite).toContain(`<symbol id="icon-${icon}"`);
    }
    expect(providerIcon('OpenAI')).toBe('brand-openai');
    expect(providerIcon('xAI')).toBeNull();
  });
});

describe('ModelCatalog.docsUrl', () => {
  it('gives every catalog model an https docs link, a model\'s own first', () => {
    for (const m of MODEL_CATALOG) expect(docsUrl(m.id)).toMatch(/^https:\/\//);
    expect(docsUrl('gpt-oss-120b')).toBe('https://openai.com/open-models/');
    expect(docsUrl('no-such-model')).toBeNull();
  });
});
