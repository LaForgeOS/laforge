import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

/* Each provider's model list goes in as it answers. One saved server that
   does not answer (a box on a network this computer has left, a machine
   asleep) must not keep the other servers' and keys' models out of the
   app, or blank Models › Keys, until it gives up. */

loadModule('views/vault.js');

const HOME = { id: 'chome0001', label: 'Home box', hasKey: true, custom: true, base: 'http://192.168.1.50:8000/v1', keyed: false };
const HERE = { id: 'chere0001', label: 'Ollama', hasKey: true, custom: true, base: 'http://localhost:11434/v1', keyed: false };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); };

/* A desktop app with a server here that answers and one at home that
   answers only when `home.answer(list)` or `home.fail(message)` is called. */
function desktop({ anthropic = false } = {}) {
  const state = { here: [{ id: 'llama3.2', label: 'llama3.2' }], waiting: [], servers: [HERE, HOME], anthropic };
  const home = {
    answer: (list = [{ id: 'qwen3', label: 'qwen3' }]) => state.waiting.splice(0).forEach(w => w.resolve(list)),
    fail: (message = 'Home box did not answer in time.') => state.waiting.splice(0).forEach(w => w.reject({ code: 'ETIMEDOUT', message })),
  };
  const llm = {
    providers: vi.fn(async () => [{ id: 'anthropic', label: 'Anthropic', hasKey: state.anthropic }, { id: 'openai', label: 'OpenAI', hasKey: false }, ...state.servers]),
    models: vi.fn((p) => {
      if (p === HOME.id) return new Promise((resolve, reject) => state.waiting.push({ resolve, reject }));
      if (p === 'anthropic') return Promise.resolve([{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }]);
      return Promise.resolve(state.here.slice());
    }),
    setKey: vi.fn(async (p) => { if (p === 'anthropic') state.anthropic = true; return []; }),
    clearKey: vi.fn(async (p) => { state.servers = state.servers.filter(s => s.id !== p); return true; }),
    addEndpoint: vi.fn(async (e) => {
      const added = { id: 'cnew00001', label: e.label, hasKey: true, custom: true, base: e.base, keyed: !!e.key };
      state.servers = [...state.servers, added];
      return { id: added.id, label: e.label, base: e.base, models: state.here.slice() };
    }),
    chat: vi.fn(),
  };
  window.NiceDesktop = { llm };
  return { llm, state, home };
}

beforeEach(() => {
  OwnKeys._test.reset();
  localStorage.removeItem(Utils.KEYS.ownModels);
  localStorage.removeItem(Utils.KEYS.payWith);
  delete window.NiceDesktop;
});
afterEach(() => { delete window.NiceDesktop; document.body.innerHTML = ''; });

describe('a server that does not answer', () => {
  it('does not keep the other lists out: each goes in as it arrives', async () => {
    const { home } = desktop();
    OwnKeys.setOn('byo:chere0001:llama3.2', true);
    const heard = vi.fn();
    document.addEventListener(OwnKeys.EVENT, heard);
    const all = OwnKeys.load();
    await flush();
    document.removeEventListener(OwnKeys.EVENT, heard);

    expect(OwnKeys.providerList().map(p => p.id)).toEqual(['anthropic', 'openai', 'chere0001', 'chome0001']);
    expect(OwnKeys.models().map(m => m.id)).toEqual(['byo:chere0001:llama3.2']);
    expect(OwnKeys.switchedOn()).toEqual(['byo:chere0001:llama3.2']);
    expect(heard).toHaveBeenCalled();
    // The one still being read has no group yet, and says so.
    expect(OwnKeys.groups().has('chome0001')).toBe(false);
    expect(OwnKeys.reading('chome0001')).toBe(true);
    expect(OwnKeys.reading('chere0001')).toBe(false);
    // Not every list is in: a model set to a key is not called blocked yet.
    expect(OwnKeys.checked()).toBe(false);

    home.fail();
    await all;
    expect(OwnKeys.checked()).toBe(true);
    expect(OwnKeys.reading('chome0001')).toBe(false);
    expect(OwnKeys.groups().get('chome0001')).toMatchObject({ models: [], error: 'Home box did not answer in time.' });
    expect([...OwnKeys.groups().keys()]).toEqual(['chere0001', 'chome0001']);
  });

  it('keeps a list as it was until its new one arrives, when the lists are read again', async () => {
    const { state, home } = desktop();
    const first = OwnKeys.load();
    await flush();
    home.answer();
    await first;
    OwnKeys.setOn('byo:chome0001:qwen3', true);
    expect(OwnKeys.switchedOn()).toEqual(['byo:chome0001:qwen3']);

    state.here.push({ id: 'phi4', label: 'phi4' });
    const again = OwnKeys.load(true);
    await flush();
    // The one that answered shows its new list; the other keeps its old one
    // meanwhile, so the chat's menu does not lose the model in use.
    expect(OwnKeys.models().map(m => m.id)).toEqual(['byo:chere0001:llama3.2', 'byo:chere0001:phi4', 'byo:chome0001:qwen3']);
    expect(OwnKeys.switchedOn()).toEqual(['byo:chome0001:qwen3']);
    expect(OwnKeys.reading('chome0001')).toBe(true);
    expect(OwnKeys.checked()).toBe(true);

    home.answer([{ id: 'qwen3', label: 'qwen3' }, { id: 'gemma4', label: 'gemma4' }]);
    await again;
    expect(OwnKeys.groups().get('chome0001').models.map(m => m.id)).toEqual(['qwen3', 'gemma4']);
  });

  it('drops a removed server at once, whatever is still being read', async () => {
    const { llm, home } = desktop();
    const first = OwnKeys.load();
    await flush();
    home.answer();
    await first;
    // Removing the server here returns without waiting for the one at home.
    let done = false;
    const removing = OwnKeys.removeKey('chere0001').then(() => { done = true; });
    await flush();
    expect(llm.clearKey).toHaveBeenCalledWith('chere0001');
    expect(done).toBe(true);
    expect([...OwnKeys.groups().keys()]).toEqual(['chome0001']);
    expect(OwnKeys.providerList().some(p => p.id === 'chere0001')).toBe(false);
    home.answer();
    await removing;
  });

  it('does not hold up saving a key or adding a server', async () => {
    const { home } = desktop();
    OwnKeys.load();
    await flush();

    let saved = false, added = null;
    OwnKeys.saveKey('anthropic', 'sk-ant-test-0000').then(() => { saved = true; });
    await flush();
    expect(saved).toBe(true);
    expect(OwnKeys.groups().get('anthropic').models.map(m => m.id)).toEqual(['claude-opus-5-5']);

    OwnKeys.addEndpoint({ label: 'LM Studio', base: 'http://localhost:1234/v1' }).then((out) => { added = out; });
    await flush();
    expect(added).toMatchObject({ id: 'cnew00001' });
    expect(OwnKeys.groups().get('cnew00001').models.map(m => m.id)).toEqual(['llama3.2']);
    home.fail();
    await flush();
  });

  it('does not hold up a request on a model paid with another key', async () => {
    const { home } = desktop({ anthropic: true });
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    OwnKeys.load();
    await flush();
    let ready = false;
    OwnKeys.ready('claude-4-7-opus').then(() => { ready = true; });
    await flush();
    expect(ready).toBe(true);
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(false);
    expect(OwnKeys.resolve('claude-4-7-opus')).toBe('byo:anthropic:claude-opus-5-5');
    home.fail();
    await flush();
  });

  it('still waits for a model\'s own key while that list is being read', async () => {
    const { llm, home } = desktop({ anthropic: true });
    let release;
    const held = new Promise(r => { release = r; });
    const plain = llm.models.getMockImplementation();
    llm.models.mockImplementation((p) => (p === 'anthropic' ? held.then(() => [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }]) : plain(p)));
    OwnKeys.setPayWith('claude-4-7-opus', 'key');
    OwnKeys.load();
    await flush();
    let ready = false;
    OwnKeys.ready('claude-4-7-opus').then(() => { ready = true; });
    await flush();
    expect(ready).toBe(false);
    release();
    await flush();
    expect(ready).toBe(true);
    expect(OwnKeys.blocked('claude-4-7-opus')).toBe(false);
    home.fail();
    await flush();
  });

  /* A request waits for its own maker's list and no other, whoever started
     the read and whatever else it asks for. */
  describe('a request on a model paid with a key', () => {
    const OPUS = 'claude-4-7-opus';
    let clock;
    afterEach(() => { if (clock) clock.mockRestore(); clock = null; });

    // Both lists fail on the first read; ten seconds on, Anthropic is back.
    async function bothFailed() {
      const d = desktop({ anthropic: true });
      const plain = d.llm.models.getMockImplementation();
      d.anthropic = () => Promise.reject({ code: 'ENETWORK', message: 'Could not reach Anthropic.' });
      d.llm.models.mockImplementation((p) => (p === 'anthropic' ? d.anthropic() : plain(p)));
      let now = 1000000;
      clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
      OwnKeys.setPayWith(OPUS, 'key');
      const first = OwnKeys.load();
      await flush();
      d.home.fail();
      await first;
      expect(OwnKeys.blocked(OPUS)).toBe(true);
      now += 11000;
      d.anthropic = () => Promise.resolve([{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }]);
      return d;
    }

    it('is not held up by a retry of several lists once its own is back', async () => {
      const { home } = await bothFailed();
      // A view opens: both failed lists are asked for again.
      OwnKeys.load();
      await flush();
      expect(OwnKeys.reading('anthropic')).toBe(false);
      expect(OwnKeys.reading('chome0001')).toBe(true);
      let ready = false;
      OwnKeys.ready(OPUS).then(() => { ready = true; });
      await flush();
      expect(ready).toBe(true);
      expect(OwnKeys.resolve(OPUS)).toBe('byo:anthropic:claude-opus-5-5');
      home.fail();
      await flush();
    });

    it('waits for its own list in a retry of several, and not for the others', async () => {
      const d = await bothFailed();
      let release;
      const held = new Promise(r => { release = r; });
      d.anthropic = () => held.then(() => [{ id: 'claude-opus-5-5', label: 'Claude Opus 5.5' }]);
      OwnKeys.load();
      await flush();
      let ready = false;
      OwnKeys.ready(OPUS).then(() => { ready = true; });
      await flush();
      expect(ready).toBe(false);
      release();
      await flush();
      expect(ready).toBe(true);
      expect(OwnKeys.reading('chome0001')).toBe(true);
      expect(OwnKeys.resolve(OPUS)).toBe('byo:anthropic:claude-opus-5-5');
      d.home.fail();
      await flush();
    });

    it('is not held up when it is the one that starts the read', async () => {
      const { llm, home } = desktop({ anthropic: true });
      OwnKeys.setPayWith(OPUS, 'key');
      let ready = false;
      OwnKeys.ready(OPUS).then(() => { ready = true; });
      await flush();
      expect(llm.providers).toHaveBeenCalledTimes(1);
      expect(ready).toBe(true);
      expect(OwnKeys.resolve(OPUS)).toBe('byo:anthropic:claude-opus-5-5');
      expect(OwnKeys.reading('chome0001')).toBe(true);
      home.fail();
      await flush();
    });

    it('is not held up when the desktop app did not answer the last read', async () => {
      const d = await bothFailed();
      // Refresh while the desktop app is not answering: the next call reads everything again.
      d.llm.providers.mockImplementationOnce(() => Promise.reject(new Error('no answer')));
      await OwnKeys.load(true);
      let ready = false;
      OwnKeys.ready(OPUS).then(() => { ready = true; });
      await flush();
      expect(ready).toBe(true);
      expect(OwnKeys.resolve(OPUS)).toBe('byo:anthropic:claude-opus-5-5');
      expect(OwnKeys.reading('chome0001')).toBe(true);
      d.home.fail();
      await flush();
    });

    it('with no desktop app answer at all, comes back and says the key cannot take it', async () => {
      const { llm } = desktop({ anthropic: true });
      llm.providers.mockImplementation(() => Promise.reject(new Error('no answer')));
      OwnKeys.setPayWith(OPUS, 'key');
      await OwnKeys.ready(OPUS);
      expect(OwnKeys.checked()).toBe(true);
      expect(OwnKeys.blocked(OPUS)).toBe(true);
    });
  });

  it('leaves the lists alone when a newer read has taken over', async () => {
    const { state, home } = desktop();
    OwnKeys.load();
    await flush();
    const old = state.waiting.slice();
    const second = OwnKeys.load(true);
    await flush();
    // The first read's answer for the server at home comes late.
    old.forEach(w => w.resolve([{ id: 'stale', label: 'stale' }]));
    await flush();
    expect(OwnKeys.groups().has('chome0001')).toBe(false);
    home.answer();
    await second;
    expect(OwnKeys.groups().get('chome0001').models.map(m => m.id)).toEqual(['qwen3']);
  });
});

describe('Models › Keys while a server does not answer', () => {
  let el, savedRouter;
  beforeEach(() => {
    savedRouter = globalThis.Router;
    globalThis.Router = { ...savedRouter, hashQuery: () => (location.hash.includes('show=keys') ? { show: 'keys' } : {}) };
    el = document.createElement('div');
    document.body.appendChild(el);
    location.hash = '#/models?show=keys';
  });
  afterEach(() => { el.remove(); globalThis.Router = savedRouter; location.hash = ''; });
  const row = (p) => [...el.querySelectorAll('.vault-key-row')].find(r => r.dataset.provider === p);

  it('draws the servers, the keys and the form, and marks the one still being read', async () => {
    const { home } = desktop();
    VaultView.render(el);
    expect(el.textContent).toContain('Reading your keys…');
    await flush();
    expect(el.textContent).not.toContain('Reading your keys…');
    expect(el.querySelector('.vault-server-form')).not.toBeNull();
    expect(row('chere0001').textContent).toContain('1 model');
    expect(row('chome0001').querySelector('.vault-key-status').textContent).toBe('Checking…');
    expect(row('chome0001').querySelector('[data-key-remove]')).not.toBeNull();
    expect(row('openai').querySelector('.vault-key-form input')).not.toBeNull();

    home.fail();
    await flush();
    expect(row('chome0001').textContent).toContain('Home box did not answer in time.');
    expect(row('chome0001').querySelector('[data-key-refresh]').textContent).toBe('Try again');
  });

  it('gives Refresh back on a server as soon as its own list is in', async () => {
    const { state, home } = desktop();
    const first = OwnKeys.load();
    await flush();
    home.answer();
    await first;
    VaultView.render(el);
    const refresh = (p) => row(p).querySelector('[data-key-refresh]');
    state.here.push({ id: 'phi4', label: 'phi4' });
    refresh('chere0001').focus();
    refresh('chere0001').click();
    expect(refresh('chere0001').disabled).toBe(true);
    await flush();
    // Its own list is in; the server at home has not answered yet.
    expect(row('chere0001').textContent).toContain('2 models');
    expect(refresh('chere0001').disabled).toBe(false);
    expect(refresh('chere0001').textContent).toBe('Refresh');
    expect(document.activeElement).toBe(refresh('chere0001'));
    expect(row('chome0001').textContent).toContain('1 model');
    home.answer();
    await flush();
  });

  it('keeps Checking on the button pressed while its own server has not answered', async () => {
    const { home } = desktop();
    const first = OwnKeys.load();
    await flush();
    home.answer();
    await first;
    VaultView.render(el);
    const refresh = (p) => row(p).querySelector('[data-key-refresh]');
    refresh('chome0001').click();
    await flush();
    // The other server's list came in meanwhile; this row is left as pressed.
    expect(refresh('chome0001').disabled).toBe(true);
    expect(refresh('chome0001').textContent).toBe('Checking…');
    home.fail();
    await flush();
    expect(refresh('chome0001').textContent).toBe('Try again');
    expect(refresh('chome0001').disabled).toBe(false);
  });

  it('offers a card its key as soon as that key\'s list is in', async () => {
    const { home } = desktop({ anthropic: true });
    location.hash = '#/models';
    VaultView.render(el);
    await flush();
    const card = el.querySelector('.vault-model-card[data-model="claude-4-7-opus"]');
    expect(card.querySelector('[data-pay="key"]')).not.toBeNull();
    expect(OwnKeys.checked()).toBe(false);
    home.fail();
    await flush();
  });
});

/* A list that comes in late (the server that never answered giving up,
   fifteen seconds on) draws the whole Models page again. The keyboard
   stays on the control it was on, and is not dropped on the page. */
describe('the Models page when a list arrives late', () => {
  let el, slot, savedRouter;
  beforeEach(() => {
    savedRouter = globalThis.Router;
    slot = null;
    globalThis.Router = { ...savedRouter, hashQuery: () => (location.hash.includes('show=keys') ? { show: 'keys' } : {}), headActions: () => slot };
    el = document.createElement('div');
    document.body.appendChild(el);
    location.hash = '#/models';
  });
  afterEach(() => { el.remove(); if (slot) slot.remove(); globalThis.Router = savedRouter; location.hash = ''; });
  const OPUS = 'claude-4-7-opus';
  const card = (id = OPUS) => [...el.querySelectorAll('.vault-model-card')].find(c => c.dataset.model === id);
  const payKey = () => card().querySelector('[data-pay="key"]');

  it('leaves the keyboard on "My key" after a key is saved from a card', async () => {
    const { home } = desktop();
    VaultView.render(el);
    await flush();
    payKey().click();
    const form = [...el.querySelectorAll('.vault-key-form')].find(f => f.dataset.forModel === OPUS);
    form.querySelector('input').value = 'sk-ant-test-0000';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    // Saved as soon as Anthropic's own list is in; the server at home is still out.
    expect(OwnKeys.reading('chome0001')).toBe(true);
    expect(document.activeElement).toBe(payKey());
    expect(payKey().getAttribute('aria-pressed')).toBe('true');
    const before = payKey();

    home.fail();
    await flush();
    // The page was drawn again, and the keyboard is on the same choice.
    expect(payKey()).not.toBe(before);
    expect(document.activeElement).toBe(payKey());
  });

  it('leaves the keyboard on a model\'s switch, a docs link or a switch under "From your keys and servers"', async () => {
    const { home } = desktop({ anthropic: true });
    // Paid with the key, the model's switch can be used without signing in.
    OwnKeys.setPayWith(OPUS, 'key');
    VaultView.render(el);
    await flush();
    const picks = {
      'a model\'s switch': () => card().querySelector('input[data-model]'),
      'a docs link': () => card('gpt-5-mini').querySelector('a.vault-model-docs'),
      'an own model\'s switch': () => [...el.querySelectorAll('input[data-own-model]')].find(cb => cb.dataset.ownModel === 'byo:chere0001:llama3.2'),
    };
    for (const [what, pick] of Object.entries(picks)) {
      const before = pick();
      expect(before, what).toBeTruthy();
      before.focus();
      expect(document.activeElement, what).toBe(before);
      home.fail();
      await flush();
      expect(pick(), what).not.toBe(before);
      expect(document.activeElement, what).toBe(pick());
      // Read again, so the next one has a late list too.
      OwnKeys.load(true);
      await flush();
    }
    home.fail();
    await flush();
  });

  it('leaves the keyboard on a button in the page\'s header', async () => {
    slot = document.createElement('div');
    document.body.appendChild(slot);
    const { home } = desktop();
    VaultView.render(el);
    await flush();
    for (const pick of [() => slot.querySelector('[data-view="list"]'), () => slot.querySelector('[data-kind="open"]')]) {
      const before = pick();
      before.focus();
      expect(document.activeElement).toBe(before);
      home.fail();
      await flush();
      expect(pick()).not.toBe(before);
      expect(document.activeElement).toBe(pick());
      OwnKeys.load(true);
      await flush();
    }
    home.fail();
    await flush();
  });

  it('does not take the keyboard from somewhere else', async () => {
    const { home } = desktop();
    const other = document.createElement('button');
    document.body.appendChild(other);
    VaultView.render(el);
    await flush();
    other.focus();
    home.fail();
    await flush();
    expect(document.activeElement).toBe(other);
    // Nor put it anywhere when nothing had it.
    other.remove();
    OwnKeys.load(true);
    await flush();
    home.fail();
    await flush();
    expect(document.activeElement).toBe(document.body);
  });
});
