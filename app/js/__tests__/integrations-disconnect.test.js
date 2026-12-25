/**
 * IntegrationsView disconnect tests
 * Locks the await-confirmed disconnect contract: a persisted MCP row is
 * dropped from State only after the DB delete resolves, so a silently-failed
 * write can't leave a revoked-looking integration live for the agents.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname_local = dirname(fileURLToPath(import.meta.url));

// ── Mock environment ──
const _store = {};
const mockLocalStorage = {
  getItem: (key) => _store[key] ?? null,
  setItem: (key, val) => { _store[key] = String(val); },
  removeItem: (key) => { delete _store[key]; },
  clear: () => { Object.keys(_store).forEach(k => delete _store[k]); },
  get length() { return Object.keys(_store).length; },
  key: (i) => Object.keys(_store)[i] ?? null,
};
Object.defineProperty(globalThis, 'localStorage', { value: mockLocalStorage, writable: true });

if (!globalThis.crypto) globalThis.crypto = {};
if (!globalThis.crypto.randomUUID) {
  globalThis.crypto.randomUUID = () => 'test-' + Math.random().toString(36).slice(2, 10);
}

// Mock State
globalThis.State = (() => {
  const _data = {};
  const _listeners = {};
  return {
    get: (key) => _data[key],
    set: (key, val) => { _data[key] = val; (_listeners[key] || []).forEach(fn => fn(val)); },
    on: (key, fn) => { _listeners[key] = _listeners[key] || []; _listeners[key].push(fn); },
    off: (key, fn) => { _listeners[key] = (_listeners[key] || []).filter(f => f !== fn); },
    _reset: () => { Object.keys(_data).forEach(k => delete _data[k]); Object.keys(_listeners).forEach(k => delete _listeners[k]); },
  };
})();

globalThis.Utils = { ...globalThis.Utils, plainError: (e, fallback) => (e && e.message) || fallback, esc: (s) => String(s == null ? '' : s), escAttr: (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;') };

// Mock SB — `create`/`remove` are controllable per test, and every call is
// recorded so tests can assert what hit the DB.
const DB_UUID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
let removeCalls = [];
let invokeCalls = [];
let invokeImpl;
let removeImpl = async () => {};
let createCalls = [];
let createImpl = async (row) => ({ ...row, id: DB_UUID });
let updateCalls = [];
let updateImpl = async (id, changes) => ({ id, name: 'Zapier', catalog_id: 'zapier', available_tools: [], ...changes });
let listCalls = 0;
let listImpl = async () => [];
globalThis.SB = {
  url: 'https://x.supabase.co', client: null, isReady: () => false, isOnline: () => true,
  db: () => ({
    list: async () => { listCalls++; return listImpl(); },
    create: async (row) => { createCalls.push(row); return createImpl(row); },
    update: async (id, changes) => { updateCalls.push({ id, changes }); return updateImpl(id, changes); },
    get: async () => null,
    remove: async (id) => { removeCalls.push(id); return removeImpl(id); },
  }),
  realtime: { subscribe: () => null, unsubscribe: () => {} },
  // A backend that knows no "disconnect": each row is deleted from here.
  functions: { invoke: async (name, opts) => { invokeCalls.push([name, opts.body]); return invokeImpl(); } },
};

globalThis.Router = { navigate: vi.fn(), path: () => '/security', on: () => {}, init: () => {}, replace: () => {} };
globalThis.Notify = { send: vi.fn(), init: () => {} };

// Controllable confirm()
let confirmReturn = true;
let confirmCalls = 0;
globalThis.confirm = () => { confirmCalls++; return confirmReturn; };
if (typeof window !== 'undefined') window.confirm = globalThis.confirm;

function loadScriptGlobal(relativePath) {
  const absPath = resolve(__dirname_local, '..', relativePath);
  let code = readFileSync(absPath, 'utf-8');
  code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
  eval(code);
}

loadScriptGlobal('views/integrations.js');

// Every shipped catalog entry is OAuth (redirects away) or Zapier, so the
// standard non-OAuth create branch is unreachable from the live catalog.
// Inject a synthetic api-key entry to exercise it.
IntegrationsView.MCP_CATALOG.push({
  id: 'teststd', name: 'Test Std', cat: 'other', auth: 'apikey',
  transport: 'json-rpc', tools: ['t1', 't2'], desc: 'Test standard connection',
});

const UUID = '3f1aa8c0-1234-4abc-89ab-0123456789ab';
const el = () => document.getElementById('test-el');
// The gateway disconnects once this is called.
const holdGateway = () => { let done; invokeImpl = () => new Promise((res) => { done = res; }); return () => done({ data: { ok: true }, error: null }); };
const seed = (rows) => State.set('mcp_connections', rows);
// A signed-in user whose connections have loaded (none yet). Tests that
// start from other rows call seed() after this.
const signIn = () => { State.set('user', { id: 'u1' }); if (!Array.isArray(State.get('mcp_connections'))) seed([]); };

function setupCustomForm(name, url, auth = 'none', transport = 'json-rpc') {
  document.body.innerHTML += `
    <div id="modal-add-mcp" class="open"></div>
    <form id="mcp-custom-form"></form>
    <div id="mcp-error"></div>
    <input id="mcp-name"><input id="mcp-url">
    <select id="mcp-transport"><option value="${transport}">${transport}</option></select>
    <select id="mcp-auth"><option value="${auth}">${auth}</option></select>`;
  document.getElementById('mcp-name').value = name;
  document.getElementById('mcp-url').value = url;
}

function setupZapierForm(url) {
  document.body.innerHTML += `
    <div id="modal-zapier" class="open"></div>
    <form id="zapier-form"></form>
    <div id="zapier-error"></div>
    <input id="zapier-url">`;
  document.getElementById('zapier-url').value = url;
}

beforeEach(() => {
  mockLocalStorage.clear();
  State._reset();
  document.body.innerHTML = '<div id="test-el"></div>';
  removeCalls = [];
  removeImpl = async () => {};
  invokeCalls = [];
  invokeImpl = async () => ({ data: null, error: new Error('Edge Function returned a non-2xx status code') });
  createCalls = [];
  createImpl = async (row) => ({ ...row, id: DB_UUID });
  updateCalls = [];
  updateImpl = async (id, changes) => ({ id, name: 'Zapier', catalog_id: 'zapier', available_tools: [], ...changes });
  confirmReturn = true;
  confirmCalls = 0;
  listCalls = 0;
  listImpl = async () => [];
  Notify.send.mockClear();
});

describe('IntegrationsView._isPersistedId', () => {
  it('is true for a row carrying its Supabase UUID', () => {
    expect(IntegrationsView._isPersistedId(UUID)).toBe(true);
  });

  it('is false for synthetic in-session ids and seed ids', () => {
    expect(IntegrationsView._isPersistedId('mc-1717430400000')).toBe(false);
    expect(IntegrationsView._isPersistedId('mc-gmail')).toBe(false);
  });

  it('is false for nullish / non-string ids', () => {
    expect(IntegrationsView._isPersistedId(null)).toBe(false);
    expect(IntegrationsView._isPersistedId(undefined)).toBe(false);
    expect(IntegrationsView._isPersistedId('')).toBe(false);
    expect(IntegrationsView._isPersistedId(123)).toBe(false);
  });
});

describe('IntegrationsView._disconnectMcp', () => {
  it('drops a persisted row only after the DB delete resolves', async () => {
    seed([{ id: UUID, name: 'Notion', catalog_id: 'notion', status: 'connected' }]);
    await IntegrationsView._disconnectMcp(UUID, 'notion');
    expect(removeCalls).toEqual([UUID]);
    expect(State.get('mcp_connections')).toEqual([]);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Notion disconnected' }));
  });

  it('keeps the row connected and warns when the DB delete fails', async () => {
    removeImpl = async () => { throw new Error('RLS denied'); };
    seed([{ id: UUID, name: 'Notion', catalog_id: 'notion', status: 'connected' }]);
    await IntegrationsView._disconnectMcp(UUID, 'notion');
    expect(removeCalls).toEqual([UUID]);
    expect(State.get('mcp_connections')).toHaveLength(1);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Disconnect failed', type: 'error' }));
  });

  it('drops a local-only (mc-) row without a DB delete', async () => {
    seed([{ id: 'mc-123', name: 'Custom', status: 'connected' }]);
    await IntegrationsView._disconnectMcp('mc-123');
    expect(removeCalls).toEqual([]);
    expect(invokeCalls).toEqual([]);
    expect(State.get('mcp_connections')).toEqual([]);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Custom disconnected' }));
  });

  it('ignores a second call while a delete is in flight', async () => {
    const release = holdGateway();
    seed([{ id: UUID, name: 'Notion', catalog_id: 'notion', status: 'connected' }]);
    const p1 = IntegrationsView._disconnectMcp(UUID, 'notion');
    await IntegrationsView._disconnectMcp(UUID, 'notion');
    expect(invokeCalls).toHaveLength(1);
    release();
    await p1;
    expect(State.get('mcp_connections')).toEqual([]);
  });

  const UUID2 = 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const UUID3 = 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const googleRows = () => [
    { id: UUID, name: 'Gmail', catalog_id: 'google-gmail', status: 'connected' },
    { id: UUID2, name: 'Calendar', catalog_id: 'google-calendar', status: 'connected' },
    { id: UUID3, name: 'Drive', catalog_id: 'google-drive', status: 'connected' },
    { id: 'dddddddd-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Notion', catalog_id: 'notion', status: 'connected' },
  ];

  it('removes every row behind a card in one go, and leaves other cards alone', async () => {
    seed(googleRows());
    await IntegrationsView._disconnectMcp(UUID, 'google');
    expect(removeCalls.slice().sort()).toEqual([UUID, UUID2, UUID3].sort());
    expect(State.get('mcp_connections').map(c => c.catalog_id)).toEqual(['notion']);
    expect(Notify.send).toHaveBeenCalledTimes(1);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Google Workspace disconnected' }));
  });

  it('has the gateway end the permission at the app too, once for all of a card', async () => {
    invokeImpl = async () => ({ data: { ok: true }, error: null });
    seed(googleRows());
    await IntegrationsView._disconnectMcp(UUID, 'google');
    expect(invokeCalls).toEqual([['mcp-gateway', { action: 'disconnect', connectionIds: [UUID, UUID2, UUID3] }]]);
    expect(removeCalls).toEqual([]);
    expect(State.get('mcp_connections').map(c => c.catalog_id)).toEqual(['notion']);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Google Workspace disconnected' }));
  });

  it('keeps the rows whose delete failed and says the card is still active', async () => {
    removeImpl = async (id) => { if (id === UUID2) throw new Error('boom'); };
    seed(googleRows());
    await IntegrationsView._disconnectMcp(UUID, 'google');
    expect(State.get('mcp_connections').map(c => c.catalog_id)).toEqual(['google-calendar', 'notion']);
    expect(Notify.send).toHaveBeenCalledTimes(1);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Disconnect failed', type: 'error' }));
  });
});

describe('IntegrationsView disconnect confirmation', () => {
  afterEach(() => { document.getElementById('disconnect-cancel')?.click(); });
  const open = () => !!document.getElementById('modal-disconnect');
  const cardBtn = (id) => [...el().querySelectorAll('button[data-catalog-id]')].find(b => b.dataset.catalogId === id);
  const mount = (rows) => {
    signIn();
    seed(rows || [{ id: UUID, name: 'Notion', catalog_id: 'notion', status: 'connected' }]);
    IntegrationsView.render(el());
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('asks in the page, naming the integration, and never with a browser dialog', () => {
    mount();
    cardBtn('notion').click();
    expect(open()).toBe(true);
    expect(document.getElementById('disconnect-title').textContent).toBe('Disconnect Notion?');
    expect(document.activeElement.id).toBe('disconnect-cancel');
    expect(confirmCalls).toBe(0);
    expect(removeCalls).toEqual([]);
  });

  it('changes nothing on Cancel, Escape, a click outside or leaving the page', () => {
    mount();
    const closers = [
      () => document.getElementById('disconnect-cancel').click(),
      () => { document.activeElement.blur(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); },
      () => document.getElementById('modal-disconnect').click(),
      () => window.dispatchEvent(new Event('hashchange')),
    ];
    for (const close of closers) {
      cardBtn('notion').click();
      expect(open()).toBe(true);
      close();
      expect(open()).toBe(false);
    }
    cardBtn('notion').click();
    document.getElementById('disconnect-cancel').click();
    expect(document.activeElement).toBe(cardBtn('notion'));
    expect(removeCalls).toEqual([]);
    expect(State.get('mcp_connections')).toHaveLength(1);
  });

  it('sits on the page body, above the sidebar, and is gone once the view is drawn again', () => {
    mount();
    cardBtn('notion').click();
    expect(document.getElementById('modal-disconnect').parentElement).toBe(document.body);
    IntegrationsView.render(el());
    expect(open()).toBe(false);
  });

  it('keeps Tab inside the dialog', () => {
    mount();
    cardBtn('notion').click();
    const tab = () => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    tab();
    expect(document.activeElement.id).toBe('disconnect-confirm');
    tab();
    expect(document.activeElement.id).toBe('disconnect-cancel');
    document.activeElement.blur();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement.id).toBe('disconnect-cancel');
  });

  it('leaves the keys of something opened on top alone', () => {
    mount();
    cardBtn('notion').click();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(open()).toBe(true);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(input);
  });

  it('keeps Escape to itself', () => {
    mount();
    cardBtn('notion').click();
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    document.removeEventListener('keydown', heard);
    expect(open()).toBe(false);
    expect(heard).not.toHaveBeenCalled();
  });

  it('does not ask again about a card that is already disconnecting', async () => {
    const release = holdGateway();
    mount();
    cardBtn('notion').click();
    document.getElementById('disconnect-confirm').click();
    expect(document.activeElement.id).toBe('disconnect-cancel');
    document.getElementById('disconnect-cancel').click();
    cardBtn('notion').click();
    expect(open()).toBe(false);
    release();
    await flush();
    expect(State.get('mcp_connections')).toEqual([]);
  });

  it('leaves another account alone when it signs in while a delete runs', async () => {
    const release = holdGateway();
    listImpl = () => new Promise(() => {});
    mount();
    const p = IntegrationsView._disconnectMcp(UUID, 'notion');
    const theirs = [{ id: 'eeeeeeee-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Notion', catalog_id: 'notion', status: 'connected' }];
    State.set('user', { id: 'u2' });
    State.set('mcp_connections', theirs);
    release();
    await p;
    expect(State.get('mcp_connections')).toBe(theirs);
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('disconnects on confirm, holds the button while it runs, then closes on the Connect button', async () => {
    const release = holdGateway();
    mount();
    cardBtn('notion').click();
    const confirmBtn = document.getElementById('disconnect-confirm');
    confirmBtn.click();
    confirmBtn.click();
    expect(confirmBtn.disabled).toBe(true);
    expect(invokeCalls).toHaveLength(1);
    expect(open()).toBe(true);
    release();
    await flush();
    expect(open()).toBe(false);
    expect(State.get('mcp_connections')).toEqual([]);
    expect(cardBtn('notion').classList.contains('mcp-connect-btn')).toBe(true);
    expect(document.activeElement).toBe(cardBtn('notion'));
  });

  it('disconnects all of Google from one confirmation', async () => {
    mount([
      { id: UUID, name: 'Gmail', catalog_id: 'google-gmail', status: 'connected' },
      { id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Calendar', catalog_id: 'google-calendar', status: 'connected' },
      { id: 'cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Drive', catalog_id: 'google-drive', status: 'connected' },
    ]);
    cardBtn('google').click();
    expect(document.getElementById('disconnect-title').textContent).toBe('Disconnect Google Workspace?');
    document.getElementById('disconnect-confirm').click();
    await flush();
    expect(removeCalls).toHaveLength(3);
    expect(State.get('mcp_connections')).toEqual([]);
    expect(cardBtn('google').classList.contains('mcp-connect-btn')).toBe(true);
  });

  it('asks to reconnect Google when any one of its services needs it', () => {
    mount([
      { id: UUID, name: 'Gmail', catalog_id: 'google-gmail', status: 'connected' },
      { id: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee', name: 'Calendar', catalog_id: 'google-calendar', status: 'error' },
    ]);
    expect(cardBtn('google').textContent.trim()).toBe('Reconnect');
  });

  it('opens ready to use again after a failed disconnect', async () => {
    removeImpl = async () => { throw new Error('boom'); };
    mount();
    cardBtn('notion').click();
    document.getElementById('disconnect-confirm').click();
    await flush();
    expect(open()).toBe(false);
    expect(State.get('mcp_connections')).toHaveLength(1);
    cardBtn('notion').click();
    const confirmBtn = document.getElementById('disconnect-confirm');
    expect(confirmBtn.disabled).toBe(false);
    expect(confirmBtn.textContent.trim()).toBe('Disconnect');
  });
});

describe('IntegrationsView._connectMcp (standard / persisted)', () => {
  it('seeds State from the returned DB row so the id is the real UUID', async () => {
    signIn();
    await IntegrationsView._connectMcp('teststd', el());
    const conns = State.get('mcp_connections');
    expect(conns).toHaveLength(1);
    expect(conns[0].id).toBe(DB_UUID);
    expect(IntegrationsView._isPersistedId(conns[0].id)).toBe(true);
    expect(createCalls[0]).toMatchObject({ catalog_id: 'teststd', name: 'Test Std', status: 'connected' });
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'MCP server connected' }));
  });

  it('adds nothing and warns when the insert fails', async () => {
    createImpl = async () => { throw new Error('insert failed'); };
    signIn();
    await IntegrationsView._connectMcp('teststd', el());
    expect(State.get('mcp_connections') || []).toHaveLength(0);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Connection failed', type: 'error' }));
  });

  it('keeps a local-only mc- row when signed out (no DB to persist to)', async () => {
    await IntegrationsView._connectMcp('teststd', el());
    const conns = State.get('mcp_connections');
    expect(conns).toHaveLength(1);
    expect(conns[0].id.startsWith('mc-')).toBe(true);
    expect(createCalls).toHaveLength(0);
  });

  it('ignores a re-entrant click while an insert is in flight', async () => {
    signIn();
    let release;
    createImpl = () => new Promise((res) => { release = res; });
    const p1 = IntegrationsView._connectMcp('teststd', el());
    const p2 = IntegrationsView._connectMcp('teststd', el());
    await p2;
    expect(createCalls).toHaveLength(1);
    release({ id: DB_UUID, name: 'Test Std', catalog_id: 'teststd', status: 'connected', available_tools: ['t1'] });
    await p1;
    expect(State.get('mcp_connections')).toHaveLength(1);
    expect(State.get('mcp_connections')[0].id).toBe(DB_UUID);
  });
});

describe('IntegrationsView._addCustomMcp', () => {
  const ev = { preventDefault() {} };

  it('seeds State from the returned DB row (real UUID, reconciled)', async () => {
    signIn();
    setupCustomForm('My MCP', 'https://x.example.com');
    await IntegrationsView._addCustomMcp(ev, el());
    const conns = State.get('mcp_connections');
    expect(conns).toHaveLength(1);
    expect(conns[0].id).toBe(DB_UUID);
    expect(IntegrationsView._isPersistedId(conns[0].id)).toBe(true);
    expect(createCalls[0]).toMatchObject({ name: 'My MCP', server_url: 'https://x.example.com', status: 'error' });
  });

  it('keeps the modal open with an error when the insert fails', async () => {
    createImpl = async () => { throw new Error('insert failed'); };
    signIn();
    setupCustomForm('My MCP', 'https://x.example.com');
    await IntegrationsView._addCustomMcp(ev, el());
    expect(State.get('mcp_connections') || []).toHaveLength(0);
    expect(document.getElementById('mcp-error').textContent).toMatch(/could not save/i);
  });

  it('validates name and url before any DB write', async () => {
    signIn();
    setupCustomForm('', '');
    await IntegrationsView._addCustomMcp(ev, el());
    expect(createCalls).toHaveLength(0);
    expect(document.getElementById('mcp-error').textContent).toMatch(/required/i);
  });
});

describe('IntegrationsView._connectZapier', () => {
  const ev = { preventDefault() {} };
  const ZURL = 'https://mcp.zapier.com/api/mcp/s/abc/sse';

  it('has a zapier catalog entry to build the connection from', () => {
    expect(IntegrationsView.MCP_CATALOG.find((m) => m.id === 'zapier')).toBeTruthy();
  });

  it('rejects a non-zapier url with no DB write', async () => {
    signIn();
    setupZapierForm('https://evil.example.com/');
    await IntegrationsView._connectZapier(ev, el());
    expect(createCalls).toHaveLength(0);
    expect(document.getElementById('zapier-error').textContent).toMatch(/mcp\.zapier\.com/);
  });

  it('seeds State from the returned row (real UUID) on a fresh connect', async () => {
    signIn();
    setupZapierForm(ZURL);
    await IntegrationsView._connectZapier(ev, el());
    const conns = State.get('mcp_connections');
    expect(conns).toHaveLength(1);
    expect(conns[0].id).toBe(DB_UUID);
    expect(createCalls[0]).toMatchObject({ catalog_id: 'zapier', server_url: ZURL });
  });

  it('reconciles an in-session mc- row to the persisted UUID on reconnect (no duplicate)', async () => {
    signIn();
    seed([{ id: 'mc-9', name: 'Zapier', catalog_id: 'zapier', server_url: 'https://mcp.zapier.com/old', status: 'connected' }]);
    setupZapierForm(ZURL);
    await IntegrationsView._connectZapier(ev, el());
    const conns = State.get('mcp_connections');
    expect(conns).toHaveLength(1);
    expect(conns[0].id).toBe(DB_UUID);
    expect(createCalls).toHaveLength(1);
  });

  it('updates an existing persisted row in place on reconnect', async () => {
    signIn();
    seed([{ id: UUID, name: 'Zapier', catalog_id: 'zapier', server_url: 'https://mcp.zapier.com/old', status: 'connected' }]);
    setupZapierForm(ZURL);
    await IntegrationsView._connectZapier(ev, el());
    const conns = State.get('mcp_connections');
    expect(conns).toHaveLength(1);
    expect(conns[0].id).toBe(UUID);
    expect(conns[0].server_url).toBe(ZURL);
    expect(updateCalls[0].id).toBe(UUID);
    expect(createCalls).toHaveLength(0);
  });

  it('leaves State unchanged and warns when the save fails', async () => {
    createImpl = async () => { throw new Error('insert failed'); };
    signIn();
    setupZapierForm(ZURL);
    await IntegrationsView._connectZapier(ev, el());
    expect(State.get('mcp_connections') || []).toHaveLength(0);
    expect(document.getElementById('zapier-error').textContent).toMatch(/could not save/i);
  });
});

describe('IntegrationsView MCP grid/list toggle', () => {
  it('switches view without throwing (handlers referenced an undefined `apis`)', () => {
    seed([]);
    IntegrationsView.render(el());
    const listBtn = document.getElementById('mcp-view-list');
    const gridBtn = document.getElementById('mcp-view-grid');
    const grid = el().querySelector('#intg-mcp-grid');
    expect(listBtn && gridBtn && grid).toBeTruthy();
    // Before the fix these handlers threw ReferenceError: apis is not defined.
    expect(() => listBtn.click()).not.toThrow();
    expect(grid.className).toContain('intg-list-container');
    expect(() => gridBtn.click()).not.toThrow();
    expect(grid.className).toContain('mcp-catalog-grid');
  });

  it('binds the delegated click listener once across re-renders', () => {
    seed([]);
    const node = el();
    IntegrationsView.render(node);
    IntegrationsView.render(node);
    IntegrationsView.render(node);
    // The once-guard sets a marker the first time only.
    expect(node.dataset.intgDelegated).toBe('1');
  });
});

describe('IntegrationsView cards follow the loaded connections', () => {
  const flush = () => new Promise(r => setTimeout(r, 0));
  const card = (name) => [...el().querySelectorAll('.mcp-catalog-card, .intg-list-row')]
    .find(c => c.querySelector('.mcp-catalog-name, .intg-list-name').textContent.trim().startsWith(name));
  const button = (name) => card(name).querySelector('button');
  const notion = { id: UUID, name: 'Notion', catalog_id: 'notion', status: 'connected', available_tools: ['search'] };

  it('holds every button until the signed-in user\'s rows arrive, then redraws', async () => {
    State.set('user', { id: 'u1' });
    let deliver;
    listImpl = () => new Promise(r => { deliver = r; });
    IntegrationsView.render(el());

    expect(State.get('mcp_connections')).toBeUndefined();
    expect(el().querySelector('.mcp-disconnect-btn, .mcp-connect-btn')).toBeNull();
    expect(button('Notion').disabled).toBe(true);
    expect(button('Notion').textContent).toBe('Loading…');
    expect(el().querySelector('.intg-stat-num').textContent).toBe('…');

    deliver([notion]);
    await flush();
    expect(button('Notion').classList.contains('mcp-disconnect-btn')).toBe(true);
    expect(button('Notion').dataset.connId).toBe(UUID);
    expect(button('Google Workspace').classList.contains('mcp-connect-btn')).toBe(true);
    expect(el().querySelector('.intg-stat-num').textContent).toBe('1');
  });

  it('never invents placeholder connections', async () => {
    State.set('user', { id: 'u1' });
    IntegrationsView.render(el());
    await flush();
    expect(State.get('mcp_connections')).toEqual([]);
    expect(el().querySelector('.mcp-disconnect-btn')).toBeNull();
    expect(button('Google Workspace').classList.contains('mcp-connect-btn')).toBe(true);
  });

  it('redraws when the boot fetch fills State after the first paint', () => {
    State.set('user', { id: 'u1' });
    listImpl = () => new Promise(() => {});
    IntegrationsView.render(el());
    State.set('mcp_connections', [notion]);
    expect(button('Notion').classList.contains('mcp-disconnect-btn')).toBe(true);
  });

  it('does not fetch again when the rows are already in State', () => {
    State.set('user', { id: 'u1' });
    seed([notion]);
    IntegrationsView.render(el());
    expect(listCalls).toBe(0);
    expect(button('Notion').classList.contains('mcp-disconnect-btn')).toBe(true);
  });

  it('offers Connect straight away when signed out', () => {
    IntegrationsView.render(el());
    expect(listCalls).toBe(0);
    expect(button('Notion').classList.contains('mcp-connect-btn')).toBe(true);
  });

  it('says so when the rows fail to load, and loads them on Try again', async () => {
    State.set('user', { id: 'u1' });
    listImpl = async () => { throw new Error('offline'); };
    IntegrationsView.render(el());
    await flush();
    const note = el().querySelector('.intg-load-error');
    expect(note.hidden).toBe(false);
    expect(button('Notion').disabled).toBe(true);
    expect(button('Notion').textContent).toBe('Unavailable');
    expect(State.get('mcp_connections')).toBeUndefined();

    listImpl = async () => [notion];
    el().querySelector('.intg-retry-btn').click();
    expect(button('Notion').textContent).toBe('Loading…');
    await flush();
    expect(note.hidden).toBe(true);
    expect(button('Notion').classList.contains('mcp-disconnect-btn')).toBe(true);
  });

  it('drops rows fetched for an account that has since signed out', async () => {
    State.set('user', { id: 'u1' });
    let deliver;
    listImpl = () => new Promise(r => { deliver = r; });
    IntegrationsView.render(el());
    State.set('user', null);
    deliver([notion]);
    await flush();
    expect(State.get('mcp_connections')).toBeUndefined();
    expect(button('Notion').classList.contains('mcp-connect-btn')).toBe(true);
  });

  it('loads the rows of a user who signs in while the view is open', async () => {
    IntegrationsView.render(el());
    listImpl = async () => [notion];
    State.set('user', { id: 'u2' });
    expect(button('Notion').textContent).toBe('Loading…');
    await flush();
    expect(button('Notion').classList.contains('mcp-disconnect-btn')).toBe(true);
  });

  it('drops rows fetched for one account once another has signed in', async () => {
    State.set('user', { id: 'u1' });
    const deliver = [];
    listImpl = () => new Promise(r => { deliver.push(r); });
    IntegrationsView.render(el());
    State.set('user', { id: 'u2' });
    expect(deliver.length).toBe(2);
    deliver[0]([notion]);
    await flush();
    expect(State.get('mcp_connections')).toBeUndefined();
    expect(button('Notion').textContent).toBe('Loading…');
    deliver[1]([]);
    await flush();
    expect(button('Notion').classList.contains('mcp-connect-btn')).toBe(true);
  });

  it('lets only the latest fetch answer', async () => {
    State.set('user', { id: 'u1' });
    const deliver = [];
    listImpl = () => { const p = new Promise((res, rej) => { deliver.push({ res, rej }); }); return p; };
    IntegrationsView.render(el());
    deliver[0].rej(new Error('offline'));
    await flush();
    el().querySelector('.intg-retry-btn').click();
    el().querySelector('.intg-retry-btn').click();
    expect(deliver.length).toBe(3);
    deliver[2].res([notion]);
    deliver[1].res([]);
    await flush();
    expect(State.get('mcp_connections')).toEqual([notion]);
  });

  it('does not fetch or redraw when the same user is set again', async () => {
    State.set('user', { id: 'u1' });
    seed([notion]);
    IntegrationsView.render(el());
    const before = button('Notion');
    State.set('user', { id: 'u1', is_admin: true });
    expect(listCalls).toBe(0);
    expect(button('Notion')).toBe(before);
  });

  it('refuses every change until the rows have loaded', async () => {
    State.set('user', { id: 'u1' });
    listImpl = async () => { throw new Error('offline'); };
    IntegrationsView.render(el());
    await flush();
    expect(document.getElementById('btn-add-custom-mcp').disabled).toBe(true);

    setupCustomForm('Mine', 'https://mcp.example.com');
    await IntegrationsView._addCustomMcp({ preventDefault() {} }, el());
    setupZapierForm('https://mcp.zapier.com/api/v1/connect?token=abc');
    await IntegrationsView._connectZapier({ preventDefault() {} }, el());
    await IntegrationsView._connectMcp('teststd', el());
    await IntegrationsView._disconnectMcp(UUID, el());
    expect(createCalls.length).toBe(0);
    expect(removeCalls.length).toBe(0);
    expect(confirmCalls).toBe(0);
    expect(State.get('mcp_connections')).toBeUndefined();
    expect(document.getElementById('mcp-error').textContent).toMatch(/still loading/);
    expect(document.getElementById('zapier-error').textContent).toMatch(/still loading/);
  });

  it('enables Add custom MCP once the rows arrive', async () => {
    State.set('user', { id: 'u1' });
    IntegrationsView.render(el());
    expect(document.getElementById('btn-add-custom-mcp').disabled).toBe(true);
    await flush();
    expect(document.getElementById('btn-add-custom-mcp').disabled).toBe(false);
  });

  it('keeps a change made here when an older fetch lands after it', async () => {
    State.set('user', { id: 'u1' });
    seed([notion]);
    IntegrationsView.render(el());
    let deliver;
    listImpl = () => new Promise(r => { deliver = r; });
    el().querySelector('.intg-retry-btn').click();
    await IntegrationsView._disconnectMcp(UUID, el());
    expect(State.get('mcp_connections')).toEqual([]);
    deliver([notion]);
    await flush();
    expect(State.get('mcp_connections')).toEqual([]);
    expect(button('Notion').classList.contains('mcp-connect-btn')).toBe(true);
  });

  it('keeps the search, the filter and the list view when a connection changes', () => {
    seed([notion]);
    IntegrationsView.render(el());
    document.getElementById('mcp-view-list').click();
    const search = document.getElementById('intg-mcp-search');
    search.value = 'notion';
    search.dispatchEvent(new Event('input'));
    expect(el().querySelectorAll('.intg-list-row').length).toBe(1);

    seed([]);
    expect(search.value).toBe('notion');
    expect(el().querySelector('#intg-mcp-grid').className).toContain('intg-list-container');
    expect(el().querySelectorAll('.intg-list-row').length).toBe(1);
    expect(button('Notion').classList.contains('mcp-connect-btn')).toBe(true);
  });

  it('reads the current connections after a search, not the ones from first paint', () => {
    seed([]);
    IntegrationsView.render(el());
    seed([notion]);
    const search = document.getElementById('intg-mcp-search');
    search.value = 'notion';
    search.dispatchEvent(new Event('input'));
    expect(button('Notion').classList.contains('mcp-disconnect-btn')).toBe(true);
  });

  it('fetches nothing for a user change once the view has left the page', () => {
    seed([]);
    const node = el();
    IntegrationsView.render(node);
    node.remove();
    State.set('mcp_connections', undefined);
    State.set('user', { id: 'u9' });
    expect(listCalls).toBe(0);
  });

  it('says so on return from a sign-in that could not be saved, in its own words', async () => {
    State.set('user', { id: 'u1' });
    seed([]);
    const before = window.location.hash;
    window.location.hash = '#/connections?google_oauth_error=write_failed%3Agoogle-drive';
    IntegrationsView.render(el());
    expect(Notify.send.mock.calls.map(c => c[0])).toEqual([{ title: 'Connection failed', message: 'Could not finish connecting Google Workspace, please try again.', type: 'error' }]);
    // Said once: drawn again, the page has it no more in its address.
    expect(window.location.hash).toBe('#/connections');
    window.location.hash = before;
  });

  it('says what to do when Google was given only some of its boxes, none, or a no', async () => {
    State.set('user', { id: 'u1' });
    listImpl = async () => [{ id: UUID, name: 'Google Calendar', catalog_id: 'google-calendar', status: 'connected' }];
    const ours = IntegrationsView;
    const back = async (query) => {
      loadScriptGlobal('views/integrations.js');
      seed([]);
      Notify.send.mockClear();
      window.location.hash = '#/connections?' + query;
      IntegrationsView.render(el());
      await flush();
      return Notify.send.mock.calls.map(c => c[0].message);
    };
    try {
      expect(await back('google_connected=true&google_missing=gmail,drive')).toEqual(['Connected without Gmail and Drive: their boxes were not ticked. To add them, disconnect Google Workspace and connect it again.']);
      expect(await back('google_connected=true&google_missing=<b>x</b>')).toEqual(['Your Google account is now linked.']);
      expect(await back('google_error=nothing_ticked')).toEqual(['No box was ticked on Google\'s page. Connect again and tick the ones La Forge may read.']);
      expect(await back('cf_browser_error=declined')).toEqual(['Signing in to Cloudflare Browser didn\'t finish. Connect it again when you\'re ready.']);
    } finally { globalThis.IntegrationsView = ours; window.location.hash = ''; }
  });

  it('fetches again on return from a provider sign-in and shows the new row', async () => {
    State.set('user', { id: 'u1' });
    seed([]);
    listImpl = async () => [notion];
    const before = window.location.hash;
    window.location.hash = '#/security?notion_connected=true';
    IntegrationsView.render(el());
    expect(listCalls).toBe(1);
    await flush();
    expect(button('Notion').classList.contains('mcp-disconnect-btn')).toBe(true);
    window.location.hash = before;
  });

  it('says a connector is connected when the account has it, not because the address says so', async () => {
    const back = async (service) => {
      // Each return is a page load: the view starts afresh.
      loadScriptGlobal('views/integrations.js');
      window.location.hash = `#/connections?${service}_connected=true`;
      Notify.send.mockClear();
      IntegrationsView.render(el());
      const soon = Notify.send.mock.calls.length;
      await flush();
      expect(window.location.hash).toBe('#/connections');
      return [soon, Notify.send.mock.calls.map(c => c[0].title)];
    };
    const ours = IntegrationsView;
    try {
      // Signed out, and signed in with nothing of the kind: a link anyone can write.
      expect(await back('google')).toEqual([0, []]);
      signIn();
      listImpl = async () => [{ id: UUID, name: 'Sentry', catalog_id: 'cf-builds', status: 'connected' }, { id: DB_UUID, name: 'Slack', catalog_id: 'slack', status: 'error' }];
      expect(await back('google')).toEqual([0, []]);
      expect(await back('slack')).toEqual([0, []]);
      expect(await back('cf_builds')).toEqual([0, ['Cloudflare Builds connected']]);
      // The rows were still to come.
      State.set('mcp_connections', undefined);
      expect(await back('cf_builds')).toEqual([0, ['Cloudflare Builds connected']]);
    } finally { globalThis.IntegrationsView = ours; window.location.hash = ''; }
  });

  it('stops redrawing a view that has left the page', () => {
    seed([]);
    const node = el();
    IntegrationsView.render(node);
    node.remove();
    expect(() => seed([notion])).not.toThrow();
    expect(node.querySelector('.mcp-disconnect-btn')).toBeNull();
  });
});

describe('IntegrationsView toolbar in the page header', () => {
  let slot;
  beforeEach(() => {
    slot = document.createElement('div');
    document.body.appendChild(slot);
    Router.headActions = () => slot;
  });
  afterEach(() => { delete Router.headActions; });

  it('draws the search, counts and grid/list switch in the header and keeps them working', () => {
    signIn();
    IntegrationsView.render(el());
    expect(el().querySelector('.intg-toolbar')).toBeNull();
    expect(slot.querySelector('#intg-mcp-search')).not.toBeNull();

    slot.querySelector('#mcp-view-list').click();
    expect(slot.querySelector('#mcp-view-list').classList.contains('active')).toBe(true);
    expect(slot.querySelector('#mcp-view-grid').classList.contains('active')).toBe(false);

    seed([{ id: UUID, catalog_id: 'teststd', name: 'Test Std', status: 'connected', available_tools: ['t1', 't2'] }]);
    expect(slot.querySelector('.integrations-stats').textContent).toMatch(/1\s*connected/);
  });
});

describe('IntegrationsView: choosing a connection\'s tools', () => {
  const GH = { id: UUID, name: 'GitHub', catalog_id: 'github', status: 'connected', available_tools: ['get_me', 'search_repositories', 'create_issue'],
    tool_definitions: { get_me: { description: 'Your profile' }, search_repositories: { description: 'Find repositories' }, create_issue: { description: 'Open an issue' } } };
  let saved;
  beforeEach(() => {
    saved = [];
    globalThis.McpBridge = {
      toolsOn: (c) => (Array.isArray(c.enabled_tools) ? c.available_tools.filter(n => c.enabled_tools.includes(n)) : c.available_tools),
      setEnabledTools: vi.fn(async (id, names) => { saved.push(names); State.set('mcp_connections', State.get('mcp_connections').map(c => (c.id === id ? { ...c, enabled_tools: names } : c))); return names; }),
      discoverTools: vi.fn(async () => []),
    };
    signIn();
    seed([GH]);
    IntegrationsView.render(el());
  });
  afterEach(() => { delete globalThis.McpBridge; document.querySelectorAll('.tool-pick-overlay').forEach(o => o.remove()); });

  const btn = () => el().querySelector('.mcp-tools-btn');
  const boxes = () => [...document.querySelectorAll('.tool-pick-overlay input[data-tool]')];

  it('closes with the page: it sits on <body> and would outlive it', () => {
    btn().click();
    expect(document.querySelector('.tool-pick-overlay')).not.toBeNull();
    IntegrationsView.destroy();
    expect(document.querySelector('.tool-pick-overlay')).toBeNull();
    // And its Escape listener went with it.
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    // Drawing the page again never leaves an old one open either.
    btn().click();
    IntegrationsView.render(el());
    expect(document.querySelector('.tool-pick-overlay')).toBeNull();
  });

  it('shows how many tools are on, and saves only those ticked', async () => {
    expect(btn().textContent).toBe('Tools · 3');
    btn().click();
    expect(boxes().map(b => [b.dataset.tool, b.checked])).toEqual([['get_me', true], ['search_repositories', true], ['create_issue', true]]);
    expect(document.querySelector('.tool-pick-overlay').textContent).toContain('Asks first');
    const issue = boxes()[2];
    issue.checked = false;
    issue.dispatchEvent(new Event('change', { bubbles: true }));
    expect(document.querySelector('.tool-pick-count').textContent).toBe('2 of 3 on.');
    document.querySelector('[data-pick="save"]').click();
    await new Promise(r => setTimeout(r, 0));
    expect(saved).toEqual([['get_me', 'search_repositories']]);
    expect(document.querySelector('.tool-pick-overlay')).toBeNull();
    expect(btn().textContent).toBe('Tools · 2 of 3');
    expect(el().querySelector('.mcp-tool-pill--off').textContent).toBe('create_issue (off)');
  });

  it('keeps the keyboard in the window, and gives it back to Tools after a save too', async () => {
    const tab = (from, shiftKey = false) => { from.focus(); from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })); return document.activeElement; };
    btn().focus();
    btn().click();
    const search = document.querySelector('.tool-pick-search');
    const save = document.querySelector('[data-pick="save"]');
    expect(document.activeElement).toBe(search);
    expect(tab(save)).toBe(search);
    expect(tab(search, true)).toBe(save);
    save.click();
    await new Promise(r => setTimeout(r, 0));
    // The cards were drawn again: it is a new button.
    expect(document.querySelector('.tool-pick-overlay')).toBeNull();
    expect(document.activeElement).toBe(btn());
    btn().click();
    document.querySelector('.tool-pick-overlay').click();
    expect(document.querySelector('.tool-pick-overlay')).toBeNull();
    expect(document.activeElement).toBe(btn());
  });

  it('names at most eight tools on a card, those on first, and counts the rest', () => {
    const names = Array.from({ length: 20 }, (_, i) => `tool_${i}`);
    seed([{ ...GH, available_tools: names, enabled_tools: ['tool_15', 'tool_3'] }]);
    const card = btn().closest('.mcp-catalog-card');
    const pills = [...card.querySelectorAll('.mcp-tool-pill')].map(p => p.textContent);
    expect(pills).toEqual(['tool_3', 'tool_15', 'tool_0 (off)', 'tool_1 (off)', 'tool_2 (off)', 'tool_4 (off)', 'tool_5 (off)', 'tool_6 (off)', 'and 12 more']);
    expect(card.querySelectorAll('.mcp-tool-pill--off')).toHaveLength(6);
    expect(btn().textContent).toBe('Tools · 2 of 20');
  });

  it('searches, ticks all or none of what shows, and saves all as no choice', async () => {
    seed([{ ...GH, enabled_tools: ['get_me'] }]);
    btn().click();
    const search = document.querySelector('.tool-pick-search');
    search.value = 'Repositor  search'; // each word on its own
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(boxes().map(b => b.dataset.tool)).toEqual(['search_repositories']);
    document.querySelector('[data-pick="all"]').click();
    search.value = '';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect(boxes().filter(b => b.checked).map(b => b.dataset.tool)).toEqual(['get_me', 'search_repositories']);
    document.querySelector('[data-pick="none"]').click();
    expect(document.querySelector('.tool-pick-count').textContent).toBe('None on: chats won\'t offer GitHub.');
    document.querySelector('[data-pick="all"]').click();
    document.querySelector('[data-pick="save"]').click();
    await new Promise(r => setTimeout(r, 0));
    expect(saved).toEqual([null]);
  });

  it('closes without saving on Cancel or Escape, and says why a save failed', async () => {
    btn().click();
    document.querySelector('[data-pick="cancel"]').click();
    expect(document.querySelector('.tool-pick-overlay')).toBeNull();
    btn().click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.tool-pick-overlay')).toBeNull();
    expect(saved).toEqual([]);
    McpBridge.setEnabledTools.mockRejectedValueOnce(new Error('Sign in again to choose tools.'));
    btn().click();
    document.querySelector('[data-pick="save"]').click();
    await new Promise(r => setTimeout(r, 0));
    const err = document.querySelector('.tool-pick-err');
    expect(err.hidden).toBe(false);
    expect(err.textContent).toBe('Sign in again to choose tools.');    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  // One sign-in with Google is three connections: Gmail, Calendar and Drive.
  const google = (over = {}) => [['Gmail', 'google-gmail', ['gmail_search', 'gmail_send']], ['Google Calendar', 'google-calendar', ['calendar_list']], ['Google Drive', 'google-drive', ['drive_read']]]
    .map(([name, catalog_id, available_tools], i) => ({ id: `${i + 1}`.repeat(8) + UUID.slice(8), name, catalog_id, status: 'connected', available_tools, tool_definitions: { [available_tools[0]]: { description: 'What it does' } }, ...over[catalog_id] }));

  it('shows Google as one connection, with the tools of all it stands for', () => {
    seed(google({ 'google-drive': { enabled_tools: [] } }));
    expect(btn().textContent).toBe('Tools · 3 of 4');
    expect([...btn().closest('.mcp-catalog-card').querySelectorAll('.mcp-tool-pill')].map(p => p.textContent)).toEqual(['gmail_search', 'gmail_send', 'calendar_list', 'drive_read (off)']);
    expect(el().querySelector('.integrations-stats').textContent).toBe('1 connected·4 tools');
    seed(google({ 'google-calendar': { status: 'error' }, 'google-drive': { status: 'error' } }));
    expect(el().querySelector('.mcp-reconnect-btn').textContent.trim()).toBe('Reconnect');
    expect(el().querySelector('.integrations-stats').textContent).toBe('0 connected·4 tools·1 to reconnect');
  });

  it('lists Google\'s tools by service, and keeps each service its own', async () => {
    const rows = google({ 'google-gmail': { enabled_tools: ['gmail_search'] } });
    seed(rows);
    btn().click();
    const list = document.querySelector('.tool-pick-list');
    expect(document.getElementById('tool-pick-title').textContent).toBe('Google Workspace tools');
    expect([...list.querySelectorAll('h4, input')].map(n => n.textContent || n.dataset.tool)).toEqual(['Gmail', 'gmail_search', 'gmail_send', 'Google Calendar', 'calendar_list', 'Google Drive', 'drive_read']);
    expect(boxes().map(b => b.checked)).toEqual([true, false, true, true]);
    // A search leaves out a service with nothing to show.
    const search = document.querySelector('.tool-pick-search');
    search.value = 'drive';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    expect([...list.querySelectorAll('h4')].map(n => n.textContent)).toEqual(['Google Drive']);
    document.querySelector('[data-pick="none"]').click();
    expect(document.querySelector('.tool-pick-count').textContent).toBe('2 of 4 on.');
    document.querySelector('[data-pick="save"]').click();
    await new Promise(r => setTimeout(r, 0));
    expect(McpBridge.setEnabledTools.mock.calls).toEqual([[rows[0].id, ['gmail_search']], [rows[1].id, null], [rows[2].id, []]]);
    expect(document.querySelector('.tool-pick-overlay')).toBeNull();
    expect(btn().textContent).toBe('Tools · 2 of 4');
  });

  it('asks a connection for its descriptions when it has none', async () => {
    seed([{ ...GH, tool_definitions: undefined }]);
    btn().click();
    expect(McpBridge.discoverTools).toHaveBeenCalledWith(UUID);
    expect(document.querySelector('.tool-pick-list').textContent).toContain('Loading descriptions…');
    await new Promise(r => setTimeout(r, 0));
    expect(document.querySelector('.tool-pick-list').textContent).not.toContain('Loading descriptions…');
  });

  it('ticks a tool found only now, unless the account has chosen its own', async () => {
    // The gateway's list is longer than the one saved at sign-in.
    McpBridge.discoverTools = vi.fn(async (id) => { State.set('mcp_connections', State.get('mcp_connections').map(c => (c.id === id ? { ...c, available_tools: [...c.available_tools, 'new_' + c.catalog_id] } : c))); });
    seed(google({ 'google-gmail': { tool_definitions: undefined }, 'google-drive': { tool_definitions: undefined, enabled_tools: ['drive_read'] } }));
    btn().click();
    expect(McpBridge.discoverTools).toHaveBeenCalledTimes(2);
    await new Promise(r => setTimeout(r, 0));
    expect(boxes().map(b => [b.dataset.tool, b.checked])).toEqual([['gmail_search', true], ['gmail_send', true], ['new_google-gmail', true], ['calendar_list', true], ['drive_read', true], ['new_google-drive', false]]);
  });
});
