/**
 * McpBridge tool registration — the contract between McpBridge and
 * ToolRegistry that AgentExecutor + the LLM rely on for short-name
 * resolution. Pins down the fix for the 2026-04-23 smoke test where
 * agents couldn't find MCP tools by their short names.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { fakeIDB } from './helpers/idb.js';

const __dirname_local = dirname(fileURLToPath(import.meta.url));

function loadLibGlobal(rel) {
  let code = readFileSync(resolve(__dirname_local, '..', rel), 'utf-8');
  code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
  eval(code);
}

// Minimal globals. State is the only runtime dependency beyond
// ToolRegistry; McpBridge.loadTools reads mcp_connections from it.
globalThis.State = (() => {
  const data = {};
  const subs = {};
  return {
    get: (k) => data[k],
    set: (k, v) => { data[k] = v; (subs[k] || []).forEach(fn => fn(v)); },
    on: (k, fn) => { (subs[k] = subs[k] || []).push(fn); },
    off: () => {},
    _reset: () => { Object.keys(data).forEach(k => delete data[k]); },
  };
})();
let listImpl = async () => [];
let listCalls = [];
globalThis.SB = {
  functions: { invoke: vi.fn() },
  isReady: () => true,
  db: () => ({ list: (q) => { listCalls.push(q); return listImpl(q); } }),
};

loadLibGlobal('lib/tool-registry.js');
loadLibGlobal('lib/mcp-bridge.js');

describe('McpBridge.loadTools — short-name resolution for agents', () => {
  beforeEach(() => {
    // Clear registry between tests by re-loading the module fresh.
    // ToolRegistry keeps state between calls, so we unload first.
    if (typeof McpBridge?.unloadTools === 'function') McpBridge.unloadTools();
    State.set('mcp_connections', [
      {
        id: 'conn-gmail-1',
        name: 'Gmail',
        catalog_id: 'google-gmail',
        status: 'connected',
        available_tools: ['gmail_search_messages', 'gmail_create_draft'],
        tool_definitions: {},
      },
    ]);
  });

  it('checks the actual connector row before a scoped chat call reaches the gateway', async () => {
    const [first] = State.get('mcp_connections');
    State.set('mcp_connections', [first, { ...first, id: 'other' }]);
    McpBridge.loadTools([]);
    const allowConnection = vi.fn(id => id === first.id);
    SB.functions.invoke.mockClear();
    await expect(ToolRegistry.execute('mcp:google-gmail:gmail_search_messages', {}, {
      toolContext: { allowConnection },
    })).rejects.toThrow('no longer has access');
    expect(allowConnection).toHaveBeenCalledWith('other', 'gmail_search_messages');
    expect(SB.functions.invoke).not.toHaveBeenCalled();
  });

  it('sends every argument of a tool that has a parameter named "input" of its own', async () => {
    State.set('mcp_connections', [{
      id: 'conn-tr-1', name: 'Translate', catalog_id: 'translate', status: 'connected',
      available_tools: ['translate_text', 'plain_tool'],
      tool_definitions: { translate_text: { description: 'Translate', inputSchema: { type: 'object', properties: { input: { type: 'string' }, language: { type: 'string' } } } } },
    }]);
    McpBridge.loadTools();
    SB.functions.invoke.mockResolvedValue({ data: { result: 'ok' }, error: null });
    await ToolRegistry.resolve('translate_text').execute({ input: 'hello', language: 'fr' });
    expect(SB.functions.invoke.mock.calls.at(-1)[1].body.input).toEqual({ input: 'hello', language: 'fr' });
    // A tool that gave no schema is still unwrapped from the placeholder { input: … }.
    await ToolRegistry.resolve('plain_tool').execute({ input: { q: 'x' } });
    expect(SB.functions.invoke.mock.calls.at(-1)[1].body.input).toEqual({ q: 'x' });
    SB.functions.invoke.mockReset();
  });

  it('asks first about a tool by its name and by what its server says of it, which discovery keeps', async () => {
    State.set('mcp_connections', [{ id: 'conn-crm-1', name: 'CRM', catalog_id: 'crm', status: 'connected', available_tools: [] }]);
    SB.functions.invoke.mockResolvedValueOnce({ data: { tools: [
      { name: 'manage_objects', inputSchema: {} },
      { name: 'account_overview', inputSchema: {}, annotations: { readOnlyHint: true } },
      { name: 'get_or_make_list', inputSchema: {}, annotations: { readOnlyHint: false } },
      { name: 'get_list', inputSchema: {} },
    ] }, error: null });
    await McpBridge.discoverTools('conn-crm-1');
    McpBridge.loadTools();
    const asks = (name) => ToolRegistry.get('mcp:crm:' + name).sideEffect;
    expect(['manage_objects', 'account_overview', 'get_or_make_list', 'get_list'].map(asks)).toEqual([true, false, true, false]);
    SB.functions.invoke.mockReset();
  });

  it('says which app a tool is from, for two of one name', () => {
    State.set('mcp_connections', [
      { id: '4f1c2a9e-0000-4000-8000-000000000000', name: 'My notes', catalog_id: null, status: 'connected', available_tools: ['search'] },
      { id: 'conn-linear-1', name: 'Linear', catalog_id: 'linear', status: 'connected', available_tools: ['search'] },
    ]);
    expect(McpBridge.loadTools().map(id => ToolRegistry.get(id).source)).toEqual(['My notes', 'Linear']);
  });

  it('registers tools with the bare short name as display name', () => {
    McpBridge.loadTools();
    const tool = ToolRegistry.resolve('gmail_create_draft');
    expect(tool).toBeTruthy();
    expect(tool.id).toBe('mcp:google-gmail:gmail_create_draft');
    expect(tool.name).toBe('gmail_create_draft');
  });

  it('resolves by short name even when a tool was previously registered with a prefixed name', () => {
    // Regression guard: an agent passes config.tools=['gmail_create_draft']
    // and AgentExecutor calls ToolRegistry.resolve on each. Before the
    // fix this returned null and the ReAct loop fell through to the
    // LLM, which role-played the tool call in text.
    McpBridge.loadTools();
    expect(ToolRegistry.resolve('gmail_create_draft')).toBeTruthy();
    expect(ToolRegistry.resolve('gmail_search_messages')).toBeTruthy();
  });

  it('resolves by prefixed id too (explicit tool id path)', () => {
    McpBridge.loadTools();
    expect(ToolRegistry.resolve('mcp:google-gmail:gmail_create_draft')).toBeTruthy();
  });

  it('registers an explicit short-name alias so later conflicting registrations do not break resolution', () => {
    McpBridge.loadTools();
    // Simulate another MCP also registering a tool named 'gmail_create_draft'
    // under a different prefix. Our explicit alias from the first
    // registration should still win.
    ToolRegistry.register({
      id: 'mcp:someother:gmail_create_draft',
      name: 'gmail_create_draft',
      description: 'collision',
      schema: {},
      execute: async () => null,
    });
    const tool = ToolRegistry.resolve('gmail_create_draft');
    expect(tool.id).toBe('mcp:google-gmail:gmail_create_draft');
  });

  it('unloadTools removes the registered tools', () => {
    McpBridge.loadTools();
    expect(ToolRegistry.resolve('gmail_create_draft')).toBeTruthy();
    McpBridge.unloadTools();
    expect(ToolRegistry.resolve('gmail_create_draft')).toBeNull();
  });

  it('skips disconnected connections', () => {
    State.set('mcp_connections', [
      { id: 'conn-1', name: 'Gmail', catalog_id: 'google-gmail', status: 'disconnected', available_tools: ['gmail_create_draft'] },
    ]);
    McpBridge.loadTools();
    expect(ToolRegistry.resolve('gmail_create_draft')).toBeNull();
  });

  describe('executor result unwrapping', () => {
    it('returns a legitimately falsy result instead of the whole envelope', async () => {
      McpBridge.loadTools();
      const tool = ToolRegistry.resolve('gmail_search_messages');
      // A search that finds nothing returns an empty-string result.
      SB.functions.invoke = vi.fn(() => Promise.resolve({ data: { result: '' }, error: null }));
      expect(await tool.execute({ query: 'x' })).toBe('');
      SB.functions.invoke = vi.fn(() => Promise.resolve({ data: { result: 0 }, error: null }));
      expect(await tool.execute({ query: 'x' })).toBe(0);
    });

    it('still returns the whole payload when there is no result field', async () => {
      McpBridge.loadTools();
      const tool = ToolRegistry.resolve('gmail_search_messages');
      SB.functions.invoke = vi.fn(() => Promise.resolve({ data: { messages: [] }, error: null }));
      expect(await tool.execute({ query: 'x' })).toEqual({ messages: [] });
    });

    it('hands on a picture as a picture, beside its words', async () => {
      McpBridge.loadTools();
      const tool = ToolRegistry.resolve('gmail_search_messages');
      SB.functions.invoke = vi.fn(() => Promise.resolve({ data: { result: '(a picture)', images: ['data:image/png;base64,QUJD'] }, error: null }));
      expect(await tool.execute({})).toEqual({ text: '(a picture)', __images: ['data:image/png;base64,QUJD'] });
      SB.functions.invoke = vi.fn(() => Promise.resolve({ data: { result: 'no picture', images: [] }, error: null }));
      expect(await tool.execute({})).toBe('no picture');
    });
  });

  describe('when the gateway could not do it', () => {
    const refused = (body) => vi.fn(() => Promise.resolve({ data: null, error: { message: 'Edge Function returned a non-2xx status code', context: { json: async () => body } } }));

    it('gives the reason alone, with the server\'s own words', async () => {
      McpBridge.loadTools();
      const tool = ToolRegistry.resolve('gmail_search_messages');
      SB.functions.invoke = refused({ error: 'MCP server returned 403', detail: 'This workspace is archived' });
      await expect(tool.execute({})).rejects.toThrow(/^MCP server returned 403: This workspace is archived$/);
      SB.functions.invoke = refused({ error: 'MCP tool "gmail_search_messages" timed out', code: 'gateway_timeout' });
      await expect(tool.execute({})).rejects.toThrow(/^MCP tool "gmail_search_messages" timed out$/);
      // No answer to read: what is known.
      SB.functions.invoke = vi.fn(() => Promise.resolve({ data: null, error: { message: 'Failed to send a request to the Edge Function' } }));
      await expect(tool.execute({})).rejects.toThrow('Failed to send a request to the Edge Function');
      // The same for a server's list of tools.
      SB.functions.invoke = refused({ error: 'MCP server returned 401', detail: 'Sign in first' });
      await expect(McpBridge.discoverTools('conn-gmail-1')).rejects.toThrow(/^MCP server returned 401: Sign in first$/);
      expect(State.get('mcp_connections')[0].status).toBe('connected');
    });

    it('marks the connection at once when its sign-in is over, so its card says Reconnect', async () => {
      const rows = State.get('mcp_connections');
      for (const use of [() => ToolRegistry.resolve('gmail_search_messages').execute({}), () => McpBridge.discoverTools('conn-gmail-1')]) {
        State.set('mcp_connections', [...rows, { id: 'other', name: 'Notion', status: 'connected' }]);
        McpBridge.loadTools();
        SB.functions.invoke = refused({ error: 'Reconnect Google Workspace in Connectors.', code: 'reconnect_needed' });
        await expect(use()).rejects.toThrow(/^Reconnect Google Workspace in Connectors\.$/);
        expect(State.get('mcp_connections').map(c => c.status)).toEqual(['error', 'connected']);
      }
    });
  });

  // OAuth callbacks (microsoft-oauth, google-oauth) write the
  // mcp_connections row with available_tools but NO tool_definitions.
  // Without auto-discovery the agent would register every tool with the
  // generic {input:{...}} fallback schema; the LLM would dutifully fill
  // it with garbage. loadTools must kick off discoverTools async on the
  // first call so the next agent run gets real schemas.
  describe('auto-discovery on missing tool_definitions', () => {
    beforeEach(() => {
      SB.functions.invoke = vi.fn(() => Promise.resolve({
        data: {
          tools: [
            { name: 'gmail_create_draft', description: 'Create a draft', inputSchema: { type: 'object', properties: { to: { type: 'string' } } } },
          ],
        },
        error: null,
      }));
    });

    it('calls discoverTools when a connected row has tools but no tool_definitions', async () => {
      State.set('mcp_connections', [
        { id: 'conn-needs-disc', name: 'Gmail', catalog_id: 'google-gmail', status: 'connected', available_tools: ['gmail_create_draft'], tool_definitions: {} },
      ]);
      McpBridge.loadTools();
      // Discovery is fire-and-forget — let the microtask queue drain.
      await Promise.resolve();
      await Promise.resolve();
      expect(SB.functions.invoke).toHaveBeenCalledWith('mcp-gateway', expect.objectContaining({
        body: expect.objectContaining({ action: 'discover', connectionId: 'conn-needs-disc' }),
      }));
    });

    it('does NOT call discoverTools when tool_definitions already present', () => {
      State.set('mcp_connections', [
        { id: 'conn-has-defs', name: 'Gmail', catalog_id: 'google-gmail', status: 'connected', available_tools: ['gmail_create_draft'], tool_definitions: { gmail_create_draft: { description: 'x', inputSchema: {} } } },
      ]);
      McpBridge.loadTools();
      expect(SB.functions.invoke).not.toHaveBeenCalled();
    });

    it('does NOT re-fire discovery on subsequent loadTools calls within the session', async () => {
      State.set('mcp_connections', [
        { id: 'conn-once', name: 'Gmail', catalog_id: 'google-gmail', status: 'connected', available_tools: ['gmail_create_draft'], tool_definitions: {} },
      ]);
      McpBridge.loadTools();
      await Promise.resolve();
      McpBridge.loadTools();
      await Promise.resolve();
      McpBridge.loadTools();
      expect(SB.functions.invoke).toHaveBeenCalledTimes(1);
    });

    it('asks only the apps whose tools the run was given', async () => {
      const row = (id, name, catalog_id, tool) => ({ id, name, catalog_id, status: 'connected', available_tools: [tool], tool_definitions: {} });
      State.set('mcp_connections', [
        row('conn-w-mail', 'Gmail', 'google-gmail', 'gmail_create_draft'),
        row('conn-w-linear', 'Linear', 'linear', 'list_issues'),
        row('conn-w-notes', 'My notes', null, 'search'),
      ]);
      const asked = () => SB.functions.invoke.mock.calls.map(([, o]) => o.body.connectionId);
      McpBridge.loadTools([]); // a chat with no connector on
      McpBridge.loadTools(['web_search']);
      expect(asked()).toEqual([]);
      McpBridge.loadTools(['web_search', 'mcp:linear:list_issues']);
      expect(asked()).toEqual(['conn-w-linear']);
      McpBridge.loadTools(['gmail_create_draft']); // by its short name
      expect(asked()).toEqual(['conn-w-linear', 'conn-w-mail']);
      expect(McpBridge.loadTools()).toHaveLength(3); // they are all there to call, and now all are asked
      expect(asked()).toEqual(['conn-w-linear', 'conn-w-mail', 'conn-w-notes']);
    });
  });
});

describe('McpBridge.watchAccount — connections belong to one account', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  const row = (id) => ({ id, name: 'Notion', catalog_id: 'notion', status: 'connected' });

  beforeEach(async () => {
    McpBridge.watchAccount();
    listImpl = async () => [];
    State.set('user', null);
    await flush();
    listCalls = [];
  });

  it('loads the rows of the user who signs in', async () => {
    listImpl = async () => [row('a')];
    State.set('user', { id: 'u1' });
    expect(State.get('mcp_connections')).toBeNull();
    await flush();
    expect(listCalls).toEqual([{ userId: 'u1' }]);
    expect(State.get('mcp_connections')).toEqual([row('a')]);
  });

  it('drops the rows the moment the user signs out, with no reload', async () => {
    listImpl = async () => [row('a')];
    State.set('user', { id: 'u1' });
    await flush();
    State.set('user', null);
    expect(State.get('mcp_connections')).toBeNull();
    expect(listCalls).toHaveLength(1);
  });

  it('never shows one account the rows of another', async () => {
    let release;
    listImpl = (q) => q.userId === 'u1' ? new Promise((res) => { release = res; }) : Promise.resolve([row('b')]);
    State.set('user', { id: 'u1' });
    State.set('user', { id: 'u2' });
    await flush();
    release([row('a')]);
    await flush();
    expect(State.get('mcp_connections')).toEqual([row('b')]);
  });

  it('drops rows that arrive after their user signed out', async () => {
    let release;
    listImpl = () => new Promise((res) => { release = res; });
    State.set('user', { id: 'u1' });
    State.set('user', null);
    release([row('a')]);
    await flush();
    expect(State.get('mcp_connections')).toBeNull();
  });

  it('leaves the rows alone when the same user is set again', async () => {
    listImpl = async () => [row('a')];
    State.set('user', { id: 'u1' });
    await flush();
    const loaded = State.get('mcp_connections');
    State.set('user', { id: 'u1', is_admin: true });
    await flush();
    expect(State.get('mcp_connections')).toBe(loaded);
    expect(listCalls).toHaveLength(1);
  });

  it('does not overwrite rows that loaded, and changed, before its own fetch landed', async () => {
    let release;
    listImpl = () => new Promise((res) => { release = res; });
    State.set('user', { id: 'u1' });
    const fromView = [row('a'), row('c')];
    State.set('mcp_connections', fromView);
    release([row('a')]);
    await flush();
    expect(State.get('mcp_connections')).toBe(fromView);
  });

  it('keeps the rows unloaded when the fetch fails', async () => {
    listImpl = async () => { throw new Error('offline'); };
    State.set('user', { id: 'u1' });
    await flush();
    expect(State.get('mcp_connections')).toBeNull();
  });

  it('tries again when the network comes back after a failed load', async () => {
    listImpl = async () => { throw new Error('offline'); };
    State.set('user', { id: 'u1' });
    await flush();
    listImpl = async () => [row('a')];
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(State.get('mcp_connections')).toEqual([row('a')]);
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(listCalls).toHaveLength(2);
  });

  it('keeps trying on each return of the network until a load succeeds', async () => {
    listImpl = async () => { throw new Error('offline'); };
    State.set('user', { id: 'u1' });
    await flush();
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(State.get('mcp_connections')).toBeNull();
    listImpl = async () => [row('a')];
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(listCalls).toHaveLength(3);
    expect(State.get('mcp_connections')).toEqual([row('a')]);
  });

  it('tries again on a timer too: a server that is down never fires "online"', async () => {
    vi.useFakeTimers();
    try {
      listImpl = async () => { throw new Error('Bad gateway'); };
      State.set('user', { id: 'u1' });
      await vi.advanceTimersByTimeAsync(0);
      expect(listCalls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(4900);
      expect(listCalls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(200);
      expect(listCalls).toHaveLength(2);
      // The waits grow: the next try is 15 seconds on.
      await vi.advanceTimersByTimeAsync(14000);
      expect(listCalls).toHaveLength(2);
      listImpl = async () => [row('a')];
      await vi.advanceTimersByTimeAsync(1500);
      expect(listCalls).toHaveLength(3);
      expect(State.get('mcp_connections')).toEqual([row('a')]);
      // Loaded: nothing more is sent, by the timer or by "online".
      await vi.advanceTimersByTimeAsync(120000);
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);
      expect(listCalls).toHaveLength(3);
    } finally { vi.useRealTimers(); }
  });

  it('tells when a load failed, and tries again when asked', async () => {
    const heard = vi.fn();
    document.addEventListener(McpBridge.FAILED, heard);
    try {
      listImpl = async () => { throw new Error('Bad gateway'); };
      expect(McpBridge.failed()).toBe(false);
      State.set('user', { id: 'u1' });
      expect(McpBridge.failed()).toBe(false); // still asking
      await flush();
      expect(McpBridge.failed()).toBe(true);
      expect(heard).toHaveBeenCalledTimes(1);
      listImpl = async () => [row('a')];
      McpBridge.tryAgain();
      expect(McpBridge.failed()).toBe(false);
      await flush();
      expect(listCalls).toHaveLength(2);
      expect(State.get('mcp_connections')).toEqual([row('a')]);
      McpBridge.tryAgain(); // nothing left to try
      await flush();
      expect(listCalls).toHaveLength(2);
    } finally { document.removeEventListener(McpBridge.FAILED, heard); }
  });

  it('stops the timer when the user signs out', async () => {
    vi.useFakeTimers();
    try {
      listImpl = async () => { throw new Error('Bad gateway'); };
      State.set('user', { id: 'u1' });
      await vi.advanceTimersByTimeAsync(0);
      State.set('user', null);
      await vi.advanceTimersByTimeAsync(120000);
      expect(listCalls).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it('does not let a stale failed load cancel the current account\'s retry', async () => {
    let failFirst;
    listImpl = (q) => q.userId === 'u1'
      ? new Promise((_, rej) => { failFirst = rej; })
      : Promise.reject(new Error('offline'));
    State.set('user', { id: 'u1' });
    State.set('user', { id: 'u2' });
    await flush();
    failFirst(new Error('offline'));
    await flush();
    listImpl = async () => [row('b')];
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(listCalls[listCalls.length - 1]).toEqual({ userId: 'u2' });
    expect(State.get('mcp_connections')).toEqual([row('b')]);
  });

  it('does not try again for a user who has since signed out', async () => {
    listImpl = async () => { throw new Error('offline'); };
    State.set('user', { id: 'u1' });
    await flush();
    State.set('user', null);
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(listCalls).toHaveLength(1);
    expect(State.get('mcp_connections')).toBeNull();
  });

  it('subscribes once however often it is called', async () => {
    McpBridge.watchAccount();
    McpBridge.watchAccount();
    State.set('user', { id: 'u1' });
    await flush();
    expect(listCalls).toHaveLength(1);
  });
});

describe('McpBridge.discoverTools — only updates a connection still in State', () => {
  const tools = { data: { tools: [{ name: 'search', description: 'd', inputSchema: {} }] }, error: null };

  it('fills in the tools of the connection it asked about', async () => {
    State.set('mcp_connections', [{ id: 'c1', status: 'error' }, { id: 'c2', status: 'connected' }]);
    SB.functions.invoke.mockResolvedValueOnce(tools);
    await McpBridge.discoverTools('c1');
    const [c1, c2] = State.get('mcp_connections');
    expect(c1.available_tools).toEqual(['search']);
    expect(c1.status).toBe('connected');
    expect(c2).toEqual({ id: 'c2', status: 'connected' });
  });

  it('does not turn unloaded rows into an empty list', async () => {
    State.set('mcp_connections', null);
    SB.functions.invoke.mockResolvedValueOnce(tools);
    await McpBridge.discoverTools('c1');
    expect(State.get('mcp_connections')).toBeNull();
  });

  it('writes nothing when the connection has gone', async () => {
    const rows = [{ id: 'c2', status: 'connected' }];
    State.set('mcp_connections', rows);
    SB.functions.invoke.mockResolvedValueOnce(tools);
    await McpBridge.discoverTools('c1');
    expect(State.get('mcp_connections')).toBe(rows);
  });
});

describe('McpBridge: the tools a connection uses', () => {
  const conn = { id: 'c1', name: 'GitHub', catalog_id: 'github', status: 'connected', available_tools: ['get_me', 'search_repositories', 'create_issue'] };

  it('is every tool until the account chooses, then only those it ticked', () => {
    expect(McpBridge.toolsOn(conn)).toEqual(['get_me', 'search_repositories', 'create_issue']);
    expect(McpBridge.toolsOn({ ...conn, enabled_tools: ['create_issue', 'gone_tool', 'get_me'] })).toEqual(['get_me', 'create_issue']);
    expect(McpBridge.toolsOn({ ...conn, enabled_tools: [] })).toEqual([]);
    expect(McpBridge.toolsOn(null)).toEqual([]);
  });

  it('registers only the ticked tools for agents and chats', () => {
    McpBridge.unloadTools();
    State.set('mcp_connections', [{ ...conn, enabled_tools: ['get_me'], tool_definitions: { get_me: { description: 'Me' } } }]);
    McpBridge.loadTools();
    expect(McpBridge.getToolIds().sort()).toEqual(['mcp:github:get_me']);
    McpBridge.unloadTools();
  });

  it('saves the choice in the account and in State, all as null', async () => {
    const calls = [];
    SB.client = { from: (t) => ({ update: (row) => ({ eq: async (k, v) => { calls.push([t, row, k, v]); return { error: null }; } }) }) };
    State.set('mcp_connections', [conn]);
    expect(await McpBridge.setEnabledTools('c1', ['get_me', 'get_me', '', 7])).toEqual(['get_me']);
    expect(calls[0]).toEqual(['mcp_connections', { enabled_tools: ['get_me'] }, 'id', 'c1']);
    expect(State.get('mcp_connections')[0].enabled_tools).toEqual(['get_me']);
    await McpBridge.setEnabledTools('c1', null);
    expect(calls[1][1]).toEqual({ enabled_tools: null });
    SB.client = { from: () => ({ update: () => ({ eq: async () => ({ error: { message: 'permission denied' } }) }) }) };
    await expect(McpBridge.setEnabledTools('c1', [])).rejects.toThrow('permission denied');
    delete SB.client;
  });
});

describe('McpBridge: tool descriptions kept in the browser', () => {
  const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));
  const gh = { id: 'c-gh', name: 'GitHub', catalog_id: 'github', status: 'connected', available_tools: ['get_me', 'search_repositories'] };
  const answer = { data: { tools: [{ name: 'get_me', description: 'Me', inputSchema: { type: 'object' } }, { name: 'search_repositories', description: 'Find', inputSchema: { type: 'object' } }] }, error: null };
  const real = globalThis.indexedDB;
  let idb;
  const kept = () => idb.rows('nice-tools', 'defs').map(r => r.user + ' ' + r.conn).sort();
  const put = (row) => idb.seed('nice-tools', 'defs', row);
  // The page again: what it held in memory is gone.
  const reload = async () => { State.set('user', null); await flush(); State.set('user', { id: 'u1' }); await flush(); };

  beforeEach(async () => {
    localStorage.clear();
    idb = globalThis.indexedDB = fakeIDB();
    McpBridge.watchAccount();
    listImpl = async () => [gh];
    await reload();
    SB.functions.invoke.mockReset();
  });
  afterEach(async () => { State.set('user', null); await flush(); idb.shutAll(); globalThis.indexedDB = real; });

  it('keeps what discovery answers, and puts it back on the rows of the next load', async () => {
    SB.functions.invoke.mockResolvedValueOnce(answer);
    await McpBridge.discoverTools('c-gh');
    await flush();
    expect(idb.rows('nice-tools', 'defs')[0].defs.get_me).toEqual({ description: 'Me', inputSchema: { type: 'object' } });
    // Not in localStorage: the chats need the room.
    expect(Object.keys(localStorage).filter(k => k.startsWith('nice-mcp-defs-'))).toEqual([]);
    // A fresh load (a new page, or Connectors fetching again) brings rows without descriptions.
    State.set('mcp_connections', [{ ...gh }]);
    expect(State.get('mcp_connections')[0].tool_definitions.search_repositories.description).toBe('Find');
    // So loadTools has nothing to ask the gateway.
    SB.functions.invoke.mockClear();
    McpBridge.loadTools();
    expect(SB.functions.invoke).not.toHaveBeenCalled();
    McpBridge.unloadTools();
  });

  it('reads them back on a new page, even when the rows come first, and drops another account\'s', async () => {
    const defs = { get_me: { description: 'Me' }, search_repositories: { description: 'Kept' } };
    put({ user: 'u1', conn: 'c-gh', at: Date.now(), defs });
    put({ user: 'u2', conn: 'c-gh', at: Date.now(), defs });
    loadLibGlobal('lib/mcp-bridge.js');
    McpBridge.watchAccount();
    State.set('user', { id: 'u1' });
    State.set('mcp_connections', [{ ...gh }]);
    expect(State.get('mcp_connections')[0].tool_definitions).toBeUndefined();
    await flush();
    expect(State.get('mcp_connections')[0].tool_definitions.search_repositories.description).toBe('Kept');
    expect(kept()).toEqual(['u1 c-gh']);
  });

  it('asks again when the tool names changed or the copy is a week old', async () => {
    SB.functions.invoke.mockResolvedValueOnce(answer);
    await McpBridge.discoverTools('c-gh');
    State.set('mcp_connections', [{ ...gh, available_tools: ['get_me', 'search_repositories', 'create_issue'] }]);
    expect(State.get('mcp_connections')[0].tool_definitions).toBeUndefined();
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 8 * 24 * 3600 * 1000);
    State.set('mcp_connections', [{ ...gh }]);
    Date.now.mockRestore();
    expect(State.get('mcp_connections')[0].tool_definitions).toBeUndefined();
  });

  it('forgets a connection that is gone, one whose tool call failed, and every copy on sign-out', async () => {
    SB.functions.invoke.mockResolvedValueOnce(answer);
    await McpBridge.discoverTools('c-gh');
    await flush();
    expect(kept()).toEqual(['u1 c-gh']);
    State.set('mcp_connections', []);
    await flush();
    expect(kept()).toEqual([]);

    State.set('mcp_connections', [{ ...gh }]);
    SB.functions.invoke.mockResolvedValueOnce(answer);
    await McpBridge.discoverTools('c-gh');
    McpBridge.loadTools();
    SB.functions.invoke.mockResolvedValueOnce({ data: null, error: { message: 'Bad input' } });
    await expect(ToolRegistry.get('mcp:github:get_me').execute({})).rejects.toThrow('Bad input');
    await flush();
    expect(kept()).toEqual([]);
    McpBridge.unloadTools();

    SB.functions.invoke.mockResolvedValueOnce(answer);
    await McpBridge.discoverTools('c-gh');
    put({ user: 'u2', conn: 'x', at: Date.now(), defs: {} });
    localStorage.setItem('nice-mcp-defs-u1-c-gh', '{}'); // from before they moved
    State.set('user', null);
    await flush();
    expect(kept()).toEqual([]);
    expect(localStorage.getItem('nice-mcp-defs-u1-c-gh')).toBeNull();
  });

  it('works for the visit where the browser keeps no such store', async () => {
    idb.noOpen = true;
    await reload();
    SB.functions.invoke.mockResolvedValueOnce(answer);
    await McpBridge.discoverTools('c-gh');
    State.set('mcp_connections', [{ ...gh }]);
    expect(State.get('mcp_connections')[0].tool_definitions.get_me.description).toBe('Me');
  });
});
