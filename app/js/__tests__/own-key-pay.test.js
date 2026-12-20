/**
 * Paying for a La Forge model with the user's own key (desktop app): the
 * per-model choice (OwnKeys.payWith), the twin it resolves to
 * (ModelCatalog.ownTwin, mirroring nice-ai's *_MODEL_MAPs), and what
 * follows from it: no credit price, no effort levels, no sign-in, and the
 * request going to the desktop app instead of nice-ai.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('views/vault.js');

function fakeLlm(models = { anthropic: [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }, { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' }] }) {
  return {
    providers: vi.fn(async () => Object.keys(models).map(id => ({ id, label: ModelCatalog.OWN_KEY_PROVIDERS[id] || id, hasKey: true }))),
    models: vi.fn(async (p) => models[p] || []),
    chat: vi.fn(async () => ({ content: [{ type: 'text', text: 'from my key' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })),
  };
}

beforeEach(() => {
  OwnKeys._test.reset();
  localStorage.removeItem(Utils.KEYS.payWith);
  localStorage.removeItem(Utils.KEYS.ownModels);
  delete window.NiceDesktop;
});
afterEach(() => { delete window.NiceDesktop; });

describe('the twin map', () => {
  it("points each paid Anthropic, OpenAI and Google model at nice-ai's upstream model", () => {
    // Mirrors nice-ai's ANTHROPIC_ / OPENAI_ / GEMINI_MODEL_MAP: change both together.
    const map = Object.fromEntries(ModelCatalog.MODEL_CATALOG.map(m => [m.id, ModelCatalog.ownTwin(m.id)]).filter(([, t]) => t));
    expect(map).toEqual({
      'claude-5-5-haiku': { provider: 'anthropic', model: 'claude-haiku-5-5' },
      'claude-4-6-sonnet': { provider: 'anthropic', model: 'claude-sonnet-5-5' },
      'claude-4-7-opus': { provider: 'anthropic', model: 'claude-opus-5-5' },
      'claude-5-2-fable': { provider: 'anthropic', model: 'claude-fable-5-2' },
      'gpt-5-mini': { provider: 'openai', model: 'gpt-6-luna' },
      'gpt-6-1-terra': { provider: 'openai', model: 'gpt-6.1-terra' },
      'openai-o3': { provider: 'openai', model: 'gpt-6.2-sol' },
      'gpt-5-4-pro': { provider: 'openai', model: 'gpt-6.2-astra' },
      'gemini-2-5-pro': { provider: 'google', model: 'gemini-4-carbon' },
    });
  });

  it('gives no twin to the free models, which cost nothing anyway', () => {
    for (const m of ModelCatalog.MODEL_CATALOG) {
      if (TokenConfig.isFreeModel(m.id)) expect(ModelCatalog.ownTwin(m.id), m.id).toBeNull();
    }
  });
});

describe('paying with my key', () => {
  it('pays with tokens until the user picks their key, and remembers the pick on this computer', () => {
    expect(OwnKeys.payWith('claude-4-7-opus')).toBe('tokens');
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    expect(OwnKeys.payWith('claude-4-7-opus')).toBe('key');
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.payWith))).toEqual({ 'claude-4-7-opus': 'key' });
    OwnKeys.setPayWith('claude-4-7-opus', 'tokens');
    expect(localStorage.getItem(Utils.KEYS.payWith)).toBe('{}');
  });

  it("goes to the twin only when the user's key lists it", async () => {
    window.NiceDesktop = { llm: fakeLlm() };
    await OwnKeys.load();
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    OwnKeys.setPayWith('claude-5-2-fable', 'key'); // not on this key's list
    OwnKeys.setPayWith('gpt-5-mini', 'key');       // no OpenAI key
    expect(LLMConfig.resolve('claude-4-7-opus')).toBe('byo:anthropic:claude-opus-5-5');
    expect(LLMConfig.resolve('claude-5-2-fable')).toBe('claude-5-2-fable');
    expect(LLMConfig.resolve('gpt-5-mini')).toBe('gpt-5-mini');
    expect(LLMConfig.resolve('claude-4-6-sonnet')).toBe('claude-4-6-sonnet'); // tokens
  });

  it('does nothing on the website, where keys are not kept', () => {
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    expect(OwnKeys.twin('claude-4-7-opus')).toBeNull();
    expect(LLMConfig.resolve('claude-4-7-opus')).toBe('claude-4-7-opus');
    expect(LLMConfig.costLabel('claude-4-7-opus')).toBe('$8 / $40 per 1M tokens · about $0.0128 a short message');
  });

  it('shows no credit price, no effort levels and needs no sign-in on the key', async () => {
    window.NiceDesktop = { llm: fakeLlm() };
    await OwnKeys.load();
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    expect(LLMConfig.cost('claude-4-7-opus', 'high')).toBe(0);
    expect(LLMConfig.costLabel('claude-4-7-opus')).toBe('Your own key');
    expect(LLMConfig.costLabel('claude-4-7-opus', 'max')).toBe('Your own key');
    expect(LLMConfig.effortChoices('claude-4-7-opus', { streamed: true })).toEqual([]);
    expect(LLMConfig.planAllows('claude-4-7-opus')).toBe(true);
    expect(LLMConfig.label('claude-4-7-opus')).toBe('Claude Opus 5.5');
    // A model on La Forge credit keeps its price.
    expect(LLMConfig.costLabel('claude-4-6-sonnet')).toMatch(/^\$4 \/ \$20 per 1M tokens · about \$0\.0064 a short message$/);
  });

  it('sends the request to the desktop app, not nice-ai, whole on an older desktop app', async () => {
    const llm = fakeLlm();
    window.NiceDesktop = { llm };
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    const invoke = vi.fn();
    const savedSB = globalThis.SB;
    globalThis.SB = { ...savedSB, functions: { invoke } };
    try {
      // The key lists aren't loaded yet: the call waits for them.
      const turn = await AgentExecutor.converse(
        { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
        { tools: [], maxSteps: 1, effort: 'high', onDelta: () => {} },
      ).send('Hi');
      expect(invoke).not.toHaveBeenCalled();
      expect(llm.chat).toHaveBeenCalledTimes(1);
      const body = llm.chat.mock.calls[0][0];
      expect(body.model).toBe('byo:anthropic:claude-opus-5-5');
      expect(body.stream).toBeUndefined();
      expect(turn.text).toBe('from my key');
    } finally { globalThis.SB = savedSB; }
  });
});

describe('when the key can\'t take a model set to it', () => {
  it("fails closed: no credit spent, a reason given, and no credit price shown", async () => {
    const llm = fakeLlm({ anthropic: new Error('Invalid key') });
    llm.models = vi.fn(async () => { throw { code: 'EKEY', message: 'Invalid key' }; });
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(true);
    expect(OwnKeys.unavailable('claude-4-7-opus')).toMatch(/Anthropic key's models didn't load \(Invalid key\)/);
    expect(LLMConfig.costLabel('claude-4-7-opus')).toBe('Your own key');
    // La Forge's own price list still says what it costs on credit.
    expect(LLMConfig.cost('claude-4-7-opus')).toBe(0);
    expect(LLMConfig.listCost('claude-4-7-opus')).toBe(TokenConfig.shortMessageMicros('claude-4-7-opus'));

    const invoke = vi.fn();
    const savedSB = globalThis.SB;
    globalThis.SB = { ...savedSB, functions: { invoke } };
    try {
      const turn = await AgentExecutor.converse(
        { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
        { tools: [], maxSteps: 1 },
      ).send('Hi');
      expect(invoke).not.toHaveBeenCalled();
      expect(llm.chat).not.toHaveBeenCalled();
      expect(turn.error).toBeTruthy();
      expect(String(turn.text)).toMatch(/pay with your own Anthropic key/);
    } finally { globalThis.SB = savedSB; }
  });

  it("says it is checking until the key lists have been read", async () => {
    window.NiceDesktop = { llm: fakeLlm() };
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    expect(OwnKeys.checked()).toBe(false);
    await OwnKeys.load();
    expect(OwnKeys.checked()).toBe(true);
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(false);
  });

  it('counts a failed read of the providers as checked, and tells the page', async () => {
    const llm = fakeLlm();
    llm.providers = vi.fn(async () => { throw new Error('host down'); });
    window.NiceDesktop = { llm };
    const seen = [];
    const on = (e) => seen.push(e.detail.kind);
    document.addEventListener(OwnKeys.EVENT, on);
    await OwnKeys.load();
    document.removeEventListener(OwnKeys.EVENT, on);
    expect(OwnKeys.checked()).toBe(true);
    expect(seen).toContain('models');
  });

  it('says so when the key was removed', async () => {
    window.NiceDesktop = { llm: fakeLlm({ openai: [{ id: 'gpt-6-luna' }] }) };
    await OwnKeys.load();
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    expect(OwnKeys.unavailable('claude-4-7-opus')).toMatch(/no Anthropic key on this computer/);
  });
});

describe('the Models page', () => {
  it('offers Pay with on a card whose twin the key lists, and points the website to the desktop app', async () => {
    window.NiceDesktop = { llm: fakeLlm() };
    await OwnKeys.load();
    const el = document.createElement('div');
    document.body.appendChild(el);
    VaultView.render(el);
    const group = el.querySelector('.vault-pay[data-pay-model="claude-4-7-opus"]');
    expect(group).toBeTruthy();
    expect(group.getAttribute('role')).toBe('group');
    expect([...group.querySelectorAll('button')].map(b => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([['La Forge credit', 'true'], ['My Anthropic key', 'false']]);
    expect(el.querySelector('.vault-pay[data-pay-model="claude-4-6-sonnet"]')).toBeNull(); // not on this key's list
    group.querySelector('[data-pay="key"]').click();
    expect(OwnKeys.payWith('claude-4-7-opus')).toBe('key');
    expect(el.querySelector('.vault-model-card[data-model="claude-4-7-opus"] .vault-model-cost').textContent).toBe('Your own key');
    expect(el.querySelector('.vault-own-list').textContent).toContain('Claude Haiku 4.5');

    delete window.NiceDesktop;
    VaultView.render(el);
    expect(el.querySelector('.vault-pay')).toBeNull();
    expect(el.querySelector('.vault-model-card[data-model="claude-4-7-opus"] .vault-pay-note').textContent).toBe('Use your own Anthropic key in the desktop app');
    el.remove();
  });
});

describe('effort and streaming on the key', () => {
  // A desktop app that streams: pieces through onText, stop by id.
  function streamingLlm({ pieces = ['Hel', 'lo'], fail = null, hang = false } = {}) {
    const llm = fakeLlm();
    llm.stops = [];
    llm.stop = vi.fn(async (id) => { llm.stops.push(id); if (llm._reject) llm._reject({ code: 'ESTOPPED', message: 'Stopped.' }); return true; });
    llm.chatStream = vi.fn((id, body, onText) => new Promise((resolve, reject) => {
      llm._reject = reject;
      (async () => {
        for (const p of pieces) { await new Promise(r => setTimeout(r, 0)); onText(p); }
        if (hang) return;
        if (fail) reject(fail);
        else resolve({ content: [{ type: 'text', text: pieces.join('') }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 2 }, model: body.model });
      })();
    }));
    return llm;
  }
  const opus = (opts) => AgentExecutor.converse(
    { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
    { tools: [], maxSteps: 1, ...opts },
  );

  it("offers the model's effort levels on a desktop app that streams, and none on an older one", async () => {
    window.NiceDesktop = { llm: streamingLlm() };
    await OwnKeys.load();
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    expect(LLMConfig.effortChoices('claude-4-7-opus', { streamed: true })).toEqual(TokenConfig.effortLevels('claude-4-7-opus', { streamed: true }));
    expect(LLMConfig.effortChoices('claude-4-7-opus', { streamed: true })).toContain('max');
    expect(LLMConfig.costLabel('claude-4-7-opus', 'max')).toBe('Your own key');
    // A model only on the key (no La Forge twin) has none.
    expect(LLMConfig.effortChoices('byo:anthropic:claude-haiku-4-5', { streamed: true })).toEqual([]);
    delete window.NiceDesktop.llm.chatStream;
    expect(LLMConfig.effortChoices('claude-4-7-opus', { streamed: true })).toEqual([]);
  });

  it('offers Max on the key for the OpenAI models that take xhigh, and only there', async () => {
    const llm = streamingLlm();
    llm.providers = vi.fn(async () => ['openai', 'google'].map(id => ({ id, label: id, hasKey: true })));
    llm.models = vi.fn(async (p) => (p === 'openai'
      ? ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra'].map(id => ({ id, label: id }))
      : [{ id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' }]));
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    const on = { streamed: true };
    // On tokens: no Max for OpenAI, whatever the key could do.
    for (const id of ['gpt-5-mini', 'gpt-6-1-terra']) expect(LLMConfig.effortChoices(id, on)).not.toContain('max');
    for (const id of ['gpt-5-mini', 'gpt-6-1-terra', 'openai-o3', 'gpt-5-4-pro', 'gemini-2-5-pro']) OwnKeys.setPayWith(id, 'key');
    // On the key: Luna and Terra take xhigh; Sol and Astra aren't confirmed; Gemini has nothing above High.
    expect(LLMConfig.effortChoices('gpt-5-mini', on)).toEqual(['low', 'medium', 'high', 'max']);
    expect(LLMConfig.effortChoices('gpt-6-1-terra', on)).toEqual(['low', 'medium', 'high', 'max']);
    expect(LLMConfig.effortChoices('openai-o3', on)).toEqual(['low', 'medium', 'high']);
    expect(LLMConfig.effortChoices('gpt-5-4-pro', on)).toEqual(['low', 'medium', 'high']);
    expect(LLMConfig.effortChoices('gemini-2-5-pro', on)).toEqual(['low', 'medium', 'high']);
    expect(LLMConfig.costLabel('gpt-5-mini', 'max')).toBe('Your own key');
    // Not streamed (a web search reply): no Max.
    expect(LLMConfig.effortChoices('gpt-5-mini', { streamed: false })).toEqual(['low', 'medium', 'high']);
    // Token prices are untouched.
    expect(TokenConfig.effortLevels('gpt-5-mini', on)).not.toContain('max');
    // An older desktop app that doesn't stream: no levels at all.
    delete llm.chatStream;
    expect(LLMConfig.effortChoices('gpt-5-mini', on)).toEqual([]);
  });

  it('knows a key-paid twin takes effort before the key lists load, and believes the lists once they have', async () => {
    let release;
    const llm = streamingLlm();
    const lists = new Promise(r => { release = r; });
    llm.providers = vi.fn(async () => { await lists; return [{ id: 'openai', label: 'OpenAI', hasKey: true }]; });
    llm.models = vi.fn(async () => [{ id: 'gpt-6-luna', label: 'GPT-6 Luna' }]);
    window.NiceDesktop = { llm };
    OwnKeys.setPayWith('gpt-5-mini', 'key');
    OwnKeys.setPayWith('openai-o3', 'key');
    const loading = OwnKeys.load();
    // Before the lists: from the catalog's twin alone.
    expect(OwnKeys.effortOnKey('gpt-5-mini')).toBe(true);
    expect(LLMConfig.effortChoices('gpt-5-mini', { streamed: true })).toEqual(['low', 'medium', 'high', 'max']);
    expect(LLMConfig.effortChoices('openai-o3', { streamed: true })).toEqual(['low', 'medium', 'high']);
    release();
    await loading;
    // After: Luna is listed and keeps its levels; Sol isn't, so it can't run on the key and has none.
    expect(LLMConfig.effortChoices('gpt-5-mini', { streamed: true })).toEqual(['low', 'medium', 'high', 'max']);
    expect(OwnKeys.effortOnKey('openai-o3')).toBe(false);
    expect(LLMConfig.effortChoices('openai-o3', { streamed: true })).toEqual([]);
    // On tokens, the lists play no part.
    OwnKeys.setPayWith('gpt-5-mini', 'tokens');
    expect(OwnKeys.effortOnKey('gpt-5-mini')).toBe(false);
    expect(LLMConfig.effortChoices('gpt-5-mini', { streamed: true })).toEqual(['low', 'medium', 'high']);
  });

  it('streams the reply, with the effort level, and never through nice-ai', async () => {
    const llm = streamingLlm();
    window.NiceDesktop = { llm };
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    const seen = [];
    const turn = await opus({ effort: 'max', onDelta: (t) => seen.push(t) }).send('Hi');
    expect(llm.chatStream).toHaveBeenCalledTimes(1);
    expect(llm.chat).not.toHaveBeenCalled();
    const [id, body] = llm.chatStream.mock.calls[0];
    expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(body).toMatchObject({ model: 'byo:anthropic:claude-opus-5-5', effort: 'max' });
    expect(seen).toEqual(['Hel', 'Hello']);
    expect(turn.text).toBe('Hello');
  });

  it('never retries a stream that broke, and calls it an error, not a reply', async () => {
    const llm = streamingLlm({ pieces: ['Half a rep'], fail: { code: 'ECUTOFF', message: 'The reply was cut off: overloaded' } });
    window.NiceDesktop = { llm };
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    const turn = await opus({ onDelta: () => {} }).send('Hi');
    expect(llm.chatStream).toHaveBeenCalledTimes(1);
    expect(turn.error).toBeTruthy();
    expect(String(turn.text)).toMatch(/cut off/);
  });

  it('stops the request in the desktop app, keeps what arrived, and drops what comes after', async () => {
    const llm = streamingLlm({ pieces: ['one '], hang: true });
    window.NiceDesktop = { llm };
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    let stop = false;
    const seen = [];
    const turn = await opus({ onDelta: (t) => { seen.push(t); stop = true; }, shouldStop: () => stop }).send('Hi');
    expect(llm.stops).toHaveLength(1);
    expect(llm.stops[0]).toBe(llm.chatStream.mock.calls[0][0]);
    expect(seen).toEqual(['one ']);
    expect(turn.error).toBeFalsy();
  });
});

describe('adding a key on the Models page', () => {
  // A desktop app with an Anthropic key saved or not; setKey accepts keys starting "sk-good".
  function keyHost({ saved = false } = {}) {
    const has = { anthropic: saved };
    const list = { anthropic: [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }, { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' }] };
    return {
      providers: vi.fn(async () => [{ id: 'anthropic', label: 'Anthropic', hasKey: has.anthropic }, { id: 'openai', label: 'OpenAI', hasKey: false }]),
      models: vi.fn(async (p) => (has[p] ? list[p] : [])),
      setKey: vi.fn(async (p, k) => { if (!k.startsWith('sk-good')) throw { code: 'EKEY', message: 'Anthropic refused the key.' }; has[p] = true; return list[p]; }),
      clearKey: vi.fn(async (p) => { has[p] = false; }),
      chat: vi.fn(),
    };
  }
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };
  let el, savedRouter;
  beforeEach(() => {
    savedRouter = globalThis.Router;
    globalThis.Router = { ...savedRouter, hashQuery: () => (location.hash.includes('show=keys') ? { show: 'keys' } : {}) };
    el = document.createElement('div');
    document.body.appendChild(el);
    location.hash = '#/models';
  });
  afterEach(() => { el.remove(); globalThis.Router = savedRouter; delete globalThis.Confirm; });
  const card = (id) => el.querySelector(`.vault-model-card[data-model="${id}"]`);
  const submit = (form) => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

  it("asks for the key in the card when the maker has none, and pays with it once it's saved", async () => {
    const llm = keyHost();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    const ask = card('claude-4-7-opus').querySelector('[data-pay="key"]');
    expect(ask.textContent).toBe('My Anthropic key');
    ask.click();
    const input = card('claude-4-7-opus').querySelector('.vault-key-form input');
    expect(input.type).toBe('password');
    expect(input.getAttribute('autocomplete')).toBe('new-password');
    expect(document.activeElement).toBe(input);
    input.value = 'sk-good-secret-999';
    submit(input.form);
    await flush();
    expect(llm.setKey).toHaveBeenCalledWith('anthropic', 'sk-good-secret-999');
    expect(OwnKeys.payWith('claude-4-7-opus')).toBe('key');
    expect(card('claude-4-7-opus').querySelector('.vault-key-form')).toBeNull();
    expect(el.innerHTML).not.toContain('sk-good-secret-999');
    // Every card of that maker now offers the key without asking.
    expect(card('claude-4-6-sonnet').querySelector('[data-pay="key"]').dataset.payAsk).toBeUndefined();
  });

  it('lets a signed-out user pick their key, but not switch on a model they would pay for in tokens', async () => {
    window.NiceDesktop = { llm: keyHost() };
    await OwnKeys.load();
    VaultView.render(el); // signed out (no user in State)
    const c = card('claude-4-7-opus');
    expect(c.classList.contains('vault-model-locked')).toBe(false);
    expect(c.querySelector('.vault-toggle input').disabled).toBe(true);
    expect(c.querySelector('[data-pay="key"]')).toBeTruthy();
  });

  it('opens the key field from a card left on a key that was since removed', async () => {
    window.NiceDesktop = { llm: keyHost() };
    await OwnKeys.load();
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    VaultView.render(el);
    const key = card('claude-4-7-opus').querySelector('[data-pay="key"]');
    expect(key.getAttribute('aria-pressed')).toBe('true');
    key.click();
    expect(card('claude-4-7-opus').querySelector('.vault-key-form input')).toBeTruthy();
  });

  it('does not draw Models over another page when the key check ends after leaving', async () => {
    const llm = keyHost();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    card('claude-4-7-opus').querySelector('[data-pay="key"]').click();
    const input = card('claude-4-7-opus').querySelector('.vault-key-form input');
    input.value = 'sk-good-secret-999';
    submit(input.form);
    // The router draws the next page into the same element.
    el.innerHTML = '<p>another page</p>';
    await flush();
    expect(el.textContent).toBe('another page');
    // The key was still saved.
    expect(OwnKeys.payWith('claude-4-7-opus')).toBe('key');
  });

  it('says why a key was refused, in the card, and leaves it on tokens', async () => {
    const llm = keyHost();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    card('claude-4-7-opus').querySelector('[data-pay="key"]').click();
    const input = card('claude-4-7-opus').querySelector('.vault-key-form input');
    input.value = 'sk-bad';
    submit(input.form);
    await flush();
    expect(card('claude-4-7-opus').querySelector('.vault-key-err').textContent).toBe('Anthropic refused the key.');
    expect(OwnKeys.payWith('claude-4-7-opus')).toBe('tokens');
    card('claude-4-7-opus').querySelector('[data-key-cancel]').click();
    expect(card('claude-4-7-opus').querySelector('.vault-key-form')).toBeNull();
    expect(card('claude-4-7-opus').querySelector('[data-pay="tokens"]').getAttribute('aria-pressed')).toBe('true');
  });

  it('lists the makers under Keys, with a field for each missing key and a confirmed Remove', async () => {
    const llm = keyHost({ saved: true });
    window.NiceDesktop = { llm };
    globalThis.Confirm = { ask: vi.fn(async () => false) };
    await OwnKeys.load();
    location.hash = '#/models?show=keys';
    VaultView.render(el);
    expect(el.querySelector('.vault-model-card')).toBeNull();
    const row = (p) => [...el.querySelectorAll('.vault-key-row')].find(r => r.dataset.provider === p);
    expect(row('anthropic').textContent).toContain('Key saved · 2 models');
    expect(row('openai').querySelector('.vault-key-form input')).toBeTruthy();
    row('anthropic').querySelector('[data-key-remove]').click();
    await flush();
    expect(Confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ danger: true }));
    expect(llm.clearKey).not.toHaveBeenCalled(); // declined
    Confirm.ask.mockResolvedValue(true);
    row('anthropic').querySelector('[data-key-remove]').click();
    await flush();
    expect(llm.clearKey).toHaveBeenCalledWith('anthropic');
    expect(row('anthropic').querySelector('.vault-key-form input')).toBeTruthy();
  });

  it('keeps provider and model names out of the markup', async () => {
    const llm = keyHost({ saved: true });
    llm.providers = vi.fn(async () => [{ id: 'anthropic', label: '<img src=x onerror=alert(1)>', hasKey: true }]);
    llm.models = vi.fn(async () => [{ id: 'x"><b>', label: '<b>bold</b>' }]);
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    expect(el.querySelector('.vault-own-list b')).toBeNull();
    expect(el.querySelector('.vault-own-list').textContent).toContain('<b>bold</b>');
    location.hash = '#/models?show=keys';
    VaultView.render(el);
    expect(el.querySelector('.vault-key-list img')).toBeNull();
  });
});

/* A list that failed, or one that has changed since the app opened (a model
   pulled into Ollama), can be read again from Models › Keys, and a request
   on a model set to a key asks for that key's list again before it fails. */
describe('reading the lists again', () => {
  const OLLAMA = { id: 'cabc12345', label: 'Ollama', hasKey: true, custom: true, base: 'http://localhost:11434/v1', keyed: false };
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };
  let el, savedRouter;
  beforeEach(() => {
    savedRouter = globalThis.Router;
    globalThis.Router = { ...savedRouter, hashQuery: () => (location.hash.includes('show=keys') ? { show: 'keys' } : {}) };
    el = document.createElement('div');
    document.body.appendChild(el);
    location.hash = '#/models?show=keys';
  });
  afterEach(() => { el.remove(); globalThis.Router = savedRouter; vi.useRealTimers(); });
  const row = (p) => [...el.querySelectorAll('.vault-key-row')].find(r => r.dataset.provider === p);
  const again = (p) => row(p).querySelector('[data-key-refresh]');

  function host({ anthropic = true } = {}) {
    const state = { ollama: [{ id: 'llama3.2', label: 'llama3.2' }], ollamaUp: true, anthropicUp: true };
    const llm = {
      state,
      providers: vi.fn(async () => [{ id: 'anthropic', label: 'Anthropic', hasKey: anthropic }, OLLAMA]),
      models: vi.fn(async (p) => {
        if (p === 'anthropic') { if (!state.anthropicUp) throw { code: 'ENETWORK', message: 'Could not reach Anthropic: ENOTFOUND' }; return [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }]; }
        if (!state.ollamaUp) throw { code: 'ENETWORK', message: 'Could not reach Ollama: ECONNREFUSED. Is it running?' };
        return state.ollama.slice();
      }),
      addEndpoint: vi.fn(), setKey: vi.fn(), clearKey: vi.fn(), chat: vi.fn(),
    };
    return llm;
  }

  it('offers Try again on a server that was not running, and shows its models once it is', async () => {
    const llm = host();
    llm.state.ollamaUp = false;
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    expect(row('cabc12345').textContent).toContain('Could not reach Ollama: ECONNREFUSED. Is it running?');
    expect(again('cabc12345').textContent).toBe('Try again');
    llm.state.ollamaUp = true;
    again('cabc12345').click();
    expect(again('cabc12345').disabled).toBe(true);
    await flush();
    expect(row('cabc12345').textContent).toContain('1 model');
    expect(row('cabc12345').textContent).not.toContain('Could not reach');
    expect(OwnKeys.models().map(m => m.id)).toContain('byo:cabc12345:llama3.2');
    // The same button, now a plain Refresh, keeps the keyboard's place.
    expect(again('cabc12345').textContent).toBe('Refresh');
    expect(document.activeElement).toBe(again('cabc12345'));
  });

  it('offers Refresh on every server, for a model added there since the app opened', async () => {
    const llm = host();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    expect(row('cabc12345').textContent).toContain('1 model');
    llm.state.ollama.push({ id: 'qwen3:8b', label: 'qwen3:8b' });
    again('cabc12345').click();
    await flush();
    expect(row('cabc12345').textContent).toContain('2 models');
    expect(OwnKeys.models().map(m => m.id)).toContain('byo:cabc12345:qwen3:8b');
  });

  it('offers Try again on a key whose list did not load, and nothing more on one that did', async () => {
    const llm = host();
    llm.state.anthropicUp = false;
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    expect(row('anthropic').textContent).toContain('Could not reach Anthropic: ENOTFOUND');
    expect(again('anthropic').textContent).toBe('Try again');
    llm.state.anthropicUp = true;
    again('anthropic').click();
    await flush();
    expect(row('anthropic').textContent).toContain('Key saved · 1 model');
    expect(again('anthropic')).toBeNull();
    expect(document.activeElement).toBe(row('anthropic').querySelector('[data-key-remove]'));
  });

  it('does not draw Keys over another page when the lists come back after leaving', async () => {
    const llm = host();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    again('cabc12345').click();
    el.innerHTML = '<p>another page</p>';
    await flush();
    expect(el.textContent).toBe('another page');
  });

  it('keeps what is typed but not yet saved when the lists are read again', async () => {
    const llm = host({ anthropic: false });
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    const field = (n) => el.querySelector(`.vault-server-form [name="${n}"]`);
    const keyField = () => row('anthropic').querySelector('.vault-key-form input[name="key"]');
    field('kind').value = 'other';
    field('label').value = 'GPU box';
    field('base').value = 'http://192.168.1.50:8000/v1';
    field('key').value = 'typed-not-saved';
    keyField().value = 'pasted-not-saved';
    llm.state.ollama.push({ id: 'qwen3:8b', label: 'qwen3:8b' });
    again('cabc12345').click();
    await flush();
    expect(row('cabc12345').textContent).toContain('2 models');
    expect(field('kind').value).toBe('other');
    expect(field('label').value).toBe('GPU box');
    expect(field('base').value).toBe('http://192.168.1.50:8000/v1');
    expect(field('key').value).toBe('typed-not-saved');
    expect(keyField().value).toBe('pasted-not-saved');
    expect(document.activeElement).toBe(again('cabc12345'));
    // The buttons drawn again still work.
    llm.state.ollama.push({ id: 'phi4', label: 'phi4' });
    again('cabc12345').click();
    // Back in a field before the lists are in: the keyboard is left there.
    field('base').focus();
    await flush();
    expect(row('cabc12345').textContent).toContain('3 models');
    expect(field('base').value).toBe('http://192.168.1.50:8000/v1');
    expect(document.activeElement).toBe(field('base'));
  });

  it('shows a list that loaded on a later try, with Keys open', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    const llm = host();
    llm.state.ollamaUp = false;
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    llm.state.ollamaUp = true;
    vi.setSystemTime(Date.now() + 15000);
    llm.models.mockClear();
    // Opening Models › Keys asks for the failed list again (paced).
    VaultView.render(el);
    expect(row('cabc12345').textContent).toContain('Could not reach Ollama');
    await flush();
    expect(llm.models.mock.calls.map(c => c.slice(0, 1))).toEqual([['cabc12345']]);
    expect(row('cabc12345').textContent).toContain('1 model');
    expect(row('cabc12345').textContent).not.toContain('Could not reach');
    expect(again('cabc12345').textContent).toBe('Refresh');
  });

  it('shows it while a key is being typed too, and leaves the field alone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    const llm = host({ anthropic: false });
    llm.state.ollamaUp = false;
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    const input = row('anthropic').querySelector('.vault-key-form input[name="key"]');
    input.focus();
    input.value = 'half-a-key';
    llm.state.ollamaUp = true;
    vi.setSystemTime(Date.now() + 15000);
    await OwnKeys.load();
    await flush();
    expect(row('cabc12345').textContent).toContain('1 model');
    expect(again('cabc12345').textContent).toBe('Refresh');
    // The same field, still holding the key and the keyboard.
    expect(input.isConnected).toBe(true);
    expect(input.value).toBe('half-a-key');
    expect(document.activeElement).toBe(input);
  });

  it('keeps the keyboard on a row\'s button when the row is drawn again under it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    const llm = host({ anthropic: false });
    llm.state.ollamaUp = false;
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    row('anthropic').querySelector('.vault-key-form input[name="key"]').value = 'half-a-key';
    row('cabc12345').querySelector('[data-key-remove]').focus();
    llm.state.ollamaUp = true;
    vi.setSystemTime(Date.now() + 15000);
    await OwnKeys.load();
    await flush();
    expect(row('cabc12345').textContent).toContain('1 model');
    expect(document.activeElement).toBe(row('cabc12345').querySelector('[data-key-remove]'));
    expect(row('anthropic').querySelector('.vault-key-form input[name="key"]').value).toBe('half-a-key');
  });

  it('draws the whole page again when the rows change, unless something is typed', async () => {
    const llm = host();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    VaultView.render(el);
    // The Add server form opens with its preset filled in: that is not typing.
    expect(el.querySelector('.vault-server-form [name="base"]').value).toBe('http://localhost:11434/v1');
    const BOX = { id: 'cdef67890', label: 'GPU box', hasKey: true, custom: true, base: 'http://192.168.1.50:8000/v1', keyed: false };
    llm.providers.mockImplementation(async () => [{ id: 'anthropic', label: 'Anthropic', hasKey: true }, OLLAMA, BOX]);
    await OwnKeys.load(true);
    await flush();
    expect(row('cdef67890').textContent).toContain('GPU box');

    // With an address typed, the page is left as it is.
    el.querySelector('.vault-server-form [name="base"]').value = 'http://10.0.0.7:1234/v1';
    llm.providers.mockImplementation(async () => [{ id: 'anthropic', label: 'Anthropic', hasKey: true }, OLLAMA]);
    await OwnKeys.load(true);
    await flush();
    expect(el.querySelector('.vault-server-form [name="base"]').value).toBe('http://10.0.0.7:1234/v1');
    expect(row('cdef67890')).toBeTruthy();
  });

  it("asks for a key's list again before a request on it fails, and not for another server's", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
    const llm = host();
    llm.state.anthropicUp = false;
    llm.state.ollamaUp = false;
    window.NiceDesktop = { llm };
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    await OwnKeys.load();
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(true);
    llm.state.anthropicUp = true;
    llm.models.mockClear();

    // Straight after the failure: not asked again yet, and still blocked.
    await OwnKeys.ready('claude-4-7-opus');
    expect(llm.models).not.toHaveBeenCalled();
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(true);

    vi.setSystemTime(Date.now() + 10000);
    await OwnKeys.ready('claude-4-7-opus');
    expect(llm.models.mock.calls.map(c => c.slice(0, 1))).toEqual([['anthropic']]);
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(false);
    expect(LLMConfig.resolve('claude-4-7-opus')).toBe('byo:anthropic:claude-opus-5-5');

    // The server that is still down is not this model's to wait for.
    vi.setSystemTime(Date.now() + 60000);
    llm.models.mockClear();
    await OwnKeys.ready('claude-4-7-opus');
    expect(llm.models).not.toHaveBeenCalled();
    expect(OwnKeys.groups().get('cabc12345').error).toMatch(/Is it running/);
  });
});

