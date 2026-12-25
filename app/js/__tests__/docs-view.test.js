import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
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
    expect(byName['GPT-6 Luna'][2]).toBe('$0.20 / $1 per 1M tokens · about $0.0003 a short message$0.40 / $1.50 over 272K tokens');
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

  it('says where a reply has its tokens and cost: over it, or in Details on a phone', () => {
    const el = document.createElement('div');
    window.location.hash = '#/docs?s=tokens';
    DocsView.render(el);
    expect(el.textContent).not.toMatch(/under each reply/i);
    expect(el.textContent).toContain('The arrow beside the model\'s name over a reply opens the tokens it used');
    expect(el.textContent).toContain('what that came to in dollars. On a phone, they are in Details, under the reply.');
  });

  // The phone apps sell nothing: app.css hides these parts there.
  it.each(['tokens', 'models'])('marks what it says of adding credit: %s', (section) => {
    const el = document.createElement('div');
    window.location.hash = '#/docs?s=' + section;
    DocsView.render(el);
    const article = el.querySelector('.docs-content') || el;
    expect(article.querySelector('.docs-buy')).not.toBeNull();
    article.querySelectorAll('.docs-buy').forEach(n => n.remove());
    expect(article.querySelector('.docs-article, .docs-body') || article).toBeTruthy();
    expect(article.textContent).not.toMatch(/Adding credit|You pay|Bonus|with the slider|add to your credit/);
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

// Choosing an article wrote over the address, so Back left Documentation.
describe('DocsView, from article to article', () => {
  let el;
  beforeEach(() => { el = document.createElement('div'); document.body.replaceChildren(el); });
  const heading = () => el.querySelector('#docs-content h1').textContent;
  const chosen = () => [...el.querySelectorAll('.docs-nav-btn[aria-current="true"]')].map(b => b.dataset.section);
  const open = (id) => el.querySelector(`.docs-nav-btn[data-section="${id}"]`).click();
  const stepBack = async () => {
    await new Promise(r => setTimeout(r)); // an address set before tells of it later
    await new Promise(r => { window.addEventListener('hashchange', r, { once: true }); history.back(); });
  };
  // The router draws the page again for the address Back went to.
  const back = async () => {
    await stepBack();
    DocsView.destroy();
    DocsView.render(el);
  };

  it('goes Back to the one read before, and says which is chosen', async () => {
    window.location.hash = '#/';
    window.location.hash = '#/docs';
    DocsView.render(el);
    const first = heading();
    const [here] = chosen();
    open('models');
    const btn = el.querySelector('.docs-nav-btn[data-section="models"]');
    expect(chosen()).toEqual(['models']);
    open('models');
    open('tokens');
    expect(chosen()).toEqual(['tokens']);
    // Drawn in place: the button pressed is still there to go on from.
    expect(btn.isConnected).toBe(true);
    await back();
    expect([heading(), ...chosen()]).toEqual(['AI models', 'models']);
    await back();
    expect([heading(), ...chosen()]).toEqual([first, here]);
    await stepBack();
    expect(location.hash).toBe('#/');
  });

  it('has the article\'s name for the tab, from its address or a press', () => {
    const retitle = vi.spyOn(Router, 'retitle');
    window.location.hash = '#/docs?s=models';
    expect(DocsView.nameOf()).toBe('Documentation: AI models');
    DocsView.render(el);
    open('tokens');
    expect([retitle.mock.calls.length, DocsView.nameOf()]).toEqual([1, 'Documentation: Pricing']);
    retitle.mockRestore();
  });

  it('opens a search result as an article of its own, with the search put away', async () => {
    window.location.hash = '#/docs?s=keyboard';
    DocsView.render(el);
    const box = el.querySelector('#docs-search');
    box.value = 'bonus';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.querySelector('.docs-search-results h2').textContent).toBe('Search results');
    el.querySelector('.docs-search-hit').click();
    expect([heading(), box.value, ...chosen()]).toEqual(['Pricing', '', 'tokens']);
    expect(document.activeElement.dataset.section).toBe('tokens');
    await back();
    expect(heading()).toBe('Keyboard shortcuts');
  });
});

// It spoke of a globe under the box, of hovering a line, of a server's
// sign-in and of missions, none of which is there; and it had no word on
// sync, memory, export or two-step sign-in.
describe('DocsView, what it says', () => {
  let el;
  beforeEach(() => { el = document.createElement('div'); document.body.replaceChildren(el); window.location.hash = '#/docs'; DocsView.render(el); });
  const find = (words) => {
    const box = el.querySelector('#docs-search');
    box.value = words;
    box.dispatchEvent(new Event('input', { bubbles: true }));
    return [...el.querySelectorAll('.docs-search-hit')].map(b => b.dataset.section);
  };

  it('has an answer for what a new person looks up', () => {
    for (const words of ['sync', 'memory', 'temporary', 'archive', 'attach', 'export', 'two-step', 'recovery', 'delete account', 'Calendly', 'Ctrl+K']) {
      expect(find(words), words).not.toEqual([]);
    }
  });

  it('says what a web search and a picture cost', () => {
    el.querySelector('[data-section="tokens"]').click();
    expect(el.querySelector('#docs-content').textContent).toContain('each web search adds 1 to 3 cents, and a picture is about 8 cents');
  });

  it('speaks of nothing the app does not have', () => {
    for (const words of ['globe', 'hover the line', 'configure authentication', 'missions', 'palette', 'mcp-gateway', 'OAuth']) {
      expect(find(words), words).toEqual([]);
    }
  });

  it('lists every shortcut of the list in the app', () => {
    loadModule('lib/keyboard.js');
    Keyboard.init();
    Keyboard.showHelp();
    const inApp = [...document.querySelectorAll('#shortcut-help .kb-row span')].map(x => x.textContent);
    Keyboard.hideHelp();
    el.querySelector('[data-section="keyboard"]').click();
    const said = [...el.querySelectorAll('#docs-content td:last-child')].map(td => td.textContent);
    expect(said.sort()).toEqual([...inApp].sort());
  });

  it('has a page and a drawn icon for each entry of its list', () => {
    const icons = require('fs').readFileSync(require('path').resolve(__dirname, '..', '..', 'index.html'), 'utf-8');
    for (const s of DocsContent.SECTIONS) {
      expect(DocsContent.BODIES[s.id], s.id).toContain('<h1>');
      expect(icons, s.id).toContain(`id="icon-${s.icon}"`);
    }
  });
});
