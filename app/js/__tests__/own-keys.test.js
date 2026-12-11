import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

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
afterEach(() => { delete window.NiceDesktop; document.body.innerHTML = ''; });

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
