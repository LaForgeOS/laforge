import { describe, it, expect, beforeAll } from 'vitest';
import { createRequire } from 'module';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const require = createRequire(import.meta.url);
installViewMocks();

beforeAll(() => {
  loadModule('lib/token-config.js');
  loadModule('lib/llm-config.js');
  // The live table reads ModelCatalog itself: on laforgeos.com Models
  // (VaultView) loads only when first opened, so it may not be there.
  globalThis.ModelCatalog = require('../lib/model-catalog.js');
  globalThis.DocsContent = require('../lib/docs-content.js');
  loadModule('views/docs.js');
});

const ModelCatalogList = () => globalThis.ModelCatalog.MODEL_CATALOG;

describe('DocsView AI Models table', () => {
  function rows() {
    const el = document.createElement('div');
    window.location.hash = '#/docs?s=models';
    DocsView.render(el);
    return [...el.querySelectorAll('[data-models-table] tbody tr')].map(tr =>
      [...tr.querySelectorAll('td')].map(td => td.textContent.trim()));
  }

  it('prices each model per 1M tokens, with about what a short message costs', () => {
    const byName = Object.fromEntries(rows().map(r => [r[0], r]));
    expect(byName['Gemini 3.5 Flash-Lite'][2]).toBe('Free');
    expect(byName['GPT-6 Luna'][2]).toBe('$0.20 / $1 per 1M tokens · about $0.0003 a short message');
    expect(byName['Claude Sonnet 5.5'][2]).toBe(LLMConfig.costLabel('claude-4-6-sonnet'));
    expect(byName['Claude Sonnet 5.5'][2]).toBe('$4 / $20 per 1M tokens · about $0.0064 a short message');
  });

  it('has a price for every catalog model except the free ones', () => {
    ModelCatalogList().filter(m => !TokenConfig.isFreeModel(m.id))
      .forEach(m => expect(TokenConfig.shortMessageMicros(m.id), m.id).toBeGreaterThan(0));
  });

  it('fills the notes column from the catalog', () => {
    rows().forEach(r => expect(r[3]).not.toBe(''));
  });
});

describe('DocsView Pricing page', () => {
  it('states the bonus the purchase code gives', () => {
    const el = document.createElement('div');
    window.location.hash = '#/docs?s=tokens';
    DocsView.render(el);
    const text = el.textContent;
    expect(text).toContain('$5 to $1,000');
    // $25 gets $27.50 and $50 gets $62.50 (bonusCents).
    expect(25 + TokenConfig.bonusCents(25) / 100).toBe(27.5);
    expect(text).toContain('$27.50');
    expect(50 + TokenConfig.bonusCents(50) / 100).toBe(62.5);
    expect(text).toContain('$62.50 to $1,250');
    expect(1000 + TokenConfig.bonusCents(1000) / 100).toBe(1250);
  });
});

// Getting Started said Voice "is not in the desktop app yet" (it is: the
// desktop app hears on the device), that Themes "opens a panel at the foot
// of the sidebar" (it opens the Themes page), and listed "Usage" in the
// account menu, which calls that page Credit.
describe('DocsView Getting Started', () => {
  const text = (page = 'getting-started') => {
    const el = document.createElement('div');
    window.location.hash = '#/docs?s=' + page;
    DocsView.render(el);
    return el.textContent;
  };

  it('says where Voice works, the desktop app included', () => {
    expect(text()).not.toMatch(/not in the desktop app yet/);
    expect(text()).toContain('In a browser it needs speech recognition (Chrome, Edge or Safari). The desktop app hears on your computer, and downloads what it needs the first time.');
  });

  // One question to NICE that looks something up can take three of them.
  it('counts the free limit in model calls, as the server does, not in messages', () => {
    for (const page of ['getting-started', 'models']) {
      expect(text(page), page).toContain('up to 100 model calls a day');
      expect(text(page), page).not.toMatch(/messages a day/);
    }
    expect(text('models')).toContain('A message uses one, or more when the model searches or uses tools');
  });

  it('says Themes opens its page, not a panel in the sidebar', () => {
    expect(text()).not.toMatch(/panel at the foot of the sidebar/);
    expect(text()).toContain('Themes in the account menu opens the Themes page, to pick a look. The Theme Editor there makes one of your own from La Forge, light or dark, with a card you design, and can save it to a file to add again later. Under Reactor, say what you want at the center of the voice screen and a model draws it, then ask for changes. A model that is not free uses your credit. Its Code side has the same theme as code: styles, a reactor you draw in SVG, and the words for NICE, projects and chats. Library has themes other people made: look at one and add it. To share yours, press Share to the library in the Theme Editor. La Forge looks at it first, and once accepted it gets its own number. The font for every theme is in Settings.');
  });

  it('names the account menu\'s pages as the menu does', () => {
    expect(text()).toContain('The account button at the bottom opens Settings, Credit, Usage, Documentation, Themes, Scheduled, Connectors, Models, and Security.');
  });
});
