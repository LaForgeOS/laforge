// End-to-end client wiring only. The model and the entire gateway are local
// doubles. A catalog entry passing here makes no claim about a live account.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const { SB, Router } = installViewMocks();
window.matchMedia ??= () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.CSS ??= {};
CSS.escape ??= s => String(s).replace(/["\\]/g, '\\$&');
for (const module of ['cselect', 'attachment-utils', 'model-catalog', 'chat-store', 'conductor',
  'chat-share', 'memory-store', 'chat-image', 'voice-engine', 'chat-browser']) loadModule('lib/' + module + '.js');
loadModule('views/integrations.js');
loadModule('views/nice-chat.js');

const model = 'byo:cx:test';
const catalog = IntegrationsView.MCP_CATALOG.filter(c => !c.comingSoon);
// Google connects three services separately, each with its own account id.
const rows = catalog.flatMap(c => {
  const row = (id, name, tools) => ({
    id: 'row-' + id, catalog_id: id, name, status: 'connected', available_tools: tools,
  });
  if (c.id !== 'google') return row(c.id, c.name, c.tools);
  return ['gmail', 'drive', 'calendar'].map(service =>
    row('google-' + service, service, c.tools.filter(n => n.startsWith(service + '_'))));
});

const count = new Map();
for (const row of rows) for (const tool of row.available_tools) count.set(tool, (count.get(tool) || 0) + 1);
// Test same-name tools together. A later registration must not steal a
// different connector's tool. Keep each group within chat's tool limit.
const hasSharedName = row => row.available_tools.some(name => count.get(name) > 1);
const groups = [];
for (const row of rows.slice().sort((a, b) => Number(hasSharedName(b)) - Number(hasSharedName(a)))) {
  let batch = groups.at(-1);
  if (!batch || batch.length >= ChatStore.CONNECTORS_MAX ||
      batch.reduce((n, c) => n + c.available_tools.length, 0) + row.available_tools.length > 128) {
    batch = [];
    groups.push(batch);
  }
  batch.push(row);
}

const signature = (row, tool) => row.id + '/' + tool;
const query = selector => document.querySelector(selector);
const use = (name, n) => ({ type: 'tool_use', id: 'call-' + n, name, input: {} });
let chat, llm, root;

beforeEach(async () => {
  ChatStore._reset();
  NiceChatView._resetForTest();
  OwnKeys._test.reset();
  State.set('user', { id: 'catalog-test' });
  State.set('mcp_connections', rows);
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network disabled')));
  vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
  SB.functions = { invoke: vi.fn(async (_, { body }) => {
    const row = rows.find(r => r.id === body.connectionId);
    if (body.action === 'discover') return { data: { tools: row.available_tools.map(name => ({
      name, description: signature(row, name), inputSchema: { type: 'object', properties: {} },
    })) } };
    return { data: { result: 'synthetic' } };
  }) };
  llm = {
    providers: async () => [{ id: 'cx', label: 'Test server', hasKey: true, custom: true }],
    models: async () => [{ id: 'test' }],
    chat: vi.fn(async () => ({ model, content: [{ type: 'text', text: 'Done' }], stop_reason: 'end_turn' })),
  };
  vi.stubGlobal('NiceDesktop', { llm, isDesktop: true });
  localStorage.setItem(Utils.KEYS.ownModels, JSON.stringify([model]));
  localStorage.setItem(Utils.KEYS.chatModel, model);
  await OwnKeys.load();
  root = document.createElement('main');
  document.body.append(root);
  chat = ChatStore.createChat({ model });
  Router.path = () => '/chat/' + chat.id;
  NiceChatView.render(root, { id: chat.id });
});
afterEach(() => {
  NiceChatView.destroy();
  State.destroyScoped();
  McpBridge.unloadTools();
  OwnKeys._test.reset();
  root.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function send(calls) {
  const previous = ChatStore.messages(chat.id).length;
  llm.chat.mockImplementationOnce(async ({ tools }) =>
    ({ model, content: calls(tools || []), stop_reason: 'tool_use' }));
  query('#nc-input').value = 'Check test connections';
  query('#nc-input').dispatchEvent(new Event('input'));
  query('#nc-prompt').dispatchEvent(new Event('submit', { cancelable: true }));
  await vi.waitFor(() => {
    const messages = ChatStore.messages(chat.id);
    expect(messages.length).toBeGreaterThan(previous);
    expect(messages.at(-1)?.text).toBe('Done');
  }, { interval: 5 });
}

function gatewayCalls() {
  expect(fetch).not.toHaveBeenCalled();
  return SB.functions.invoke.mock.calls.map(([fn, { body }]) => {
    expect(fn).toBe('mcp-gateway');
    return body;
  });
}

describe('NICE Chat connector catalog', () => {
  for (const batch of groups) {
    it('routes the advertised tools of ' + batch.map(row => row.name).join(', '), async () => {
      query('#nc-access-connectors').click();
      for (const row of batch) query('[data-conn="' + row.id + '"]').click();
      query('.nc-conn-menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(ChatStore.chat(chat.id).connectors).toEqual(batch.map(c => c.id));
      // Deployment has a separate approval and payload test. Never generate an upload here.
      const available = tools => tools.filter(t => t.name !== 'cf_pages_deploy');
      const stepLimit = 8;
      const length = batch.flatMap(c => c.available_tools).filter(n => n !== 'cf_pages_deploy').length;
      for (let i = 0; i < length; i += stepLimit) {
        await send(tools => available(tools).slice(i, i + stepLimit).map((t, n) => use(t.name, i + n)));
      }
      const calls = gatewayCalls();
      const tools = llm.chat.mock.calls[0][0].tools;
      expect(new Set(tools.map(t => t.name)).size).toBe(tools.length);
      expect(tools.map(t => t.description).sort()).toEqual(
        batch.flatMap(c => c.available_tools.map(n => signature(c, n))).sort());
      expect(calls.filter(c => c.action === 'discover').map(c => c.connectionId).sort()).toEqual(batch.map(c => c.id).sort());
      expect(calls.filter(c => c.action === 'invoke').map(c => c.connectionId + '/' + c.tool))
        .toEqual(available(tools).map(t => t.description));
    });
  }

  it('ignores disconnected accounts and disabled tools even if the model guesses their names', async () => {
    State.set('mcp_connections', rows.map(c => {
      if (c.catalog_id === 'github') return { ...c, enabled_tools: ['list_issues'] };
      if (c.catalog_id === 'linear') return { ...c, status: 'error' };
      return { ...c, enabled_tools: [] };
    }));
    query('#nc-access-connectors').click();
    expect([...document.querySelectorAll('.nc-conn-menu [data-conn]')].map(b => b.dataset.conn)).toEqual(['row-github']);
    query('[data-conn="row-github"]').click();
    await send(() => ['get_issue', 'search_code', 'list_issues'].map(use));
    const calls = gatewayCalls();
    expect(llm.chat.mock.calls[0][0].tools.map(t => t.name)).toEqual(['list_issues']);
    expect(calls.filter(c => c.action === 'invoke')).toEqual([
      { action: 'invoke', connectionId: 'row-github', tool: 'list_issues', input: {} },
    ]);
  });

  it('distinguishes disabled tools, expired connections and an empty account', () => {
    State.set('mcp_connections', rows.map(c => ({ ...c, enabled_tools: [] })));
    query('#nc-access-connectors').click();
    expect(query('.nc-conn-menu [data-conn]')).toBeNull();
    expect(query('.nc-conn-menu a').getAttribute('href')).toBe('#/connections');
    const notice = () => query('.nc-conn-menu .nc-menu-empty').textContent;
    expect(notice()).toMatch(/No tools are enabled.*Manage connectors/i);
    State.set('mcp_connections', [{ ...rows[0], status: 'error' }]);
    expect(notice()).toMatch(/Reconnect.*Manage connectors/i);
    State.set('mcp_connections', []);
    expect(notice()).toMatch(/No accounts connected/i);
    State.set('mcp_connections', null);
    expect(notice()).toMatch(/Loading your connectors/i);
  });
});
