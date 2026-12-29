import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

/* Models › Keys, the user's own servers: where the keyboard goes when one
   is removed, and where the page says a server's models are switched on
   for the chat. */

loadModule('views/vault.js');

const OLLAMA = { id: 'cabc12345', label: 'Ollama', hasKey: true, custom: true, base: 'http://localhost:11434/v1', keyed: false };
const BOX = { id: 'cdef67890', label: 'GPU box', hasKey: true, custom: true, base: 'http://192.168.1.50:8000/v1', keyed: false };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };

function desktop(servers, { anthropic = false } = {}) {
  const state = { servers: [...servers], anthropic };
  const llm = {
    providers: vi.fn(async () => [{ id: 'anthropic', label: 'Anthropic', hasKey: state.anthropic }, ...state.servers]),
    models: vi.fn(async (p) => (p === 'anthropic' ? [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }] : [{ id: 'llama3.2', label: 'llama3.2' }, { id: 'qwen3', label: 'qwen3' }])),
    clearKey: vi.fn(async (p) => { if (p === 'anthropic') state.anthropic = false; state.servers = state.servers.filter(s => s.id !== p); return true; }),
    addEndpoint: vi.fn(async (e) => {
      state.servers = [...state.servers, { ...OLLAMA, label: e.label, base: e.base }];
      return { id: OLLAMA.id, label: e.label, base: e.base, models: [{ id: 'llama3.2', label: 'llama3.2' }, { id: 'qwen3', label: 'qwen3' }] };
    }),
    setKey: vi.fn(), chat: vi.fn(),
  };
  window.NiceDesktop = { llm };
  return llm;
}

let el, savedRouter;
beforeEach(() => {
  OwnKeys._test.reset();
  localStorage.removeItem(Utils.KEYS.ownModels);
  localStorage.removeItem(Utils.KEYS.payWith);
  savedRouter = globalThis.Router;
  globalThis.Router = { ...savedRouter, hashQuery: () => (location.hash.includes('show=keys') ? { show: 'keys' } : {}) };
  globalThis.Confirm = { ask: vi.fn(async () => true) };
  el = document.createElement('div');
  document.body.appendChild(el);
  location.hash = '#/models?show=keys';
});
afterEach(() => { el.remove(); globalThis.Router = savedRouter; delete globalThis.Confirm; delete window.NiceDesktop; location.hash = ''; });

const row = (p) => [...el.querySelectorAll('.vault-key-row')].find(r => r.dataset.provider === p);
const remove = (p) => row(p).querySelector('[data-key-remove]');

describe('a possible macOS Keychain prompt', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const notices = () => [...el.querySelectorAll('[role="status"]')].filter(n => /Keychain/.test(n.textContent));
  const tick = (ms) => vi.advanceTimersByTimeAsync(ms);

  it('shows one delayed status while saved keys are being read and clears it before an unkeyed server responds', async () => {
    const llm = desktop([{ ...OLLAMA, keyed: true }, BOX], { anthropic: true });
    window.NiceDesktop.platform = 'darwin';
    const keys = Promise.withResolvers(), server = Promise.withResolvers();
    llm.models.mockImplementation(id => id === BOX.id ? server.promise : keys.promise);
    VaultView.render(el);
    await tick(3999);
    expect(llm.models).toHaveBeenCalledTimes(3);
    expect(el.textContent).not.toMatch(/Keychain/);
    await tick(1);
    expect(notices()).toHaveLength(1);
    keys.resolve([]);
    await tick(0);
    expect(el.textContent).not.toMatch(/Keychain/);
    expect(OwnKeys.reading(BOX.id)).toBe(true);
    server.resolve([]);
    await tick(0);
  });

  it.each([
    ['darwin', false], ['win32', true],
  ])('skips the hint on %s with a server whose keyed flag is %s', async (platform, keyed) => {
    const llm = desktop([{ ...OLLAMA, keyed }]);
    window.NiceDesktop.platform = platform;
    const list = Promise.withResolvers();
    llm.models.mockReturnValue(list.promise);
    VaultView.render(el);
    await tick(5000);
    expect(OwnKeys.reading(OLLAMA.id)).toBe(true);
    expect(el.textContent).not.toMatch(/Keychain/);
    list.resolve([]);
    await tick(0);
  });

  it.each([
    ['provider key', '.vault-key-form', 'setKey', 'test-key'],
    ['keyed server', '.vault-server-form', 'addEndpoint', 'test-key'],
    ['unkeyed server', '.vault-server-form', 'addEndpoint', '  '],
  ])('only suggests Keychain when saving a key and clears it on error for a %s', async (_, selector, method, key) => {
    const llm = desktop([]);
    window.NiceDesktop.platform = 'darwin';
    const save = Promise.withResolvers();
    llm[method].mockReturnValue(save.promise);
    await OwnKeys.load();
    VaultView.render(el);
    const form = el.querySelector(selector);
    form.querySelector('[name="key"]').value = key;
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(llm[method]).toHaveBeenCalledOnce();
    await tick(3999);
    expect(el.textContent).not.toMatch(/Keychain/);
    await tick(1);
    if (key.trim()) expect(notices()).toHaveLength(1);
    else expect(el.textContent).not.toMatch(/Keychain/);
    save.reject(new Error('Could not connect'));
    await tick(0);
    expect(form.querySelector('[role="alert"]').textContent).toBe('Could not connect');
    expect(el.textContent).not.toMatch(/Keychain/);
  });

  it('does not put a late prompt on another page in the same router element', async () => {
    const llm = desktop([], { anthropic: true });
    window.NiceDesktop.platform = 'darwin';
    const list = Promise.withResolvers();
    llm.models.mockReturnValue(list.promise);
    VaultView.render(el);
    await tick(100);
    expect(OwnKeys.reading('anthropic')).toBe(true);
    el.textContent = 'Chat';
    await tick(4000);
    expect(el.textContent).toBe('Chat');
    list.resolve([]);
    await tick(0);
    expect(el.textContent).toBe('Chat');
  });
});

describe('removing a server with the keyboard', () => {
  it('moves to the next server\'s Remove when one is left', async () => {
    desktop([OLLAMA, BOX]);
    await OwnKeys.load();
    VaultView.render(el);
    remove('cabc12345').focus();
    remove('cabc12345').click();
    await flush();
    expect(row('cabc12345')).toBeUndefined();
    expect(document.activeElement).toBe(remove('cdef67890'));
  });

  it('moves to the Add server form when none is left', async () => {
    desktop([OLLAMA]);
    await OwnKeys.load();
    VaultView.render(el);
    remove('cabc12345').focus();
    remove('cabc12345').click();
    await flush();
    expect(el.querySelector('.vault-server-name')).toBeNull();
    expect(document.activeElement).toBe(el.querySelector('.vault-server-form [name="kind"]'));
  });

  it('still moves to the key field when a maker\'s key is removed', async () => {
    desktop([OLLAMA], { anthropic: true });
    await OwnKeys.load();
    VaultView.render(el);
    remove('anthropic').focus();
    remove('anthropic').click();
    await flush();
    expect(document.activeElement).toBe(row('anthropic').querySelector('.vault-key-form input'));
  });

  it('leaves the keyboard alone when the removal is not confirmed', async () => {
    desktop([OLLAMA]);
    Confirm.ask.mockResolvedValue(false);
    await OwnKeys.load();
    VaultView.render(el);
    remove('cabc12345').focus();
    remove('cabc12345').click();
    await flush();
    expect(document.activeElement).toBe(remove('cabc12345'));
  });
});

describe('where a server\'s models are switched on for the chat', () => {
  const hint = () => [...el.querySelectorAll('p')].find(p => /From your keys and servers/.test(p.textContent));

  it('is said under the servers on Models › Keys, with a link to the switches', async () => {
    desktop([OLLAMA]);
    await OwnKeys.load();
    VaultView.render(el);
    expect(hint()).toBeTruthy();
    expect(hint().textContent.trim()).toBe('A server\'s models are switched on in the chat when you add it. To switch any off or on, go to the bottom of the Models page, under "From your keys and servers". Code lists them all.');
    expect(hint().querySelector('a').getAttribute('href')).toBe('#/models');
    expect(hint().closest('.vault-section').querySelector('.vault-server-form')).not.toBeNull();
  });

  it('is not said before there is a server', async () => {
    desktop([]);
    await OwnKeys.load();
    VaultView.render(el);
    expect(el.querySelector('.vault-server-form')).not.toBeNull();
    expect(hint()).toBeUndefined();
  });

  it('is there once a server has been added, and the server\'s models are on in the chat', async () => {
    desktop([]);
    await OwnKeys.load();
    VaultView.render(el);
    el.querySelector('.vault-server-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(row('cabc12345').textContent).toContain('2 models');
    expect(hint()).toBeTruthy();
    expect(OwnKeys.switchedOn()).toEqual(['byo:cabc12345:llama3.2', 'byo:cabc12345:qwen3']);
    // Every one is on, so there is nothing more to say.
    expect(el.querySelector('.vault-server-added').textContent).toBe('');
  });

  it('says so when a server lists more models than are switched on at once', async () => {
    const llm = desktop([]);
    const many = Array.from({ length: 300 }, (_, i) => ({ id: 'm' + String(i).padStart(3, '0'), label: 'm' + String(i).padStart(3, '0') }));
    const add = llm.addEndpoint.getMockImplementation();
    llm.addEndpoint.mockImplementation(async (e) => ({ ...(await add(e)), label: 'OpenRouter', models: many, total: 300 }));
    llm.models.mockImplementation(async () => many);
    await OwnKeys.load();
    VaultView.render(el);
    el.querySelector('.vault-server-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(OwnKeys.switchedOn()).toHaveLength(OwnKeys.ON_AT_ADD);
    expect(el.querySelector('.vault-server-added').textContent).toBe(`OpenRouter lists 300 models. The first ${OwnKeys.ON_AT_ADD}, A to Z, are switched on in the chat; switch on others at the bottom of the Models page.`);
  });

  it('says the switches are for the chat, since Code lists every model', async () => {
    desktop([OLLAMA]);
    await OwnKeys.load();
    location.hash = '#/models';
    VaultView.render(el);
    const section = el.querySelector('.vault-own-list').closest('.vault-section');
    expect(section.textContent).toContain('switch on the ones you want in the chat. A server\'s models start switched on when you add it. Code lists them all.');
    expect(section.textContent).not.toContain('the chat and Code');
  });
});

// A server that lists more models than the app keeps (1,000) says so on
// its row, so the user knows why one they expect is missing.
describe('a server that lists more models than are kept', () => {
  it('says how many of them are shown', async () => {
    const llm = desktop([OLLAMA]);
    const kept = Array.from({ length: 1000 }, (_, i) => ({ id: 'm' + i, label: 'm' + i }));
    llm.models.mockImplementation(async (p, opts) => (opts && opts.withTotal ? { models: kept, total: 1234 } : kept));
    await OwnKeys.load();
    expect(llm.models).toHaveBeenCalledWith('cabc12345', { withTotal: true });
    expect(OwnKeys.groups().get('cabc12345').models).toHaveLength(1000);
    VaultView.render(el);
    expect(row('cabc12345').textContent).toContain('1,000 of 1,234 models');
  });

  it('counts as before when the whole list is kept, or the desktop app gives only the list', async () => {
    const llm = desktop([OLLAMA]);
    llm.models.mockImplementation(async (p, opts) => {
      const list = [{ id: 'llama3.2', label: 'llama3.2' }, { id: 'qwen3', label: 'qwen3' }];
      return opts && opts.withTotal ? { models: list, total: 2 } : list;
    });
    await OwnKeys.load();
    VaultView.render(el);
    expect(row('cabc12345').textContent).toContain('2 models');
    expect(row('cabc12345').textContent).not.toContain(' of ');
  });

  it('says a list an older desktop app cut is the first 1,000, with no total to give', async () => {
    const llm = desktop([OLLAMA]);
    const kept = Array.from({ length: OwnKeys.SERVER_MAX_MODELS }, (_, i) => ({ id: 'm' + i, label: 'm' + i }));
    llm.models.mockImplementation(async () => kept);
    await OwnKeys.load();
    expect(OwnKeys.groups().get('cabc12345').capped).toBe(true);
    VaultView.render(el);
    expect(row('cabc12345').textContent).toContain('1,000 models (the first 1,000 the server lists)');
    expect(row('cabc12345').textContent).not.toContain('1000 models');
  });

  it('counts a long list that was not cut with a thousands comma', async () => {
    const llm = desktop([OLLAMA]);
    const all = Array.from({ length: 1000 }, (_, i) => ({ id: 'm' + i, label: 'm' + i }));
    llm.models.mockImplementation(async () => ({ models: all, total: 1000 }));
    await OwnKeys.load();
    expect(OwnKeys.groups().get('cabc12345').capped).toBeUndefined();
    VaultView.render(el);
    expect(row('cabc12345').textContent).toContain('1,000 models');
    expect(row('cabc12345').textContent).not.toContain('the first');
  });

  it('says "at least" when an older desktop app adds a server whose list it cut', async () => {
    const llm = desktop([]);
    const kept = Array.from({ length: 1000 }, (_, i) => ({ id: 'm' + String(i).padStart(4, '0'), label: 'm' + String(i).padStart(4, '0') }));
    const add = llm.addEndpoint.getMockImplementation();
    llm.addEndpoint.mockImplementation(async (e) => ({ ...(await add(e)), label: 'OpenRouter', models: kept }));
    llm.models.mockImplementation(async () => kept);
    await OwnKeys.load();
    VaultView.render(el);
    el.querySelector('.vault-server-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(el.querySelector('.vault-server-added').textContent).toBe(`OpenRouter lists at least 1,000 models. The first ${OwnKeys.ON_AT_ADD}, A to Z, are switched on in the chat; switch on others at the bottom of the Models page.`);
    expect(row('cabc12345').textContent).toContain('1,000 models (the first 1,000 the server lists)');
  });
});
