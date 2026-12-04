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
    expect(mocks.Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Model Enabled' }));
  });

  it('disables a paid model', async () => {
    const { el } = await mount();
    const id = paidModel().id;
    const cb = toggleFor(el, id);
    fireChange(cb, true);
    fireChange(cb, false);

    expect(mocks.State.get('enabled_models')[id]).toBe(false);
    expect(mocks.Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Model Disabled' }));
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
    const { el } = await mountView(VaultView, { state: { enabled_models: {}, token_balance: { pools: {} } } });
    const locked = () => el.querySelector('.vault-model-card[data-model="gpt-5-mini"]').classList.contains('vault-model-locked');
    expect(locked()).toBe(true);
    mocks.State.set('user', { id: 'u1' });
    // The app announces a sign-in's account load with this event.
    document.dispatchEvent(new CustomEvent('nice:subscription-change'));
    expect(locked()).toBe(false);
  });

  it('groups the paid models as one, with no plan or add-on badges', async () => {
    const { el } = await mount();
    const titles = [...el.querySelectorAll('.vault-subsection-title')].map(t => t.textContent.trim());
    expect(titles).toEqual(['Free', 'Uses credit']);
    expect(el.textContent).not.toMatch(/Included in Pro|add-on/i);
    expect(el.textContent).toContain('Add credit on the Billing page');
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
