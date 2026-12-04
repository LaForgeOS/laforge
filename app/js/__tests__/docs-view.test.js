import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const require = createRequire(import.meta.url);
installViewMocks();

beforeAll(() => {
  loadModule('lib/token-config.js');
  loadModule('lib/llm-config.js');
  globalThis.VaultView = { MODEL_CATALOG: require('../lib/model-catalog.js').MODEL_CATALOG };
  globalThis.DocsContent = require('../lib/docs-content.js');
  loadModule('views/docs.js');
});

const ModelCatalogList = () => globalThis.VaultView.MODEL_CATALOG;

describe('DocsView AI Models table', () => {
  function rows() {
    const el = document.createElement('div');
    window.location.hash = '#/docs?s=models';
    DocsView.render(el);
    return [...el.querySelectorAll('[data-models-table] tbody tr')].map(tr =>
      [...tr.querySelectorAll('td')].map(td => td.textContent.trim()));
  }

  it('prices each model in tokens a message, more for long ones', () => {
    const byName = Object.fromEntries(rows().map(r => [r[0], r]));
    expect(byName['Gemini 3.5 Flash-Lite'][2]).toBe('Free');
    expect(byName['GPT-6 Luna'][2]).toBe('1 token a message, more for long ones');
    expect(byName['Claude Sonnet 5.5'][2]).toBe(`${TokenConfig.weightFor('claude-4-6-sonnet')} tokens a message, more for long ones`);
  });

  it('has a price for every catalog model except the free ones', () => {
    ModelCatalogList().filter(m => !TokenConfig.isFreeModel(m.id))
      .forEach(m => expect(TokenConfig.weightFor(m.id), m.id).toBeGreaterThan(0));
  });

  it('fills the notes column from the catalog', () => {
    rows().forEach(r => expect(r[3]).not.toBe(''));
  });
});
