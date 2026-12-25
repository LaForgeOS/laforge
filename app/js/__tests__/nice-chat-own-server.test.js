/**
 * The NICE chat on a model on the user's own server, through the real
 * AgentExecutor and OwnKeys, with only the desktop app's bridge
 * (window.NiceDesktop.llm) stubbed. Pinned here, as they happen in the app:
 *   - a reply the desktop app stopped because the page was going (a
 *     reload) keeps what had streamed, marked Stopped, never an error,
 *   - a reply whose connection broke part-way keeps what had streamed and
 *     says it was cut off,
 *   - with Search the web on and a model that can't search, the reply
 *     still streams (so Stop can end it),
 *   - a provider's refusal is shown in its own words, however long,
 *   - the model picked last is the menu's from the first paint, before the
 *     server's list has loaded.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();
if (!window.matchMedia) window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.CSS) globalThis.CSS = {};
if (!CSS.escape) CSS.escape = (s) => String(s).replace(/["\\]/g, '\\$&');
loadModule('lib/cselect.js');
loadModule('lib/attachment-utils.js');
loadModule('lib/model-catalog.js');
loadModule('lib/chat-store.js');
loadModule('lib/conductor.js');
loadModule('lib/chat-share.js');
loadModule('lib/memory-store.js');
loadModule('lib/chat-image.js');
loadModule('lib/voice-engine.js');
loadModule('views/nice-chat.js');

const MODEL = 'byo:cx:m1';
const flush = () => new Promise(r => setTimeout(r, 0));
const settle = () => new Promise(r => setTimeout(r, 30));

let el, path, llm;
function mount(p, params) {
  path = p;
  Router.path = () => path;
  el = document.createElement('div');
  document.body.appendChild(el);
  NiceChatView.render(el, params || {});
  return el;
}
function type(text) {
  const input = el.querySelector('#nc-input');
  input.value = text;
  input.dispatchEvent(new Event('input'));
}
const send = () => el.querySelector('#nc-prompt').dispatchEvent(new Event('submit', { cancelable: true }));

// The desktop app's bridge: one server the user added, with two models.
// `stream` is what a streamed request does: (onText) => the reply, or throws.
function host(stream) {
  return {
    providers: vi.fn(async () => [{ id: 'cx', label: 'My server', hasKey: true, custom: true, base: 'http://127.0.0.1:1/v1' }]),
    models: vi.fn(async () => [{ id: 'm1' }, { id: 'm2' }]),
    chat: vi.fn(async () => ({ content: [{ type: 'text', text: 'whole' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 }, model: MODEL })),
    chatStream: vi.fn(async (id, body, onText) => stream(onText, body)),
    stop: vi.fn(async () => {}),
  };
}
const done = (text) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 3, output_tokens: 2 }, model: MODEL });

beforeEach(() => {
  localStorage.clear();
  ChatStore._reset();
  NiceChatView._resetForTest();
  OwnKeys._test.reset();
  State.set('user', null); // a server of one's own needs no sign-in
  localStorage.setItem(Utils.KEYS.ownModels, JSON.stringify([MODEL, 'byo:cx:m2']));
  mocks.Router.navigate.mockImplementation((hash) => {
    NiceChatView.destroy();
    el.innerHTML = '';
    const m = hash.match(/^#\/(chat|project)\/(.+)$/);
    path = m ? `/${m[1]}/${decodeURIComponent(m[2])}` : '/';
    NiceChatView.render(el, m ? { id: decodeURIComponent(m[2]) } : {});
  });
});
afterEach(() => {
  NiceChatView.destroy();
  el?.remove();
  delete window.NiceDesktop;
  OwnKeys._test.reset();
});

async function chatOn(stream, opts = {}) {
  llm = host(stream);
  window.NiceDesktop = { llm };
  await OwnKeys.load();
  const c = ChatStore.createChat({ model: MODEL });
  if (opts.browse) ChatStore.setChatBrowse(c.id, true);
  mount('/chat/' + c.id, { id: c.id });
  return c;
}
const reply = (c) => ChatStore.messages(c.id)[1];
const shown = (c) => el.querySelector(`.nc-msg-assistant[data-id="${reply(c).id}"]`);

describe('NiceChatView on a model on the user\'s own server', () => {
  it('streams a reply and saves it', async () => {
    const c = await chatOn(async (onText) => { onText('Hel'); onText('lo'); return done('Hello'); });
    type('Hi');
    send();
    await settle();
    expect(reply(c)).toMatchObject({ text: 'Hello' });
    expect(reply(c).status).toBeUndefined();
  });

  it('keeps what had streamed, marked Stopped, when the desktop app stops the reply as the page goes', async () => {
    // A reload: the desktop app ends the page's requests before the page
    // hears it is going, so Stop was never pressed here.
    const c = await chatOn(async (onText) => { onText('Hello '); onText('wor'); throw { code: 'ESTOPPED', message: 'Stopped.' }; });
    type('Hi');
    send();
    await settle();
    expect(reply(c)).toMatchObject({ status: 'stopped', text: 'Hello wor' });
    expect(reply(c).cut).toBeUndefined();
    expect(shown(c).querySelector('.nc-md').textContent).toContain('Hello wor');
    expect(shown(c).querySelector('.nc-stopped').textContent).toBe('Stopped');
    expect(shown(c).querySelector('[data-act="retry"]')).toBeTruthy();
    expect(shown(c).querySelector('.dot-r')).toBeNull();
  });

  it('shows a reply stopped that way before any text as stopped, not as a failure', async () => {
    const c = await chatOn(async () => { throw { code: 'ESTOPPED', message: 'Stopped.' }; });
    type('Hi');
    send();
    await settle();
    expect(reply(c)).toMatchObject({ status: 'stopped', text: '' });
    expect(shown(c).querySelector('.dot-r')).toBeNull();
  });

  it('keeps what had streamed when the connection breaks, says it was cut off, and tells the model so', async () => {
    const c = await chatOn(async (onText) => { onText('One. '); onText('Two. '); onText('Three'); throw { code: 'ECUTOFF', message: 'The reply was cut off.' }; });
    type('Count');
    send();
    await settle();
    expect(reply(c)).toMatchObject({ status: 'stopped', text: 'One. Two. Three', cut: true });
    expect(shown(c).querySelector('.nc-md').textContent).toContain('One. Two. Three');
    expect(shown(c).querySelector('.nc-stopped').textContent).toBe('The reply was cut off before it finished.');
    expect(shown(c).querySelector('[data-act="retry"]')).toBeTruthy();
    // Copied as Markdown, it says the same.
    expect(NiceChatView._chatMarkdown(ChatStore.chat(c.id))).toContain('One. Two. Three\n\n*The reply was cut off before it finished.*');
    // The next question goes with what was said, and that it was cut off: the user did not stop it.
    llm.chatStream.mockImplementationOnce(async (id, body, onText) => { onText('Four'); return done('Four'); });
    type('Go on');
    send();
    await settle();
    const sent = llm.chatStream.mock.calls.at(-1)[1].messages;
    const said = sent.find(m => m.role === 'assistant');
    expect(JSON.stringify(said.content)).toContain('One. Two. Three\\n\\n[This reply was cut off before it finished.]');
    expect(JSON.stringify(sent)).not.toContain('The user stopped');
    // Retry replaces it with a whole reply, and the note goes.
    llm.chatStream.mockImplementationOnce(async (id, body, onText) => { onText('One. Two. Three. Four.'); return done('One. Two. Three. Four.'); });
    shown(c).querySelector('[data-act="retry"]').click();
    await settle();
    expect(reply(c)).toMatchObject({ text: 'One. Two. Three. Four.' });
    expect(reply(c).status).toBeUndefined();
    expect(reply(c).cut).toBeUndefined();
  });

  it('still shows a reply that broke before any text as a failure, in the app\'s words', async () => {
    const c = await chatOn(async () => { throw { code: 'ECUTOFF', message: 'The reply was cut off.' }; });
    type('Count');
    send();
    await settle();
    expect(reply(c)).toMatchObject({ status: 'error', text: 'The reply was cut off.' });
  });

  it('streams with Search the web on when the model can\'t search, so Stop ends the request', async () => {
    let stopped = null;
    const c = await chatOn((onText) => new Promise((resolve, reject) => { onText('Part'); stopped = () => reject({ code: 'ESTOPPED', message: 'Stopped.' }); }), { browse: true });
    llm.stop.mockImplementation(async () => { stopped(); });
    expect(el.querySelector('#nc-browse').title).toContain('can\'t search');
    type('News?');
    send();
    await settle();
    expect(llm.chat).not.toHaveBeenCalled();
    expect(llm.chatStream).toHaveBeenCalledTimes(1);
    expect(llm.chatStream.mock.calls[0][1].web_search).toBeUndefined();
    expect(shown(c).querySelector('.nc-md.is-live').textContent).toContain('Part');
    // Stop reaches the desktop app, which ends the request at the server.
    el.querySelector('#nc-stop').click();
    await new Promise(r => setTimeout(r, 300));
    expect(llm.stop).toHaveBeenCalledWith(llm.chatStream.mock.calls[0][0]);
    expect(reply(c)).toMatchObject({ status: 'stopped', text: 'Part' });
  });

  it('says a model that can\'t search answered from what it knows', async () => {
    const c = await chatOn(async (onText) => { onText('From memory.'); return done('From memory.'); }, { browse: true });
    type('News?');
    send();
    await settle();
    expect(reply(c)).toMatchObject({ text: 'From memory.', searchNote: 'unsupported' });
    expect(el.querySelector('.nc-search-note').textContent).toContain('can\'t search the web');
  });

  it('shows a provider\'s refusal in its own words, however long', async () => {
    const quota = 'OpenAI is rate limiting this key: You exceeded your current quota, please check your plan and billing details. For more information on this error, read the docs: https://platform.openai.com/docs/guides/error-codes/api-errors.';
    expect(quota.length).toBeGreaterThan(200);
    const c = await chatOn(async () => { throw { code: 'ERATELIMIT', message: quota }; });
    type('Hi');
    send();
    await settle();
    expect(reply(c)).toMatchObject({ status: 'error', text: quota });
    expect(shown(c).textContent).toContain('exceeded your current quota');
    // A key the provider turns away, in words that name a JWT.
    llm.chatStream.mockImplementationOnce(async () => { throw { code: 'EAUTH', message: 'My server answered 401: Invalid JWT in Authorization header' }; });
    shown(c).querySelector('[data-act="retry"]').click();
    await settle();
    expect(reply(c)).toMatchObject({ status: 'error', text: 'My server answered 401: Invalid JWT in Authorization header' });
    // One far too long is cut, not dropped.
    llm.chatStream.mockImplementationOnce(async () => { throw { code: 'EBAD', message: 'My server answered 400: ' + 'x'.repeat(2000) }; });
    shown(c).querySelector('[data-act="retry"]').click();
    await settle();
    expect(reply(c).text.startsWith('My server answered 400: xxx')).toBe(true);
    expect(reply(c).text.length).toBeLessThanOrEqual(701);
    // A fault of the page's own is still not shown raw.
    llm.chatStream.mockImplementationOnce(async () => { throw new TypeError('x.map is not a function'); });
    shown(c).querySelector('[data-act="retry"]').click();
    await settle();
    expect(reply(c)).toMatchObject({ status: 'error', text: 'The reply did not come through. Try again.' });
  });

  it('ends the request at the server when the chat is deleted mid-reply', async () => {
    let stopped = null;
    const c = await chatOn((onText) => new Promise((resolve, reject) => { onText('Part'); stopped = () => reject({ code: 'ESTOPPED', message: 'Stopped.' }); }));
    llm.stop.mockImplementation(async () => { stopped(); });
    type('A long story');
    send();
    await settle();
    ChatStore.deleteChat(c.id);
    await new Promise(r => setTimeout(r, 300));
    expect(llm.stop).toHaveBeenCalledWith(llm.chatStream.mock.calls[0][0]);
  });
});

describe('What the desktop app says of a request it stopped', () => {
  // The chat tells that stop from a failure by these words (nice-chat.js
  // HOST_STOPPED): the code does not reach it. If the desktop app's wording
  // changes, the chat's must change with it.
  it('is "Stopped." everywhere llm-host.js stops one', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../desktop/llm-host.js'), 'utf-8');
    const said = [...src.matchAll(/fail\('ESTOPPED',\s*'([^']*)'\)/g)].map(m => m[1]);
    expect(said.length).toBeGreaterThan(0);
    expect([...new Set(said)]).toEqual(['Stopped.']);
  });
});

describe('NiceChatView after a launch, with a model on the user\'s own server picked last', () => {
  // The app has just started: OwnKeys reads the server's list (own-keys.js
  // starts that itself), and the chat draws before it has answered.
  function launch(models) {
    let answer;
    const waiting = new Promise(r => { answer = r; });
    llm = host(async (onText) => { onText('Hi'); return done('Hi'); });
    llm.models = vi.fn(async () => { await waiting; return models; });
    window.NiceDesktop = { llm };
    localStorage.setItem(Utils.KEYS.chatModel, MODEL);
    const loading = OwnKeys.load();
    mount('/');
    return async () => { answer(); await loading; await flush(); };
  }
  const menu = () => el.querySelector('#nc-model');
  const options = () => [...menu().querySelectorAll('[role="option"]')].map(o => o.dataset.value);

  it('keeps that model in the menu from the first paint, and lists the server\'s models once they load', async () => {
    const loaded = launch([{ id: 'm1' }, { id: 'm2' }]);
    expect(OwnKeys.checked()).toBe(false);
    expect(menu().dataset.value).toBe(MODEL);
    expect(options()).toContain(MODEL);
    await loaded();
    expect(menu().dataset.value).toBe(MODEL);
    expect(options()).toEqual(expect.arrayContaining([MODEL, 'byo:cx:m2']));
  });

  it('sends a message typed in that first moment to it, with no sign-in asked', async () => {
    globalThis.AuthModal = { open: vi.fn() };
    const loaded = launch([{ id: 'm1' }, { id: 'm2' }]);
    type('Hello');
    send();
    await loaded();
    await settle();
    expect(AuthModal.open).not.toHaveBeenCalled();
    const [chat] = ChatStore.chats();
    expect(chat.model).toBe(MODEL);
    expect(llm.chatStream).toHaveBeenCalledTimes(1);
    expect(llm.chatStream.mock.calls[0][1].model).toBe(MODEL);
    expect(ChatStore.messages(chat.id)[1]).toMatchObject({ text: 'Hi' });
    delete globalThis.AuthModal;
  });

  it('goes to the default once the server has answered without that model', async () => {
    const loaded = launch([{ id: 'm2' }]);
    expect(menu().dataset.value).toBe(MODEL);
    await loaded();
    expect(menu().dataset.value).not.toBe(MODEL);
    expect(options()).not.toContain(MODEL);
  });

  // Two servers, each list read at its own pace (OwnKeys): `slow` is the
  // one that has not answered yet, and `lists` is what the other one has.
  function launchTwo(slow, lists) {
    let answer;
    const waiting = new Promise(r => { answer = r; });
    llm = host(async (onText) => { onText('Hi'); return done('Hi'); });
    llm.providers = vi.fn(async () => [
      { id: 'cx', label: 'My server', hasKey: true, custom: true, base: 'http://127.0.0.1:1/v1' },
      { id: 'far', label: 'Far box', hasKey: true, custom: true, base: 'http://10.9.9.9:1/v1' },
    ]);
    llm.models = vi.fn(async (p) => {
      if (p !== slow) return lists;
      await waiting;
      throw { code: 'ENET', message: 'Could not reach it.' };
    });
    window.NiceDesktop = { llm };
    localStorage.setItem(Utils.KEYS.chatModel, MODEL);
    const loading = OwnKeys.load();
    mount('/');
    return async () => { answer(); await loading; await flush(); };
  }

  it('goes to the default once its own server has answered without it, though another server has not answered yet', async () => {
    globalThis.AuthModal = { open: vi.fn() };
    const loaded = launchTwo('far', [{ id: 'm2' }]);
    await settle();
    // Its own list is in and good; only the other server's is still out.
    expect(OwnKeys.checked()).toBe(false);
    expect(OwnKeys.reading('cx')).toBe(false);
    expect(OwnKeys.reading('far')).toBe(true);
    expect(menu().dataset.value).not.toBe(MODEL);
    expect(options()).not.toContain(MODEL);
    // A message sent while the other server is still silent does not go to it.
    type('Hello');
    send();
    await settle();
    expect(llm.chatStream.mock.calls.map(c => c[1].model)).not.toContain(MODEL);
    expect(ChatStore.chats().map(c => c.model)).not.toContain(MODEL);
    await loaded();
    expect(menu().dataset.value).not.toBe(MODEL);
    delete globalThis.AuthModal;
  });

  it('keeps it while its own server has not answered, though another server has', async () => {
    const loaded = launchTwo('cx', [{ id: 'other' }]);
    await settle();
    expect(OwnKeys.reading('cx')).toBe(true);
    expect(OwnKeys.reading('far')).toBe(false);
    expect(menu().dataset.value).toBe(MODEL);
    // Its list did not load in the end: still kept, as with one server.
    await loaded();
    expect(OwnKeys.checked()).toBe(true);
    expect(menu().dataset.value).toBe(MODEL);
  });

  it('keeps it when the server\'s list did not load (the server was not up yet), and sends to it', async () => {
    llm = host(async (onText) => { onText('Up now'); return done('Up now'); });
    llm.models = vi.fn(async () => { throw { code: 'ENET', message: 'Could not reach My server.' }; });
    window.NiceDesktop = { llm };
    localStorage.setItem(Utils.KEYS.chatModel, MODEL);
    await OwnKeys.load();
    expect(OwnKeys.checked()).toBe(true);
    mount('/');
    expect(menu().dataset.value).toBe(MODEL);
    type('Hello');
    send();
    await settle();
    expect(llm.chatStream.mock.calls[0][1].model).toBe(MODEL);
    // A key that was removed has no list at all: its model is not kept.
    NiceChatView.destroy();
    el.remove();
    llm.providers = vi.fn(async () => []);
    await OwnKeys.load(true);
    mount('/');
    expect(menu().dataset.value).not.toBe(MODEL);
  });

  it('has the model and the server\'s others in the menu after a launch, with nothing but the app\'s own start reading the list', async () => {
    // own-keys.js as the app loads it: the desktop app is there, a model of
    // the user's is switched on, so it reads the lists itself.
    const Was = globalThis.OwnKeys;
    llm = host(async (onText) => { onText('Hi'); return done('Hi'); });
    window.NiceDesktop = { llm };
    localStorage.setItem(Utils.KEYS.chatModel, MODEL);
    loadModule('lib/own-keys.js');
    try {
      mount('/');
      expect(menu().dataset.value).toBe(MODEL);
      await settle();
      expect(llm.models).toHaveBeenCalledWith('cx', { withTotal: true });
      expect(menu().dataset.value).toBe(MODEL);
      expect(options()).toEqual(expect.arrayContaining([MODEL, 'byo:cx:m2']));
      // An old chat on the server's other model lists both too.
      const c = ChatStore.createChat({ model: 'byo:cx:m2' });
      mocks.Router.navigate('#/chat/' + c.id);
      expect(menu().dataset.value).toBe('byo:cx:m2');
      expect(options()).toEqual(expect.arrayContaining([MODEL, 'byo:cx:m2']));
    } finally { globalThis.OwnKeys = Was; }
  });

  it('does not keep a saved model that was switched off, or one outside the desktop app', async () => {
    localStorage.setItem(Utils.KEYS.ownModels, JSON.stringify(['byo:cx:m2']));
    const loaded = launch([{ id: 'm1' }, { id: 'm2' }]);
    expect(menu().dataset.value).not.toBe(MODEL);
    await loaded();
    NiceChatView.destroy();
    el.remove();
    // The website: no desktop app to run it.
    delete window.NiceDesktop;
    OwnKeys._test.reset();
    localStorage.setItem(Utils.KEYS.ownModels, JSON.stringify([MODEL]));
    mount('/');
    expect(menu().dataset.value).not.toBe(MODEL);
  });
});
