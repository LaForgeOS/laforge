/**
 * VaultView (AI Models) tests — the "toggle models like TV channels" core UX.
 * NICE is the LLM provider; users flip which models are active and that drives
 * `enabled_models` everywhere downstream (incl. the prompt-panel capability
 * gate). The view had no coverage.
 *
 * Mounted via the view-harness as a Pro user (so premium toggles render
 * enabled). Tests drive real checkbox change events — no production seams, no
 * behavior change. The catalog/free-vs-premium split is resolved from the real
 * ModelCatalog + TokenConfig rather than hardcoded, so it tracks the catalog.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

const __dir = dirname(fileURLToPath(import.meta.url));

const mocks = installViewMocks();

// model-catalog.js is a UMD module (not the `const X = (()=>{})()` pattern the
// harness promotes), so load it via its CommonJS branch to get the real
// catalog — ids that TokenConfig.isFreeModel/poolFor actually agree with.
const _mcMod = { exports: {} };
new Function('module', 'exports', readFileSync(resolve(__dir, '../lib/model-catalog.js'), 'utf-8'))(_mcMod, _mcMod.exports);
globalThis.ModelCatalog = _mcMod.exports;

loadModule('views/vault.js');

const paidModel = () => ModelCatalog.MODEL_CATALOG.find((m) => !TokenConfig.isFreeModel(m.id));
const freeModel = () => ModelCatalog.MODEL_CATALOG.find((m) => TokenConfig.isFreeModel(m.id));
const toggleFor = (el, id) => el.querySelector(`.vault-toggle input[data-model="${id}"]`);
const fireChange = (cb, checked) => {
  cb.checked = checked;
  cb.dispatchEvent(new window.Event('change', { bubbles: true }));
};

// Signed in, so paid-model toggles render enabled (they run on the credit balance).
const mount = () => mountView(VaultView, { state: { user: { id: 'u1' }, enabled_models: {}, token_balance: { balance_micros: 0, held_micros: 0, lifetime_purchased_micros: 0 } } });

describe('VaultView render', () => {
  it('renders the model selector with model cards', async () => {
    const { el } = await mount();
    expect(el.querySelector('.vault-wrap')).toBeTruthy();
    expect(el.querySelectorAll('.vault-model-card').length).toBeGreaterThan(0);
  });

  it('renders a free model as on and locked (its toggle is disabled)', async () => {
    const { el } = await mount();
    const cb = toggleFor(el, freeModel().id);
    expect(cb).toBeTruthy();
    expect(cb.disabled).toBe(true); // free = always available, can't be toggled off
    expect(cb.checked).toBe(true);
  });
});

describe('VaultView signed out', () => {
  it('draws the switches of the models it has locked as off', async () => {
    const all = Object.fromEntries(ModelCatalog.MODEL_CATALOG.map((m) => [m.id, true]));
    const { el } = await mountView(VaultView, { state: { user: null, enabled_models: all } });
    const on = [...el.querySelectorAll('.vault-toggle input')].filter((cb) => cb.checked).map((cb) => cb.dataset.model);
    expect(on.sort()).toEqual(ModelCatalog.MODEL_CATALOG.filter((m) => TokenConfig.isFreeModel(m.id)).map((m) => m.id).sort());
  });
});

it('VaultView says speed and quality in words where it draws them in dots', async () => {
  const { el } = await mount();
  const bars = [...el.querySelectorAll('.vault-model-bar')];
  expect(bars.length).toBeGreaterThan(10);
  // What is heard: all but the dots, which are read as "black circle" or not at all.
  const heard = bars.map((b) => { const c = b.cloneNode(true); c.querySelectorAll('[aria-hidden="true"]').forEach(n => n.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); });
  expect(heard.filter(h => !/^(Speed|Quality) [1-5] of 5$/.test(h))).toEqual([]);
  bars.forEach((b, i) => expect(b.querySelector('[aria-hidden="true"]').textContent.match(/●/g) || []).toHaveLength(Number(heard[i].match(/\d/)[0])));
});

describe('VaultView in a list or a grid', () => {
  it('keeps the keyboard on the view that was picked', async () => {
    const head = document.createElement('div');
    document.body.appendChild(head);
    const had = Router.headActions;
    Router.headActions = () => head;
    try {
      await mount();
      const list = () => head.querySelector('[data-view="list"]'), grid = () => head.querySelector('[data-view="grid"]');
      list().focus();
      list().click();
      expect(document.activeElement).toBe(list());
      expect([list(), grid()].map(b => b.getAttribute('aria-pressed'))).toEqual(['true', 'false']);
      grid().click();
      expect(document.activeElement).toBe(grid());
    } finally { Router.headActions = had; }
  });
});

describe('VaultView model toggle', () => {
  // The per-model grid renders inside the Advanced section (collapsed/`hidden`
  // by default); listeners bind at render time regardless of visibility, and
  // dispatchEvent ignores it, so we never need to open the section.
  it('enables a paid model and persists it to state + localStorage', async () => {
    const { el } = await mount();
    const id = paidModel().id;
    const cb = toggleFor(el, id);
    expect(cb.disabled).toBe(false); // signed in: paid models can be switched on
    fireChange(cb, true);

    expect(mocks.State.get('enabled_models')[id]).toBe(true);
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.enabledModels))[id]).toBe(true);
    // The switch and the count say it: no notice over the cards.
    expect(mocks.Notify.send).not.toHaveBeenCalled();
  });

  it('disables a paid model', async () => {
    const { el } = await mount();
    const id = paidModel().id;
    const cb = toggleFor(el, id);
    fireChange(cb, true);
    fireChange(cb, false);

    expect(mocks.State.get('enabled_models')[id]).toBe(false);
  });

  it('keeps a model turned on in another tab when this one turns on a second', async () => {
    const [a, b] = ModelCatalog.MODEL_CATALOG.filter((m) => !TokenConfig.isFreeModel(m.id)).map((m) => m.id);
    const real = globalThis.LLMConfig;
    loadModule('lib/llm-config.js');
    try {
      const { el } = await mount();
      const elsewhere = JSON.stringify({ [a]: true, [b]: false });
      localStorage.setItem(Utils.KEYS.enabledModels, elsewhere);
      window.dispatchEvent(new StorageEvent('storage', { key: Utils.KEYS.enabledModels, newValue: elsewhere }));
      // The switch here follows, and so does its card.
      expect(toggleFor(el, a).checked).toBe(true);
      expect(toggleFor(el, a).closest('.vault-model-card').classList.contains('active')).toBe(true);
      fireChange(toggleFor(el, b), true);
      expect(JSON.parse(localStorage.getItem(Utils.KEYS.enabledModels))).toEqual({ [a]: true, [b]: true });
      // A list that can't be read changes nothing here.
      for (const newValue of ['{', 'null', null]) window.dispatchEvent(new StorageEvent('storage', { key: Utils.KEYS.enabledModels, newValue }));
      expect(mocks.State.get('enabled_models')).toEqual({ [a]: true, [b]: true });
    } finally { globalThis.LLMConfig = real; }
  });

  it('marks the model card active in sync with the toggle', async () => {
    const { el } = await mount();
    const cb = toggleFor(el, paidModel().id);
    fireChange(cb, true);
    expect(cb.closest('.vault-model-card').classList.contains('active')).toBe(true);
    fireChange(cb, false);
    expect(cb.closest('.vault-model-card').classList.contains('active')).toBe(false);
  });

  it('ignores toggles on a free model (always on, never written to state)', async () => {
    const { el } = await mount();
    const id = freeModel().id;
    toggleFor(el, id).dispatchEvent(new window.Event('change', { bubbles: true }));
    expect(mocks.State.get('enabled_models')[id]).toBeUndefined();
  });
});

describe('VaultView own API keys', () => {
  afterEach(() => { delete window.NiceDesktop; OwnKeys._test.reset(); });

  it('has no Keys and no own-keys section on the website', async () => {
    const { el } = await mountView(VaultView);
    expect(el.querySelector('[data-show="keys"]')).toBeNull();
    expect(el.querySelector('.vault-own-list')).toBeNull();
  });

  it('offers Keys beside the model kinds in the desktop app', async () => {
    window.NiceDesktop = { llm: { providers: async () => [{ id: 'openai', label: 'OpenAI', hasKey: false }], models: async () => [] } };
    const { el } = await mountView(VaultView);
    const keys = el.querySelector('.vault-kind [data-show="keys"]');
    expect(keys.textContent).toBe('Keys');
    expect(keys.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('VaultView own servers (Models › Keys)', () => {
  let prevQuery;
  beforeEach(() => { prevQuery = Router.hashQuery; Router.hashQuery = () => ({ show: 'keys' }); });
  afterEach(() => { Router.hashQuery = prevQuery; delete window.NiceDesktop; OwnKeys._test.reset(); });

  function desktop(servers = []) {
    const list = [...servers];
    const llm = {
      providers: vi.fn(async () => [{ id: 'openai', label: 'OpenAI', hasKey: false }, ...list]),
      models: vi.fn(async (p) => (p.startsWith('c') ? [{ id: 'llama3.2:latest', label: 'llama3.2:latest' }] : [])),
      clearKey: vi.fn(async () => true),
      addEndpoint: vi.fn(async (e) => {
        list.push({ id: 'cnew000001', label: e.label, hasKey: true, custom: true, base: e.base, keyed: !!e.key });
        return { id: 'cnew000001', label: e.label, base: e.base, models: [] };
      }),
    };
    window.NiceDesktop = { llm };
    return llm;
  }
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };

  it('offers Ollama first, and a preset fills the name and address', async () => {
    desktop();
    await OwnKeys.load();
    const { el } = await mountView(VaultView);
    const form = el.querySelector('.vault-server-form');
    expect(form).not.toBeNull();
    expect(form.querySelector('[name="label"]').value).toBe('Ollama');
    expect(form.querySelector('[name="base"]').value).toBe('http://localhost:11434/v1');
    const kind = form.querySelector('[name="kind"]');
    kind.value = 'lmstudio';
    kind.dispatchEvent(new Event('change'));
    expect(form.querySelector('[name="label"]').value).toBe('LM Studio');
    expect(form.querySelector('[name="base"]').value).toBe('http://localhost:1234/v1');
    // A name typed over stays when the preset changes.
    form.querySelector('[name="label"]').value = 'Studio box';
    kind.value = 'llamacpp';
    kind.dispatchEvent(new Event('change'));
    expect(form.querySelector('[name="label"]').value).toBe('Studio box');
    expect(form.querySelector('[name="base"]').value).toBe('http://localhost:8080/v1');
    // The built-in providers' list doesn't show servers.
    expect([...el.querySelectorAll('.vault-key-row')].map(r => r.dataset.provider)).toEqual(['openai']);
  });

  it('adds a server, clears the key field, and lists it with its models', async () => {
    const llm = desktop();
    await OwnKeys.load();
    const { el } = await mountView(VaultView);
    const form = el.querySelector('.vault-server-form');
    form.querySelector('[name="key"]').value = 'sk-local-123456';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(llm.addEndpoint).toHaveBeenCalledWith({ label: 'Ollama', base: 'http://localhost:11434/v1', key: 'sk-local-123456' });
    const row = [...el.querySelectorAll('.vault-key-row')].find(r => r.dataset.provider === 'cnew000001');
    expect(row.textContent).toContain('Ollama');
    expect(row.textContent).toContain('http://localhost:11434/v1');
    expect(row.textContent).toContain('1 model');
    expect(el.querySelector('.vault-server-form [name="key"]').value).toBe('');
    expect(el.innerHTML).not.toContain('sk-local-123456');
  });

  it('shows why a server could not be added, and keeps what was typed', async () => {
    const llm = desktop();
    llm.addEndpoint.mockRejectedValueOnce({ code: 'ENETWORK', message: 'Could not reach localhost:11434: ECONNREFUSED. Is it running?' });
    await OwnKeys.load();
    const { el } = await mountView(VaultView);
    const form = el.querySelector('.vault-server-form');
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(form.querySelector('.vault-key-err').textContent).toMatch(/Is it running\?/);
    expect(form.querySelector('[name="base"]').value).toBe('http://localhost:11434/v1');
    expect(form.querySelector('button[type="submit"]').disabled).toBe(false);
  });

  it('has no server form in a desktop app too old to add one', async () => {
    window.NiceDesktop = { llm: { providers: async () => [{ id: 'openai', label: 'OpenAI', hasKey: false }], models: async () => [] } };
    await OwnKeys.load();
    const { el } = await mountView(VaultView);
    expect(el.querySelector('.vault-key-row')).not.toBeNull();
    expect(el.querySelector('.vault-server-form')).toBeNull();
  });
});

describe('VaultView header row', () => {
  let slot, prevHeadActions;
  beforeEach(() => {
    slot = document.createElement('div');
    document.body.appendChild(slot);
    prevHeadActions = Router.headActions;
    Router.headActions = () => slot;
  });
  afterEach(() => { Router.headActions = prevHeadActions; slot.remove(); });

  it('leaves the token balance to the Wallet', async () => {
    const { el } = await mountView(VaultView, { state: { enabled_models: {}, token_balance: { pools: { standard: { allowance: 1000, used: 3, purchased: 0 } } } } });
    expect(slot.textContent).not.toMatch(/tokens|Buy more/);
    expect(el.textContent).not.toMatch(/Buy more|allowance/);
  });

  it('puts the menus\' kind picker in the header, not the page', async () => {
    const { el } = await mountView(VaultView, { state: { enabled_models: {}, token_balance: { pools: {} } } });
    expect(el.querySelector('.vault-kind')).toBeNull();
    const group = slot.querySelector('.vault-kind');
    expect(group.getAttribute('aria-label')).toBe('Which models to show');
    expect([...group.querySelectorAll('[data-kind]')].map(b => b.textContent)).toEqual(['All', 'Open-weight', 'Closed']);
  });

  it('filters the cards to the kind the picker shows', async () => {
    let kind = 'all';
    const open = new Set(['gpt-oss-120b']);
    globalThis.LLMConfig = {
      KIND_EVENT: 'nice:model-kind',
      kind: () => kind,
      setKind: (k) => { kind = k; document.dispatchEvent(new CustomEvent('nice:model-kind')); },
      fitsKind: (id, k = kind) => k === 'all' || (k === 'open') === open.has(id),
    };
    try {
      const { el } = await mountView(VaultView, { state: { enabled_models: {}, token_balance: { pools: {} } } });
      const shown = () => [...el.querySelectorAll('.vault-model-card')].filter(c => !c.hidden).map(c => c.dataset.model);
      expect(shown().length).toBeGreaterThan(1);
      slot.querySelector('[data-kind="open"]').click();
      expect(shown()).toEqual(['gpt-oss-120b']);
      expect(slot.querySelector('[data-kind="open"]').getAttribute('aria-pressed')).toBe('true');
      // A plan section with none of that kind goes.
      const visibleSections = [...el.querySelectorAll('.vault-subsection')].filter(s => !s.hidden);
      expect(visibleSections).toHaveLength(1);
      slot.querySelector('[data-kind="all"]').click();
      expect(shown().length).toBeGreaterThan(1);
    } finally {
      delete globalThis.LLMConfig;
    }
  });

  it('unlocks the paid models when the user signs in', async () => {
    loadModule('views/vault.js'); // it listens to State, and the harness clears that before each test
    const { el } = await mountView(VaultView, { state: { enabled_models: {}, token_balance: { pools: {} } } });
    const locked = () => el.querySelector('.vault-model-card[data-model="gpt-5-mini"]').classList.contains('vault-model-locked');
    expect(locked()).toBe(true);
    mocks.State.set('user', { id: 'u1' });
    expect(locked()).toBe(false);
  });

  it('groups the paid models as one, with no plan or add-on badges', async () => {
    const { el } = await mount();
    const titles = [...el.querySelectorAll('.vault-subsection-title')].map(t => t.textContent.trim());
    expect(titles).toEqual(['Free', 'Paid']);
    expect(el.textContent).not.toMatch(/Included in Pro|add-on/i);
    expect(el.querySelector('.vault-paid-heading a[href="#/billing"]').textContent).toBe('Add credit');
  });

  it('keeps credit details collapsed until requested and explains how to check usage', async () => {
    const { el } = await mount();
    const info = el.querySelector('.vault-credit-info');
    const details = el.querySelector('#' + info.getAttribute('aria-controls'));
    expect(details.hidden).toBe(true);
    expect(info.getAttribute('aria-expanded')).toBe('false');
    info.click();
    expect(info.getAttribute('aria-expanded')).toBe('true');
    expect(details.hidden).toBe(false);
    expect(details.textContent).toContain('Thinking counts as output');
    expect(details.textContent).toContain('arrow above a reply or Details on a phone');
    info.click();
    expect(details.hidden).toBe(true);
    expect(info.getAttribute('aria-expanded')).toBe('false');
  });

  it('says nothing of adding credit in the phone apps, which sell none', async () => {
    vi.stubGlobal('Subscription', { ...globalThis.Subscription, canBuy: () => false });
    try {
      const { el } = await mount();
      expect(el.querySelector('#vault-credit-details').textContent).toContain('rates on each card');
      expect(el.textContent).not.toMatch(/add credit/i);
      expect(el.querySelector('a[href="#/billing"]')).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('lists the paid models cheapest first, by what a short message costs', async () => {
    const { el } = await mount();
    const paid = [...el.querySelectorAll('.vault-model-grid')].at(-1);
    const ids = [...paid.querySelectorAll('input[data-model]')].map(cb => cb.dataset.model);
    expect(ids.length).toBeGreaterThan(1);
    ids.forEach(id => expect(TokenConfig.isFreeModel(id), id).toBe(false));
    const costs = ids.map(id => TokenConfig.shortMessageMicros(id));
    expect(costs).toEqual([...costs].sort((a, b) => a - b));
  });
});
