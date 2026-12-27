// Run the chat view through the real executor, connector bridge, registry and
// key routing. Only the desktop bridge, approvals and network are synthetic.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const { Router, SB } = installViewMocks();
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CSS ??= {};
CSS.escape ??= s => String(s).replace(/["\\]/g, '\\$&');
for (const module of ['cselect', 'attachment-utils', 'model-catalog', 'chat-store', 'conductor',
  'chat-share', 'memory-store', 'chat-image', 'voice-engine', 'chat-browser']) loadModule('lib/' + module + '.js');
loadModule('views/nice-chat.js');

const MODEL = 'byo:cx:test';
const PAGE = 'https://example.test/';
const TOOLS = ['browser_click', 'browser_open', 'browser_read'];
const connection = (id, names, enabled = names) => ({
  id, name: id, status: 'connected', available_tools: names, enabled_tools: enabled,
  tool_definitions: Object.fromEntries(names.map(name => [name, {
    description: name, inputSchema: { type: 'object', properties: {} },
  }])),
});
const service = connection('Issues', ['list_issues', 'create_issue'], ['list_issues']);
const answer = (...content) => ({ content, model: MODEL, stop_reason: content[0].type === 'text' ? 'end_turn' : 'tool_use' });
let el, llm, browser, current, visible;
const pick = selector => document.querySelector(selector);
const tools = (index = 0) => (llm.chat.mock.calls[index][0].tools || []).map(t => t.name).sort();
const request = (name, input = {}) => llm.chat.mockResolvedValueOnce(answer({ type: 'tool_use', id: 'call-' + name, name, input }));
const share = () => pick('#nc-access-browser').click();
const visit = (model = MODEL) => {
  const chat = ChatStore.createChat({ model });
  Router.navigate('#/chat/' + chat.id);
  return chat;
};
function send() {
  const input = pick('#nc-input');
  input.value = 'Check my test fixture';
  input.dispatchEvent(new Event('input'));
  pick('#nc-prompt').dispatchEvent(new Event('submit', { cancelable: true }));
}
const waitFor = check => vi.waitFor(check, { interval: 5 });
const done = chat => waitFor(() => {
  const reply = ChatStore.messages(chat.id).at(-1);
  expect(reply?.role).toBe('assistant');
  expect(reply.status).not.toBe('pending');
});

beforeEach(async () => {
  ChatStore._reset();
  NiceChatView._resetForTest();
  OwnKeys._test.reset();
  State.set('user', { id: 'test' });
  State.set('mcp_connections', [service, connection('Other', ['get_item']),
    connection('Disabled', ['read_item'], []), { ...connection('Offline', ['lookup']), status: 'error' }]);
  SB.functions = { invoke: vi.fn(async () => ({ data: { result: 'fixture' }, error: null })) };
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network disabled')));
  vi.stubGlobal('Confirm', { ask: vi.fn(async () => false) });
  llm = {
    providers: async () => [{ id: 'cx', label: 'Test server', hasKey: true, custom: true }],
    models: async () => [{ id: 'test' }],
    chat: vi.fn(async () => answer({ type: 'text', text: 'Finished' })),
  };
  current = PAGE;
  visible = true;
  browser = {
    state: vi.fn(async () => ({ url: current, title: 'Fixture', pending: '', loading: false })),
    read: vi.fn(async () => ({ url: current, text: 'Test page', elements: [
      { ref: '1', role: 'button', name: 'Go' },
      { ref: '2', role: 'link', name: 'Next', href: PAGE + 'private-target' },
      { ref: '3', role: 'textbox', name: 'Name', value: 'private-value' },
    ] })),
    open: vi.fn(async url => ({ url, title: 'private-title' })),
    click: vi.fn(async () => ({ url: current })),
  };
  vi.stubGlobal('NiceDesktop', { browser, llm, isDesktop: true });
  vi.stubGlobal('BrowserPanel', { available: () => true, mount: () => ({ unmount() {}, isVisible: () => visible }) });
  localStorage.setItem(Utils.KEYS.ownModels, JSON.stringify([MODEL]));
  localStorage.setItem(Utils.KEYS.chatModel, MODEL);
  await OwnKeys.load();
  el = document.createElement('main');
  document.body.appendChild(el);
  Router.navigate.mockImplementation(hash => {
    NiceChatView.destroy();
    State.destroyScoped();
    el.replaceChildren();
    Router.path = () => hash.slice(1);
    NiceChatView.render(el, { id: hash.split('/')[2] });
  });
});
afterEach(() => {
  NiceChatView.destroy();
  State.destroyScoped();
  McpBridge.unloadTools();
  OwnKeys._test.reset();
  el.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('NICE Chat tool access', () => {
  it('offers no tools by default, even when an account has active connections', async () => {
    const c = visit();
    // Looking at a page in the side panel is separate from sharing it.
    pick('[data-act="side"]').click();
    expect(pick('[data-act="side-close"]')).toBeTruthy();
    expect(pick('#nc-access-browser').getAttribute('aria-pressed')).toBe('false');
    send();
    await done(c);
    expect(tools()).toEqual([]);
    expect(llm.chat.mock.calls[0][0].model).toBe(MODEL);
    expect(SB.functions.invoke).not.toHaveBeenCalled();
  });

  it('offers and runs just the selected and enabled connector tool', async () => {
    const c = visit();
    pick('#nc-access-connectors').click();
    expect([...document.querySelectorAll('.nc-conn-menu [data-conn]')].map(b => b.dataset.conn)).toEqual(['Issues', 'Other']);
    pick('[data-conn="Issues"]').click();
    pick('.nc-conn-menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    request('list_issues');
    send();
    await done(c);
    expect(tools()).toEqual(['list_issues']);
    expect(ChatStore.messages(c.id).at(-1).text).toBe('Finished');
    expect(ChatStore.chat(c.id).connectors).toEqual(['Issues']);
    expect(SB.functions.invoke).toHaveBeenCalledExactlyOnceWith('mcp-gateway', {
      body: { action: 'invoke', connectionId: 'Issues', tool: 'list_issues', input: {} },
    });
  });

  it('keeps a model from calling an unselected connection or disabled tool by name', async () => {
    const c = visit();
    ChatStore.setChatConnectors(c.id, ['Issues']);
    request('get_item');
    request('create_issue');
    send();
    await done(c);
    expect(tools()).toEqual(['list_issues']);
    expect(Confirm.ask).not.toHaveBeenCalled();
    expect(SB.functions.invoke).not.toHaveBeenCalled();
  });

  it('excludes stale connections and omits browser controls without a desktop browser', async () => {
    BrowserPanel.available = () => false;
    const c = visit();
    ChatStore.setChatConnectors(c.id, ['Disabled', 'Offline', 'Missing']);
    expect(pick('#nc-access-browser, #nc-browser-access')).toBeNull();
    send();
    await done(c);
    expect(tools()).toEqual([]);
    expect(SB.functions.invoke).not.toHaveBeenCalled();
  });

  it('never spends hosted credit if the model was set to an unavailable own key', async () => {
    OwnKeys.setPayWith('gpt-5-mini', 'key');
    const c = visit('gpt-5-mini');
    share();
    ChatStore.setChatConnectors(c.id, ['Issues']);
    send();
    await done(c);
    expect(ChatStore.messages(c.id).at(-1).text).toMatch(/own .* key/i);
    expect(SB.functions.invoke).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(llm.chat).not.toHaveBeenCalled();
  });

  it('tells the user if their server rejects tools without silently retrying without them', async () => {
    const c = visit();
    share();
    llm.chat.mockRejectedValueOnce(new Error('Model does not support tools'));
    send();
    await done(c);
    expect(ChatStore.messages(c.id).at(-1).text).toMatch(/can.t use tools.*pick another model/i);
    expect(llm.chat).toHaveBeenCalledOnce();
    expect(SB.functions.invoke).not.toHaveBeenCalled();
  });
});

describe('NICE Chat shared browser', () => {
  it.each([
    [125, 'browser'], [125, 'connector'],
    [126, 'browser'], [126, 'connector'],
  ])('reserves three of 128 tools with %i connector tools and the %s selected first', async (count, first) => {
    const names = Array.from({ length: count }, (_, i) => 'get_item_' + i);
    State.set('mcp_connections', [connection('Inventory', names)]);
    const c = visit();
    if (first === 'browser') share();
    pick('#nc-access-connectors').click();
    pick('[data-conn="Inventory"]').click();
    pick('.nc-conn-menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (first === 'connector') share();
    const fits = count === 125;
    expect(pick('#nc-access-browser').getAttribute('aria-pressed')).toBe(String(fits || first === 'browser'));
    expect(ChatStore.chat(c.id).connectors || []).toEqual(fits || first === 'connector' ? ['Inventory'] : []);
    if (!fits) {
      expect(llm.chat).not.toHaveBeenCalled();
      return;
    }
    send();
    await done(c);
    expect(tools()).toEqual([...TOOLS, ...names].sort());
  });

  it('waits for the new Home chat to render before asking to read its browser', async () => {
    Router.navigate('#/');
    share();
    Confirm.ask.mockResolvedValue(true);
    request('browser_read');
    Router.navigate.mockImplementationOnce(hash => {
      NiceChatView.destroy();
      State.destroyScoped();
      el.replaceChildren();
      Router.path = () => hash.slice(1);
    });
    send();
    const [c] = ChatStore.chats();
    await new Promise(resolve => setTimeout(resolve, 120));
    expect(Confirm.ask).not.toHaveBeenCalled();
    expect(browser.read).not.toHaveBeenCalled();
    NiceChatView.render(el, { id: c.id });
    await done(c);
    expect(Confirm.ask).toHaveBeenCalledOnce();
    expect(browser.read).toHaveBeenCalledOnce();
    expect(ChatStore.messages(c.id).at(-1).text).toBe('Finished');
  });

  it('shows both nested input and sibling fields in a mixed browser and connector approval', async () => {
    const search = connection('Issues', ['list_issues']);
    search.tool_definitions.list_issues.inputSchema.properties = {
      input: { type: 'object', properties: { query: { type: 'string' } } },
      project: { type: 'string' },
    };
    State.set('mcp_connections', [search]);
    const c = visit();
    ChatStore.setChatConnectors(c.id, ['Issues']);
    share();
    request('list_issues', { input: { query: 'fixture-query' }, project: 'fixture-project' });
    send();
    await done(c);
    expect(Confirm.ask).toHaveBeenCalledOnce();
    const { message } = Confirm.ask.mock.calls[0][0];
    expect(message).toContain('fixture-query');
    expect(message).toContain('fixture-project');
    expect(SB.functions.invoke).not.toHaveBeenCalled();
  });

  it.each([true, false])('describes the possible recipients of a shared read (hosted %s)', async hosted => {
    const turn = ChatBrowser.session({ key: 'notice', active: () => true, model: 'Sample model', hosted });
    try {
      const toolId = turn.ids.find(id => ToolRegistry.resolve(id).name === 'browser_read');
      expect(await turn.approve({ toolId, input: {} })).toBe(false);
      const { message } = Confirm.ask.mock.calls[0][0];
      expect(message).toContain('Sample model');
      expect(message.includes('fallback model from another provider')).toBe(hosted);
      expect(browser.read).not.toHaveBeenCalled();
    } finally { turn.stop(); }
  });

  it('allows a single invocation for the exact request approved, even through the global registry', async () => {
    const turn = ChatBrowser.session({ key: 'fixture', active: () => true, model: MODEL });
    try {
      const toolId = turn.ids.find(id => ToolRegistry.resolve(id).name === 'browser_read');
      const input = {};
      Confirm.ask.mockResolvedValue(true);
      expect(await turn.approve({ toolId, input })).toBe(true);
      await ToolRegistry.execute(toolId, {});
      expect(browser.read).not.toHaveBeenCalled();
      await ToolRegistry.execute(toolId, input);
      await ToolRegistry.execute(toolId, input);
      expect(browser.read).toHaveBeenCalledOnce();
    } finally { turn.stop(); }
  });

  it('carries the Home opt-in to just the new chat, and closing the panel revokes it', async () => {
    Router.navigate('#/');
    pick('#nc-more').click();
    pick('#nc-browser-access').click();
    send();
    const [c] = ChatStore.chats();
    await done(c);
    expect(tools()).toEqual(TOOLS);
    expect(browser.read).not.toHaveBeenCalled();
    pick('[data-act="side-close"]').click();
    send();
    await done(c);
    expect(tools(1)).toEqual([]);
    share();
    const other = visit();
    send();
    await done(other);
    expect(tools(2)).toEqual([]);
  });

  it('requires individual approval for the read, the referenced click and opening the next page', async () => {
    const c = visit();
    share();
    Confirm.ask.mockResolvedValue(true);
    request('browser_read');
    request('browser_click', { ref: '1' });
    request('browser_open', { url: PAGE + 'next' });
    send();
    await done(c);
    expect(tools()).toEqual(TOOLS);
    expect(ChatStore.messages(c.id).at(-1).text).toBe('Finished');
    expect(Confirm.ask).toHaveBeenCalledTimes(3);
    expect(browser.read).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ chat: true, expectUrl: PAGE }));
    expect(browser.click).toHaveBeenCalledExactlyOnceWith('1', expect.objectContaining({
      expectUrl: PAGE, expectHost: 'example.test', expectElement: expect.objectContaining({ role: 'button', name: 'Go' }),
    }));
    expect(browser.open).toHaveBeenCalledOnce();
    expect(browser.open.mock.calls[0][0]).toBe(PAGE + 'next');
    expect(JSON.stringify(llm.chat.mock.calls[1][0].messages)).toContain('Test page');
    expect(JSON.stringify(llm.chat.mock.calls)).not.toMatch(/private-(target|value|title)/);
    expect(ToolRegistry.list().filter(t => TOOLS.includes(t.name))).toEqual([]);
  });

  it('never clicks a reference the current turn has not read', async () => {
    const c = visit();
    share();
    Confirm.ask.mockResolvedValue(true);
    request('browser_click', { ref: '1' });
    send();
    await done(c);
    expect(tools()).toEqual(TOOLS);
    expect(browser.click).not.toHaveBeenCalled();
  });

  it('keeps sign-in links in page text and button labels out of the model request', async () => {
    const c = visit();
    share();
    Confirm.ask.mockResolvedValue(true);
    browser.read.mockResolvedValueOnce({
      url: PAGE,
      text: 'Info https://example.test/path#access_token=private-message',
      elements: [{ ref: '4', role: 'button', name: 'Open https://example.test/path?code=private-label' }],
    });
    request('browser_read');
    send();
    await done(c);
    expect(browser.read).toHaveBeenCalledOnce();
    expect(llm.chat).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(llm.chat.mock.calls)).not.toMatch(/private-(message|label)/);
  });

  it('honors a denied read and never adds the page to model context', async () => {
    const c = visit();
    share();
    request('browser_read');
    send();
    await done(c);
    expect(Confirm.ask).toHaveBeenCalledOnce();
    expect(browser.read).not.toHaveBeenCalled();
    expect(JSON.stringify(llm.chat.mock.calls)).not.toContain('Test page');
  });

  it.each([
    ['access is turned off', () => share()],
    ['a navigation', () => { current = PAGE + 'new'; }],
  ])('does not forward an unfinished page read after %s', async (_, change) => {
    const c = visit();
    share();
    Confirm.ask.mockResolvedValue(true);
    let finish;
    browser.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    request('browser_read');
    send();
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    change();
    finish({ url: PAGE, text: 'Stale page content', elements: [] });
    await done(c);
    expect(JSON.stringify(llm.chat.mock.calls)).not.toContain('Stale page content');
  });

  it.each([
    ['declined', false, false, 0],
    ['approved', true, false, 1],
    ['approved after the connector was deselected', true, true, 0],
  ])('checks access for a connector query %s with the browser on', async (_, approved, deselect, calls) => {
    const c = visit();
    ChatStore.setChatConnectors(c.id, ['Issues']);
    share();
    Confirm.ask.mockImplementationOnce(async () => {
      if (deselect) ChatStore.setChatConnectors(c.id, []);
      return approved;
    });
    request('list_issues');
    send();
    await done(c);
    expect(tools()).toEqual([...TOOLS, 'list_issues']);
    expect(Confirm.ask).toHaveBeenCalledOnce();
    expect(SB.functions.invoke).toHaveBeenCalledTimes(calls);
  });

  it.each([
    ['Stop', () => pick('#nc-stop').click()],
    ['closing the panel', () => pick('[data-act="side-close"]').click()],
    ['turning access off', () => share()],
    ['changing chats', () => visit()],
    ['changing accounts', () => {
      State.set('user', { id: 'test-two' });
      expect(el.textContent).not.toContain('Check my test fixture');
    }],
    ['changing sites', () => { current = 'https://other.test/'; }],
    ['hiding the browser', () => { visible = false; }],
  ])('ignores a late approval after %s', async (_, change) => {
    visit();
    share();
    const execute = vi.spyOn(ToolRegistry, 'execute');
    let decide;
    Confirm.ask.mockImplementationOnce(() => new Promise(resolve => { decide = resolve; }));
    request('browser_read');
    send();
    await waitFor(() => expect(decide).toBeTypeOf('function'));
    const dispatched = execute.mock.results[0].value;
    change();
    decide(true);
    // A refusal can be returned to the model or thrown by the shared approval gate.
    await Promise.allSettled([dispatched]);
    await waitFor(() => expect(ToolRegistry.list().filter(t => TOOLS.includes(t.name))).toEqual([]));
    expect(browser.read).not.toHaveBeenCalled();
    expect(browser.click).not.toHaveBeenCalled();
    expect(browser.open).not.toHaveBeenCalled();
  });
});

describe('review a complete Pages deployment', () => {
  const id = 'pages';
  const name = 'cf_pages_deploy';
  const ticket = 'local-single-use-ticket';
  const destination = { project: 'fixture-site', accountId: 'a'.repeat(32), ticket };
  const site = (environment = 'preview') => ({
    environment,
    files: [{ path: 'chess/index.html', content: '<script src="main.js"></script>' },
      { path: 'chess/main.js', content: 'console.log("sample")' }],
  });
  beforeEach(async () => {
    const { webcrypto } = await import('node:crypto');
    vi.stubGlobal('crypto', webcrypto);
    State.set('mcp_connections', [{ ...connection(id, [name]), catalog_id: 'cf-pages' }]);
    SB.functions.invoke.mockImplementation(async (_, { body }) => ({
      data: body.action === 'prepare-deployment' ? destination : { result: 'pending' },
    }));
  });
  const start = () => {
    const c = visit();
    ChatStore.setChatConnectors(c.id, [id]);
    return c;
  };
  const calls = () => SB.functions.invoke.mock.calls.map(([, {body}]) => body);

  it.each(['preview', 'production'])('reviews all files and the exact %s destination before a single submission', async environment => {
    const c = start();
    const input = site(environment);
    Confirm.ask.mockImplementationOnce(async () => true);
    request(name, input);
    request(name, input);
    send();
    await done(c);
    expect(Confirm.ask).toHaveBeenCalledOnce();
    const dialog = Confirm.ask.mock.calls[0][0];
    expect(dialog.files).toEqual(input.files);
    expect(dialog.message).toContain(destination.project);
    expect(dialog.message).toContain(destination.accountId);
    expect(dialog.message).toContain(environment === 'production' ? 'entire live site' : 'Anyone with the preview link');
    expect(dialog.confirm).toBe(environment === 'production' ? 'Replace live site' : 'Publish preview');
    expect(dialog.unasked).toBe(true);
    const digest = (await import('node:crypto')).createHash('sha256').update(JSON.stringify(input)).digest('hex');
    expect(calls()).toEqual([
      { action: 'prepare-deployment', connectionId: id, expectedUserId: 'test', digest },
      { action: 'invoke', connectionId: id, expectedUserId: 'test', tool: name, input, ticket },
    ]);
    expect(JSON.stringify([llm.chat.mock.calls, ChatStore.messages(c.id), localStorage])).not.toContain(ticket);
  });

  it.each(['denied', 'disabled', 'switched chat', 'stopped'])('sends no site content when %s', async reason => {
    const c = start();
    let signal;
    Confirm.ask.mockImplementationOnce(async options => {
      signal = options.signal;
      if (reason === 'disabled') State.set('mcp_connections', []);
      if (reason === 'switched chat') visit();
      if (reason === 'stopped') pick('#nc-stop').click();
      return reason !== 'denied';
    });
    request(name, site());
    send();
    await done(c);
    expect(Confirm.ask).toHaveBeenCalledOnce();
    if (reason === 'switched chat' || reason === 'stopped') expect(signal.aborted).toBe(true);
    expect(calls().map(body => body.action)).toEqual(['prepare-deployment']);
    expect(JSON.stringify(calls())).not.toContain('main.js');
  });

  it('will not deploy through an unattended or generic invocation', async () => {
    McpBridge.loadTools();
    await expect(ToolRegistry.execute('mcp:cf-pages:' + name, site())).rejects.toThrow(/review this deployment/i);
    expect(SB.functions.invoke).not.toHaveBeenCalled();
  });

  it('rejects altered or replayed arguments after review', async () => {
    const payload = site();
    const ctx = { toolContext: { allowConnection: () => true } };
    McpBridge.loadTools();
    Confirm.ask.mockResolvedValue(true);
    const signal = new AbortController().signal;
    expect(await McpBridge.reviewDeployment(id, payload, () => true, signal)).toBe(true);
    payload.environment = 'production';
    await expect(ToolRegistry.execute('mcp:cf-pages:' + name, payload, ctx)).rejects.toThrow(/review this deployment/i);
    payload.environment = 'preview';
    await expect(ToolRegistry.execute('mcp:cf-pages:' + name, payload, ctx)).rejects.toThrow(/review this deployment/i);
    expect(calls().map(body => body.action)).toEqual(['prepare-deployment']);
  });
});
