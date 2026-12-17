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
    expect(hint().textContent.trim()).toBe('To use a server\'s models in the chat, switch them on at the bottom of the Models page, under "From your keys and servers". Code lists them all.');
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

  it('is there once a server has been added, and adding switches nothing on by itself', async () => {
    desktop([]);
    await OwnKeys.load();
    VaultView.render(el);
    el.querySelector('.vault-server-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(row('cabc12345').textContent).toContain('2 models');
    expect(hint()).toBeTruthy();
    // Which models the chat offers stays the user's choice.
    expect(OwnKeys.switchedOn()).toEqual([]);
  });

  it('says the switches are for the chat, since Code lists every model', async () => {
    desktop([OLLAMA]);
    await OwnKeys.load();
    location.hash = '#/models';
    VaultView.render(el);
    const section = el.querySelector('.vault-own-list').closest('.vault-section');
    expect(section.textContent).toContain('switch on the ones you want in the chat. Code lists them all.');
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
});
