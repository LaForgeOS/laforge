import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

/* OwnKeys is loaded by setup.js. A fake window.NiceDesktop.llm, shaped like
   desktop/preload.js. */
function fakeLlm({ keys = { openai: true }, models = { openai: [{ id: 'gpt-5', label: 'GPT-5' }, { id: 'gpt-4o', label: 'GPT-4o' }] } } = {}) {
  const saved = { ...keys };
  return {
    providers: vi.fn(async () => [
      { id: 'anthropic', label: 'Anthropic', hasKey: !!saved.anthropic },
      { id: 'openai', label: 'OpenAI', hasKey: !!saved.openai },
    ]),
    models: vi.fn(async (p) => {
      if (models[p] instanceof Error) throw { code: 'EKEY', message: models[p].message };
      return models[p] || [];
    }),
    setKey: vi.fn(async (p) => { saved[p] = true; return models[p] || []; }),
    clearKey: vi.fn(async (p) => { delete saved[p]; }),
    chat: vi.fn(async () => ({ content: [{ type: 'text', text: 'hi' }] })),
  };
}
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)); };

beforeEach(() => { OwnKeys._test.reset(); localStorage.removeItem(Utils.KEYS.ownModels); delete window.NiceDesktop; });
afterEach(() => { delete window.NiceDesktop; document.body.innerHTML = ''; vi.useRealTimers(); });

describe('OwnKeys', () => {
  it('reads and makes own-key ids', () => {
    expect(OwnKeys.idFor('openai', 'gpt-5')).toBe('byo:openai:gpt-5');
    expect(OwnKeys.parse('byo:groq:meta-llama/llama-4:scout')).toEqual({ provider: 'groq', model: 'meta-llama/llama-4:scout' });
    for (const bad of ['gpt-5', 'byo:', 'byo:openai', 'byo:openai:', 'byo::x', null]) expect(OwnKeys.parse(bad)).toBeNull();
    expect(OwnKeys.isOwnKey('byo:openai:gpt-5')).toBe(true);
    expect(OwnKeys.isOwnKey('gpt-5-mini')).toBe(false);
  });

  it('is off on the website: no models, and a call says it runs in the desktop app', async () => {
    expect(OwnKeys.available()).toBe(false);
    await OwnKeys.load();
    expect(OwnKeys.models()).toEqual([]);
    OwnKeys.setOn('byo:openai:gpt-5', true);
    expect(OwnKeys.switchedOn()).toEqual([]);
    await expect(OwnKeys.chat({})).rejects.toMatchObject({ code: 'ENODESKTOP' });
  });

  it('loads the models of providers with a key, and says when a list fails', async () => {
    window.NiceDesktop = { llm: fakeLlm({ keys: { openai: true, anthropic: true }, models: { openai: [{ id: 'gpt-5', label: 'GPT-5' }], anthropic: new Error('Anthropic refused the key.') } }) };
    const heard = vi.fn();
    document.addEventListener(OwnKeys.EVENT, heard);
    await OwnKeys.load();
    document.removeEventListener(OwnKeys.EVENT, heard);
    expect(heard).toHaveBeenCalled();
    expect([...OwnKeys.groups().keys()]).toEqual(['anthropic', 'openai']);
    expect(OwnKeys.groups().get('anthropic')).toMatchObject({ models: [], error: 'Anthropic refused the key.' });
    expect(OwnKeys.models()).toEqual([{ id: 'byo:openai:gpt-5', label: 'GPT-5', provider: 'openai', providerLabel: 'OpenAI' }]);
    expect(OwnKeys.label('byo:openai:gpt-5')).toBe('GPT-5');
    expect(OwnKeys.label('byo:openai:gpt-9')).toBe('gpt-9');
    expect(OwnKeys.providerLabel('byo:openai:gpt-5')).toBe('OpenAI (your key)');
  });

  it('tries the providers again after a failed read', async () => {
    const llm = fakeLlm();
    llm.providers.mockRejectedValueOnce({ code: 'EUNKNOWN', message: 'x' });
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    expect(OwnKeys.models()).toEqual([]);
    await OwnKeys.load();
    expect(OwnKeys.models()).toHaveLength(2);
  });

  it('keeps the switched-on models on this computer, and offers only those that can run', async () => {
    window.NiceDesktop = { llm: fakeLlm() };
    await OwnKeys.load();
    OwnKeys.setOn('byo:openai:gpt-5', true);
    OwnKeys.setOn('byo:openai:gone', true);
    OwnKeys.setOn('not-own', true);
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.ownModels))).toEqual(['byo:openai:gpt-5', 'byo:openai:gone']);
    expect(OwnKeys.switchedOn()).toEqual(['byo:openai:gpt-5']);
    OwnKeys.setOn('byo:openai:gpt-5', false);
    expect(OwnKeys.switchedOn()).toEqual([]);
  });

  it('saves a key through the desktop app, which checks it, then reads its models', async () => {
    const llm = fakeLlm({ keys: {} });
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    expect(OwnKeys.providerList().find(p => p.id === 'openai').hasKey).toBe(false);
    await OwnKeys.saveKey('openai', '  sk-secret-123  ');
    expect(llm.setKey).toHaveBeenCalledWith('openai', 'sk-secret-123');
    expect(OwnKeys.providerList().find(p => p.id === 'openai').hasKey).toBe(true);
    expect(OwnKeys.models().map(m => m.id)).toContain('byo:openai:gpt-5');
  });

  it('refuses an empty key without asking the desktop app, and passes on its refusal', async () => {
    const llm = fakeLlm({ keys: {} });
    llm.setKey = vi.fn(async () => { throw { code: 'EKEY', message: 'OpenAI refused the key.' }; });
    window.NiceDesktop = { llm };
    await expect(OwnKeys.saveKey('openai', '   ')).rejects.toMatchObject({ code: 'EINVAL' });
    expect(llm.setKey).not.toHaveBeenCalled();
    await expect(OwnKeys.saveKey('openai', 'sk-bad-key-1')).rejects.toMatchObject({ code: 'EKEY' });
  });

  it('removes a key and its models', async () => {
    const llm = fakeLlm();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    await OwnKeys.removeKey('openai');
    expect(llm.clearKey).toHaveBeenCalledWith('openai');
    expect(OwnKeys.models()).toEqual([]);
  });

  it('sends API keys to Models › Keys', () => {
    location.hash = '#/code';
    OwnKeys.openKeys();
    expect(location.hash).toBe(OwnKeys.KEYS_ROUTE);
    expect(OwnKeys.KEYS_ROUTE).toBe('#/models?show=keys');
  });

  it('reads the servers the user added, and names their models by server', async () => {
    const llm = fakeLlm();
    const base = llm.providers.getMockImplementation();
    llm.providers.mockImplementation(async () => [
      ...(await base()),
      { id: 'cabc12345', label: 'Ollama', hasKey: true, custom: true, base: 'http://localhost:11434/v1', keyed: false },
      { id: 'cxyz98765', label: 'OpenRouter', hasKey: true, custom: true, base: 'https://openrouter.ai/api/v1', keyed: true },
    ]);
    llm.models.mockImplementation(async (p) => (p === 'cabc12345' ? [{ id: 'llama3.2:latest', label: 'llama3.2:latest' }] : p === 'openai' ? [{ id: 'gpt-5', label: 'GPT-5' }] : []));
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    expect(OwnKeys.models().map(m => m.id)).toContain('byo:cabc12345:llama3.2:latest');
    expect(OwnKeys.providerLabel('byo:cabc12345:llama3.2:latest')).toBe('Ollama (your server)');
    expect(OwnKeys.providerLabel('byo:openai:gpt-5')).toBe('OpenAI (your key)');
    expect(OwnKeys.isCustom('cabc12345')).toBe(true);
    expect(OwnKeys.isCustom('openai')).toBe(false);
    expect(OwnKeys.isLocal('cabc12345')).toBe(true);
    expect(OwnKeys.isLocal('cxyz98765')).toBe(false);
    expect(OwnKeys.isLocal('openai')).toBe(false);
    expect(OwnKeys.providerList().find(p => p.id === 'cxyz98765')).toEqual({ id: 'cxyz98765', label: 'OpenRouter', hasKey: true, custom: true, base: 'https://openrouter.ai/api/v1', keyed: true });
    expect(OwnKeys.canSearch('byo:cabc12345:llama3.2:latest')).toBe(false);
  });

  it('counts a server on the user\'s own network as local, as the desktop app takes it over http', async () => {
    const llm = fakeLlm();
    const base = llm.providers.getMockImplementation();
    const servers = { cbox00001: 'http://gpu-box:11434/v1', clan00002: 'http://gpu-box.local:11434/v1', cip000003: 'http://192.168.1.20:11434/v1', cpub00004: 'https://gpu-box.example.com/v1', cpub00005: 'https://openrouter.ai/api/v1' };
    llm.providers.mockImplementation(async () => [
      ...(await base()),
      ...Object.entries(servers).map(([id, b]) => ({ id, label: id, hasKey: true, custom: true, base: b, keyed: false })),
    ]);
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    expect(OwnKeys.isLocal('cbox00001')).toBe(true);
    expect(OwnKeys.isLocal('clan00002')).toBe(true);
    expect(OwnKeys.isLocal('cip000003')).toBe(true);
    expect(OwnKeys.isLocal('cpub00004')).toBe(false);
    expect(OwnKeys.isLocal('cpub00005')).toBe(false);
  });

  it('adds a server through the desktop app, then reads its models; an older app says to update', async () => {
    window.NiceDesktop = { llm: fakeLlm() };
    expect(OwnKeys.canAddEndpoints()).toBe(false);
    await expect(OwnKeys.addEndpoint({ base: 'http://localhost:11434/v1' })).rejects.toMatchObject({ code: 'ENODESKTOP' });
    const llm = fakeLlm();
    llm.addEndpoint = vi.fn(async (e) => ({ id: 'cabc12345', label: e.label, base: e.base, models: [] }));
    window.NiceDesktop = { llm };
    expect(OwnKeys.canAddEndpoints()).toBe(true);
    await expect(OwnKeys.addEndpoint({ base: '  ' })).rejects.toMatchObject({ code: 'EINVAL' });
    expect(llm.addEndpoint).not.toHaveBeenCalled();
    await OwnKeys.addEndpoint({ label: ' Ollama ', base: ' http://localhost:11434/v1 ', key: '' });
    expect(llm.addEndpoint).toHaveBeenCalledWith({ label: 'Ollama', base: 'http://localhost:11434/v1', key: '' });
    expect(llm.providers).toHaveBeenCalled();
  });

  it('switches a new server\'s models on for the chat, once, when it is added', async () => {
    const list = [{ id: 'llama3.2:latest', label: 'llama3.2:latest' }, { id: 'qwen3:8b', label: 'qwen3:8b' }];
    const llm = fakeLlm();
    const servers = [];
    const base = llm.providers.getMockImplementation();
    llm.providers.mockImplementation(async () => [...(await base()), ...servers]);
    llm.models.mockImplementation(async (p) => (p === 'cabc12345' ? list : p === 'openai' ? [{ id: 'gpt-5', label: 'GPT-5' }] : []));
    llm.addEndpoint = vi.fn(async (e) => {
      servers.push({ id: 'cabc12345', label: e.label, hasKey: true, custom: true, base: e.base, keyed: false });
      return { id: 'cabc12345', label: e.label, base: e.base, models: list, total: 2 };
    });
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    OwnKeys.setOn('byo:openai:gpt-5', true);
    const kinds = [];
    const on = (e) => kinds.push(e.detail.kind);
    document.addEventListener(OwnKeys.EVENT, on);
    const out = await OwnKeys.addEndpoint({ label: 'Ollama', base: 'http://localhost:11434/v1' });
    document.removeEventListener(OwnKeys.EVENT, on);
    expect(out.on).toBe(2);
    // After what was on already, in one switch.
    expect(OwnKeys.switchedOn()).toEqual(['byo:openai:gpt-5', 'byo:cabc12345:llama3.2:latest', 'byo:cabc12345:qwen3:8b']);
    expect(kinds.filter(k => k === 'switched')).toHaveLength(1);
    // A model the user switches off stays off when the lists are read again.
    OwnKeys.setOn('byo:cabc12345:qwen3:8b', false);
    await OwnKeys.load(true);
    await OwnKeys.reload('cabc12345');
    expect(OwnKeys.isOn('byo:cabc12345:qwen3:8b')).toBe(false);
    expect(OwnKeys.switchedOn()).toEqual(['byo:openai:gpt-5', 'byo:cabc12345:llama3.2:latest']);
  });

  it('switches on no more than ON_AT_ADD of a server that lists a great many', async () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({ id: 'm' + String(i).padStart(4, '0'), label: 'm' + String(i).padStart(4, '0') }));
    const llm = fakeLlm();
    llm.addEndpoint = vi.fn(async (e) => ({ id: 'cxyz98765', label: 'OpenRouter', base: e.base, models: many, total: 1234 }));
    window.NiceDesktop = { llm };
    const out = await OwnKeys.addEndpoint({ base: 'https://openrouter.ai/api/v1', key: 'k' });
    expect(OwnKeys.ON_AT_ADD).toBe(20);
    expect(out.on).toBe(20);
    const saved = JSON.parse(localStorage.getItem(Utils.KEYS.ownModels));
    expect(saved).toEqual(many.slice(0, 20).map(m => 'byo:cxyz98765:' + m.id));
  });

  it('switches nothing on when a key is saved for a maker', async () => {
    window.NiceDesktop = { llm: fakeLlm({ keys: {} }) };
    await OwnKeys.saveKey('openai', 'sk-test');
    expect(OwnKeys.models().length).toBeGreaterThan(0);
    expect(OwnKeys.switchedOn()).toEqual([]);
  });

  it('says which own-key models the desktop app can search with', () => {
    expect(OwnKeys.canSearch('byo:anthropic:claude-x')).toBe(true);
    expect(OwnKeys.canSearch('byo:google:gemini-x')).toBe(true);
    expect(OwnKeys.canSearch('byo:openai:gpt-6')).toBe(true);
    expect(OwnKeys.canSearch('byo:xai:grok-4.7')).toBe(true);
    expect(OwnKeys.canSearch('byo:deepseek:deepseek-flash')).toBe(true);
    expect(OwnKeys.canSearch('byo:groq:openai/gpt-oss-120b')).toBe(true);
    expect(OwnKeys.canSearch('byo:groq:llama-4')).toBe(false);
    expect(OwnKeys.canSearch('byo:moonshot:kimi-x')).toBe(false);
    expect(OwnKeys.canSearch('byo:nvidia:nemotron')).toBe(false);
    expect(OwnKeys.canSearch('gemini-2-5-flash')).toBe(false);
  });
});

/* A list that did not load (a server started after the app, no network at
   launch) is asked for again, but not on every call: views call load() from
   the event it fires. */
describe('a model list that failed to load', () => {
  // Only the clock is faked: the lists are read through real promises.
  const clock = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-16T12:00:00Z')); };
  const later = (ms) => vi.setSystemTime(Date.now() + ms);
  const twoKeys = () => fakeLlm({ keys: { openai: true, anthropic: true }, models: { openai: [{ id: 'gpt-5', label: 'GPT-5' }], anthropic: [{ id: 'claude-x', label: 'Claude X' }] } });

  it('is asked for again once ten seconds have passed, and only that list', async () => {
    clock();
    const llm = twoKeys();
    llm.models.mockImplementationOnce(async () => { throw { code: 'ENETWORK', message: 'Could not reach Anthropic: ENOTFOUND' }; });
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    expect(OwnKeys.groups().get('anthropic')).toMatchObject({ models: [], error: 'Could not reach Anthropic: ENOTFOUND' });
    expect(llm.models).toHaveBeenCalledTimes(2);

    // At once, and from the redraws the load's own event sets off: no new request.
    await OwnKeys.load();
    later(9000);
    await OwnKeys.load();
    expect(llm.models).toHaveBeenCalledTimes(2);

    later(1500);
    const heard = vi.fn();
    document.addEventListener(OwnKeys.EVENT, heard);
    await OwnKeys.load();
    document.removeEventListener(OwnKeys.EVENT, heard);
    expect(llm.models).toHaveBeenCalledTimes(3);
    expect(llm.models.mock.calls.at(-1)[0]).toBe('anthropic');
    expect(OwnKeys.groups().get('anthropic')).toMatchObject({ models: [{ id: 'claude-x', label: 'Claude X' }], error: null });
    expect(OwnKeys.models().map(m => m.id)).toEqual(['byo:anthropic:claude-x', 'byo:openai:gpt-5']);
    expect(heard).toHaveBeenCalled();

    // Every list is in: nothing is asked for again, however long it has been.
    later(60000);
    await OwnKeys.load();
    expect(llm.models).toHaveBeenCalledTimes(3);
  });

  it('keeps trying at that pace while it still fails, and one try serves every caller', async () => {
    clock();
    const llm = twoKeys();
    const down = async (p) => { if (p === 'anthropic') throw { code: 'EKEY', message: 'Anthropic refused the key.' }; return [{ id: 'gpt-5', label: 'GPT-5' }]; };
    llm.models.mockImplementation(down);
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    later(10000);
    const [a, b] = [OwnKeys.load(), OwnKeys.load()];
    expect(a).toBe(b);
    await a;
    expect(llm.models).toHaveBeenCalledTimes(3);
    expect(OwnKeys.groups().get('anthropic').error).toBe('Anthropic refused the key.');
    // The lists that loaded were kept.
    expect(OwnKeys.models().map(m => m.id)).toEqual(['byo:openai:gpt-5']);
    await OwnKeys.load();
    expect(llm.models).toHaveBeenCalledTimes(3);
    later(10000);
    await OwnKeys.load();
    expect(llm.models).toHaveBeenCalledTimes(4);
  });

  it('is read again, with every other list, when asked outright', async () => {
    const llm = twoKeys();
    llm.models.mockImplementationOnce(async () => { throw { code: 'ENETWORK', message: 'Could not reach Anthropic: ENOTFOUND' }; });
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    await OwnKeys.load(true);
    expect(llm.models).toHaveBeenCalledTimes(4);
    expect(OwnKeys.groups().get('anthropic').error).toBeNull();
  });
});

/* Each key's list has its own pace. A request asks again only for its own
   model's list (OwnKeys.ready), and that must not put off the next try of
   another key's list that failed at the same time. */
describe('two model lists that failed to load', () => {
  const clock = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-16T12:00:00Z')); };
  const later = (ms) => vi.setSystemTime(Date.now() + ms);
  // Both keys' lists fail until `up`; `hold` keeps Anthropic's answer back until released.
  function offline() {
    const state = { up: false, anthropicUp: true, hold: null };
    const llm = fakeLlm({ keys: { openai: true, anthropic: true } });
    llm.models.mockImplementation(async (p) => {
      if (!state.up || (p === 'anthropic' && !state.anthropicUp)) throw { code: 'ENETWORK', message: 'Could not reach ' + p };
      if (p === 'anthropic' && state.hold) await state.hold;
      return p === 'anthropic' ? [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }] : [{ id: 'gpt-6-luna', label: 'GPT-6 Luna' }];
    });
    return { llm, state };
  }
  beforeEach(() => {
    localStorage.removeItem(Utils.KEYS.payWith);
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    OwnKeys.setPayWith('gpt-5-mini', 'key');
  });
  afterEach(() => { localStorage.removeItem(Utils.KEYS.payWith); });

  it('asks for each again on the first request that needs it, one after the other', async () => {
    clock();
    const { llm, state } = offline();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(true);
    expect(OwnKeys.blocked('gpt-5-mini')).toBe(true);
    state.up = true;
    later(11000);
    llm.models.mockClear();

    await OwnKeys.ready('claude-4-7-opus');
    expect(llm.models.mock.calls.map(c => c.slice(0, 1))).toEqual([['anthropic']]);
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(false);
    // The other key's last try was as long ago: it is not put off by this one.
    await OwnKeys.ready('gpt-5-mini');
    expect(llm.models.mock.calls.map(c => c.slice(0, 1))).toEqual([['anthropic'], ['openai']]);
    expect(OwnKeys.blocked('gpt-5-mini')).toBe(false);
  });

  it('asks for the second when its request arrives while the first is still being read', async () => {
    clock();
    const { llm, state } = offline();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    state.up = true;
    let release;
    state.hold = new Promise(r => { release = r; });
    later(11000);
    llm.models.mockClear();

    const a = OwnKeys.ready('claude-4-7-opus');
    const b = OwnKeys.ready('gpt-5-mini');
    // A second request on the first key is served by the try in flight.
    expect(OwnKeys.ready('claude-4-7-opus')).toBe(a);
    release();
    await a; await b;
    expect(llm.models.mock.calls.map(c => c.slice(0, 1))).toEqual([['anthropic'], ['openai']]);
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(false);
    expect(OwnKeys.blocked('gpt-5-mini')).toBe(false);
  });

  it('paces each by its own last try', async () => {
    clock();
    const { llm, state } = offline();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    state.up = true;
    state.anthropicUp = false;
    later(11000);
    llm.models.mockClear();

    // Anthropic is tried and fails again: its ten seconds start over.
    await OwnKeys.ready('claude-4-7-opus');
    expect(llm.models.mock.calls.map(c => c.slice(0, 1))).toEqual([['anthropic']]);
    later(4000);
    await OwnKeys.ready('claude-4-7-opus');
    expect(llm.models.mock.calls.map(c => c.slice(0, 1))).toEqual([['anthropic']]);
    // OpenAI's have long passed, and a plain load asks for it alone.
    await OwnKeys.load();
    expect(llm.models.mock.calls.map(c => c.slice(0, 1))).toEqual([['anthropic'], ['openai']]);
    expect(OwnKeys.blocked('gpt-5-mini')).toBe(false);
    expect(OwnKeys.groups().get('anthropic').error).toBe('Could not reach anthropic');
    // Anthropic again only once its own ten seconds are up.
    later(5000);
    await OwnKeys.load();
    expect(llm.models).toHaveBeenCalledTimes(2);
    later(1000);
    state.anthropicUp = true;
    await OwnKeys.load();
    expect(llm.models.mock.calls.at(-1)[0]).toBe('anthropic');
    expect(llm.models).toHaveBeenCalledTimes(3);
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(false);
  });

  it('gives way to a full read asked for while a retry is in flight', async () => {
    clock();
    const { llm, state } = offline();
    window.NiceDesktop = { llm };
    await OwnKeys.load();
    state.up = true;
    let release;
    state.hold = new Promise(r => { release = r; });
    later(11000);
    llm.models.mockClear();

    const a = OwnKeys.ready('claude-4-7-opus');
    const b = OwnKeys.ready('gpt-5-mini');   // waits its turn behind the first
    const all = OwnKeys.load(true);          // Refresh on Models › Keys
    release();
    await Promise.all([a, b, all]);
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(false);
    expect(OwnKeys.blocked('gpt-5-mini')).toBe(false);
    // The full read served the waiting request: no third round.
    expect(llm.models.mock.calls.filter(c => c[0] === 'openai')).toHaveLength(1);
  });
});

/* The lists are read when the app opens if anything depends on them: a
   model paid with a key, or a model of the user's own switched on for the
   chat (without its list the chat's menu has no such model, and a new chat
   goes to the default one instead). */
describe('when the app opens', () => {
  const file = resolve(dirname(fileURLToPath(import.meta.url)), '../lib/own-keys.js');
  // The module as a page load runs it, apart from the one setup.js loaded.
  const boot = () => new Function(readFileSync(file, 'utf-8') + '\nreturn OwnKeys;')();
  const serverLlm = () => {
    const llm = fakeLlm({ keys: {} });
    llm.providers.mockImplementation(async () => [{ id: 'cabc12345', label: 'Ollama', hasKey: true, custom: true, base: 'http://localhost:11434/v1', keyed: false }]);
    llm.models.mockImplementation(async () => [{ id: 'llama3.2', label: 'llama3.2' }]);
    return llm;
  };
  beforeEach(() => { localStorage.removeItem(Utils.KEYS.payWith); });
  afterEach(() => { localStorage.removeItem(Utils.KEYS.payWith); localStorage.removeItem(Utils.KEYS.ownModels); });

  it('reads the lists when one of the user\'s own models is switched on, so the chat offers it', async () => {
    const llm = serverLlm();
    window.NiceDesktop = { llm };
    localStorage.setItem(Utils.KEYS.ownModels, JSON.stringify(['byo:cabc12345:llama3.2']));
    const saved = globalThis.OwnKeys;
    try {
      globalThis.OwnKeys = boot();
      await flush();
      expect(llm.providers).toHaveBeenCalledTimes(1);
      expect(OwnKeys.checked()).toBe(true);
      expect(LLMConfig.available()).toContain('byo:cabc12345:llama3.2');
    } finally { globalThis.OwnKeys = saved; }
  });

  it('still reads them for a model paid with a key, and reads nothing when nothing needs them', async () => {
    const llm = serverLlm();
    window.NiceDesktop = { llm };
    boot();
    await flush();
    expect(llm.providers).not.toHaveBeenCalled();
    localStorage.setItem(Utils.KEYS.payWith, JSON.stringify({ 'claude-4-7-opus': 'key' }));
    boot();
    await flush();
    expect(llm.providers).toHaveBeenCalledTimes(1);
  });
});
