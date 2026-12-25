/**
 * Connectors: a custom MCP server.
 *
 * The page drew a card for each catalogue entry and nothing else, so a
 * server added with Add Custom MCP was saved and then shown nowhere: no
 * card, no Disconnect. It was also saved as "connected" with no tools and
 * nothing ever asked the server for them, so no chat could use it. And the
 * form offered API Key, OAuth and Bearer Token with no field for one.
 */

import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();

beforeAll(() => {
  loadModule('views/integrations.js');
});

const ID = '11111111-2222-4333-8444-555555555555';
const custom = (over = {}) => ({ id: ID, catalog_id: null, name: 'My Tools Server', server_url: 'https://mcp.example.com/sse?token=secret', status: 'connected', available_tools: [], ...over });
const flush = () => new Promise(r => setTimeout(r));

let el;
let discover;
let created;
beforeEach(() => {
  State._reset();
  el = document.createElement('div');
  document.body.innerHTML = '';
  document.body.append(el);
  created = [];
  mocks.SB.db = () => ({
    list: async () => [],
    create: async (row) => { created.push(row); return { ...row, id: ID }; },
    remove: async () => {},
  });
  // The gateway's answer: by default the server lists two tools, and
  // McpBridge puts them on the row as the real one does.
  discover = vi.fn(async (id) => {
    const tools = [{ name: 'lookup' }, { name: 'send_note' }];
    State.set('mcp_connections', State.get('mcp_connections').map(c => (c.id === id ? { ...c, available_tools: tools.map(t => t.name) } : c)));
    return tools;
  });
  globalThis.McpBridge = { discoverTools: discover, toolsOn: (c) => c.available_tools || [] };
});

const cardFor = (name) => [...el.querySelectorAll('.mcp-catalog-card, .intg-list-row')]
  .find(c => c.querySelector('.mcp-catalog-name, .intg-list-name')?.textContent.trim().startsWith(name));

function fillForm(name, url) {
  el.querySelector('#btn-add-custom-mcp').click();
  el.querySelector('#mcp-name').value = name;
  el.querySelector('#mcp-url').value = url;
  el.querySelector('#mcp-custom-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
}

describe('Connectors: a custom server has a card', () => {
  it('draws a card with Disconnect for a row that matches no catalogue entry', () => {
    State.set('mcp_connections', [custom()]);
    IntegrationsView.render(el);
    const card = cardFor('My Tools Server');
    expect(card).toBeTruthy();
    expect(el.querySelector('#intg-mcp-grid').contains(card)).toBe(true);
    expect(card.querySelector('.mcp-disconnect-btn').dataset.connId).toBe(ID);
    // The address shows the host only: the rest can carry an access token.
    expect(card.textContent).toContain('mcp.example.com');
    expect(card.textContent).not.toContain('secret');
  });

  it('draws it in the list view and keeps it through a search', () => {
    State.set('mcp_connections', [custom()]);
    IntegrationsView.render(el);
    el.querySelector('#mcp-view-list').click();
    expect(cardFor('My Tools Server').querySelector('.mcp-disconnect-btn').dataset.connId).toBe(ID);
    const search = el.querySelector('#intg-mcp-search');
    search.value = 'my tools';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    expect(cardFor('My Tools Server')).toBeTruthy();
    search.value = 'slack';
    search.dispatchEvent(new window.Event('input', { bubbles: true }));
    expect(cardFor('My Tools Server')).toBeFalsy();
  });

  it('does not run a name as markup', () => {
    State.set('mcp_connections', [custom({ name: '<img src=x onerror=alert(1)>' })]);
    IntegrationsView.render(el);
    expect(el.querySelector('#intg-mcp-grid img')).toBeNull();
    expect(el.querySelector('#intg-mcp-grid').textContent).toContain('<img src=x');
  });

  it('gives a catalogue row its own card and no second one', () => {
    State.set('mcp_connections', [{ id: ID, catalog_id: 'google-gmail', name: 'Gmail', status: 'connected', available_tools: ['gmail_search'] }]);
    IntegrationsView.render(el);
    expect(el.querySelectorAll('.mcp-disconnect-btn')).toHaveLength(1);
    expect(el.querySelector('[data-custom]')).toBeNull();
  });

  it('asks before disconnecting it, by its own name', () => {
    State.set('mcp_connections', [custom()]);
    IntegrationsView.render(el);
    cardFor('My Tools Server').querySelector('.mcp-disconnect-btn').click();
    expect(document.getElementById('disconnect-title').textContent).toBe('Disconnect My Tools Server?');
    document.getElementById('disconnect-cancel').click();
  });

  it('offers to ask a server with no tools for them again', async () => {
    State.set('user', { id: 'u1' });
    State.set('mcp_connections', [custom()]);
    IntegrationsView.render(el);
    const card = cardFor('My Tools Server');
    expect(card.textContent).toContain('No tools yet');
    card.querySelector('.mcp-discover-btn').click();
    await flush();
    expect(discover).toHaveBeenCalledWith(ID);
    expect(cardFor('My Tools Server').textContent).toContain('send_note');
    expect(cardFor('My Tools Server').querySelector('.mcp-discover-btn')).toBeNull();
  });
});

describe('Connectors: adding a custom server', () => {
  beforeEach(() => {
    State.set('user', { id: 'u1' });
    State.set('mcp_connections', []);
    IntegrationsView.render(el);
  });

  it('asks the server for its tools and says Connected once it has them', async () => {
    fillForm('My Tools Server', 'https://mcp.example.com');
    await flush();
    expect(discover).toHaveBeenCalledWith(ID);
    expect(State.get('mcp_connections')[0].available_tools).toEqual(['lookup', 'send_note']);
    expect(mocks.Notify.send).toHaveBeenCalledTimes(1);
    expect(mocks.Notify.send.mock.calls[0][0]).toMatchObject({ title: 'Custom MCP server connected', type: 'system' });
    expect(cardFor('My Tools Server').querySelector('.mcp-disconnect-btn')).toBeTruthy();
  });

  it('does not say Connected when the server could not be reached', async () => {
    discover.mockRejectedValueOnce(new Error('connect ECONNREFUSED'));
    fillForm('My Tools Server', 'https://mcp.example.com');
    await flush();
    const sent = mocks.Notify.send.mock.calls.map(c => c[0]);
    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe('error');
    expect(sent[0].title + ' ' + sent[0].message).not.toMatch(/connected/i);
    // It is saved, so it has a card to try again from or remove.
    const card = cardFor('My Tools Server');
    expect(card.querySelector('.mcp-discover-btn')).toBeTruthy();
    expect(card.querySelector('.mcp-disconnect-btn')).toBeTruthy();
  });

  it('says why the server could not be read', async () => {
    discover.mockRejectedValueOnce(Object.assign(new Error('MCP server returned 401: {"error":"invalid_token"}'), { reason: 'MCP server returned 401' }));
    fillForm('My Tools Server', 'https://mcp.example.com');
    await flush();
    expect(mocks.Notify.send.mock.calls[0][0].message).toContain('its tools could not be read (MCP server returned 401)');
  });

  it('does not say Connected when the server lists no tools', async () => {
    discover.mockResolvedValueOnce([]);
    fillForm('My Tools Server', 'https://mcp.example.com');
    await flush();
    const sent = mocks.Notify.send.mock.calls.map(c => c[0]);
    expect(sent).toHaveLength(1);
    expect(sent[0].type).toBe('error');
    expect(sent[0].title + ' ' + sent[0].message).not.toMatch(/is now connected/i);
  });

  it('still shows it as failed the next time the page is opened', async () => {
    // The gateway leaves the saved row alone when the server was only not
    // found, slow or down, so the row can't begin as connected.
    discover.mockRejectedValueOnce(new Error('MCP server URL: could not look up the address'));
    fillForm('My Tools Server', 'https://mpc.example.com');
    await flush();
    State.set('mcp_connections', [{ ...created[0], id: ID }]);
    IntegrationsView.render(el);
    expect(cardFor('My Tools Server').textContent).toContain('Could not be reached');
    expect(el.querySelector('.integrations-stats')?.textContent || '').toContain('0 connected');
  });

  it('shows a server that never answered as failed, until it answers', async () => {
    const connected = () => el.querySelector('.integrations-stats')?.textContent || '';
    discover.mockRejectedValueOnce(new Error('MCP server returned 400'));
    fillForm('My Tools Server', 'https://mcp.example.com');
    await flush();
    let card = cardFor('My Tools Server');
    expect(card.querySelector('.mcp-disconnect-btn').textContent.trim()).toBe('Disconnect');
    expect(card.querySelector('.dot-g')).toBeNull();
    expect(card.textContent).toContain('Could not be reached');
    expect(connected()).toBe('0 connected·0 tools·1 not reached');
    el.querySelector('#mcp-view-list').click();
    expect(cardFor('My Tools Server').textContent).toContain('Could not be reached');
    el.querySelector('#mcp-view-grid').click();
    // Asked again, and it answers.
    discover.mockImplementationOnce(async (id) => {
      State.set('mcp_connections', State.get('mcp_connections').map(c => (c.id === id ? { ...c, status: 'connected', available_tools: ['lookup'] } : c)));
      return [{ name: 'lookup' }];
    });
    cardFor('My Tools Server').querySelector('.mcp-discover-btn').click();
    await flush();
    card = cardFor('My Tools Server');
    expect(card.querySelector('.mcp-disconnect-btn').textContent.trim()).toBe('Connected');
    expect(card.textContent).not.toContain('Could not be reached');
    expect(connected()).toContain('1 connected');
  });

  it('offers no sign-in choice it has no field for, and no Stdio for a URL', async () => {
    expect(el.querySelector('#mcp-auth')).toBeNull();
    expect([...el.querySelectorAll('#mcp-transport option')].map(o => o.value)).toEqual(['streamable-http', 'sse']);
    fillForm('My Tools Server', 'https://mcp.example.com');
    await flush();
    expect(created[0]).toMatchObject({ auth_type: 'none', transport: 'streamable-http' });
  });
});

describe('Connectors: Find tools keeps the keyboard', () => {
  it('leaves the focus on the card while it asks and after', async () => {
    State.set('user', { id: 'u1' });
    State.set('mcp_connections', [custom()]);
    IntegrationsView.render(el);
    let answer;
    discover.mockImplementationOnce(() => new Promise(r => { answer = r; }));
    const find = cardFor('My Tools Server').querySelector('.mcp-discover-btn');
    find.focus();
    find.click();
    const asking = cardFor('My Tools Server').querySelector('.mcp-discover-btn');
    expect(asking.textContent).toBe('Asking…');
    expect(document.activeElement).toBe(asking);
    // A second press while it asks does not ask twice.
    asking.click();
    expect(discover).toHaveBeenCalledTimes(1);
    answer([]);
    await flush();
    const again = cardFor('My Tools Server').querySelector('.mcp-discover-btn');
    expect(again.textContent).toBe('Find tools');
    expect(document.activeElement).toBe(again);
  });

  // Signing in loads that account's saved servers in place of what is on
  // the page, and this one was never saved: it has to be added again.
  it('says a server added signed out is not saved, and to add it again after signing in', async () => {
    IntegrationsView.render(el);
    fillForm('My Tools Server', 'https://mcp.example.com/sse');
    await flush();
    expect(created).toHaveLength(0);
    expect(State.get('mcp_connections')[0].id.startsWith('mc-')).toBe(true);
    expect(mocks.Notify.send).toHaveBeenCalledTimes(1);
    const toast = mocks.Notify.send.mock.calls[0][0];
    expect(toast.title).toBe('My Tools Server is not saved');
    expect(toast.type).toBe('error');
    expect(toast.message).toBe('You are signed out, so it is only on this page. Sign in, then add it again to use it in chats.');
  });

  it('has no Find tools for a server added signed out', () => {
    State.set('mcp_connections', [custom({ id: 'mc-1700000000000' })]);
    IntegrationsView.render(el);
    const card = cardFor('My Tools Server');
    expect(card.querySelector('.mcp-discover-btn')).toBeNull();
    expect(card.querySelector('.mcp-disconnect-btn')).toBeTruthy();
  });
});

describe('Connectors: Zapier, by the address the user pastes', () => {
  const RIGHT = 'https://mcp.zapier.com/api/v1/connect?token=right';
  let updated;
  beforeEach(() => {
    updated = [];
    const db = mocks.SB.db();
    mocks.SB.db = () => ({ ...db, update: async (id, changes) => { updated.push(changes); return { ...State.get('mcp_connections').find(c => c.id === id), ...changes }; } });
    // As McpBridge does: the row is connected once the server has answered.
    discover = globalThis.McpBridge.discoverTools = vi.fn(async (id) => {
      const tools = [{ name: 'gmail_find_email' }];
      State.set('mcp_connections', State.get('mcp_connections').map(c => (c.id === id ? { ...c, available_tools: tools.map(t => t.name), status: 'connected' } : c)));
      return tools;
    });
    State.set('user', { id: 'u1' });
    State.set('mcp_connections', []);
    IntegrationsView.render(el);
    cardFor('Zapier').querySelector('.mcp-connect-btn').click();
  });
  const isOpen = () => el.querySelector('#modal-zapier').classList.contains('open');
  const submit = (url) => {
    el.querySelector('#zapier-url').value = url;
    el.querySelector('#zapier-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  };

  it('is connected only once Zapier has answered, with the tools it gave', async () => {
    let answer;
    const asked = discover.getMockImplementation();
    discover.mockImplementationOnce((id) => new Promise(r => { answer = () => r(asked(id)); }));
    submit(RIGHT);
    await flush();
    expect(created[0]).toMatchObject({ catalog_id: 'zapier', server_url: RIGHT, status: 'error', available_tools: [] });
    expect(el.querySelector('#zapier-form .auth-submit').textContent).toBe('Connecting…');
    expect(isOpen()).toBe(true);
    expect(mocks.Notify.send).not.toHaveBeenCalled();
    answer();
    await flush();
    expect(isOpen()).toBe(false);
    expect(mocks.Notify.send.mock.calls.map(c => c[0].title)).toEqual(['Zapier connected']);
    expect(cardFor('Zapier').textContent).toContain('Connected');
    expect(cardFor('Zapier').textContent).toContain('gmail_find_email');
  });

  it('says in the form that Zapier did not answer, and takes a corrected address', async () => {
    discover.mockRejectedValueOnce(Object.assign(new Error('MCP server returned 401: bad token'), { reason: 'MCP server returned 401' }));
    submit('https://mcp.zapier.com/api/v1/connect?token=wrnog');
    await flush();
    expect(isOpen()).toBe(true);
    expect(el.querySelector('#zapier-error').textContent).toBe('Zapier did not answer at this address (MCP server returned 401). Check it and try again.');
    expect(el.querySelector('#zapier-form .auth-submit').textContent).toBe('Connect Zapier');
    expect(mocks.Notify.send).not.toHaveBeenCalled();
    expect(cardFor('Zapier').textContent).toContain('Reconnect');

    submit(RIGHT);
    await flush();
    expect(updated).toEqual([{ server_url: RIGHT, auth_type: 'none', status: 'error' }]);
    expect(State.get('mcp_connections')).toMatchObject([{ server_url: RIGHT, status: 'connected' }]);
    expect(isOpen()).toBe(false);
  });

  it('says it in a notice when the form was shut meanwhile', async () => {
    let fail;
    discover.mockImplementationOnce(() => new Promise((_, no) => { fail = no; }));
    submit(RIGHT);
    await flush();
    el.querySelector('#close-zapier-modal').click();
    fail(new Error('timed out'));
    await flush();
    expect(mocks.Notify.send.mock.calls.map(c => [c[0].title, c[0].type])).toEqual([['Zapier is not connected', 'error']]);
  });
});

describe('Connectors: its two forms with the keyboard', () => {
  it('Escape shuts the form, which is empty the next time', () => {
    State.set('user', { id: 'u1' });
    State.set('mcp_connections', []);   // loaded, and none: the button waits for that
    IntegrationsView.render(el);
    const opener = el.querySelector('#btn-add-custom-mcp');
    opener.focus();
    opener.click();
    const win = el.querySelector('#modal-add-mcp');
    expect(win.querySelector('[role="dialog"]').contains(document.activeElement)).toBe(true);
    el.querySelector('#mcp-name').value = 'Half a name';
    el.querySelector('#mcp-error').textContent = 'Name and URL are required.';
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(win.classList.contains('open')).toBe(false);
    expect(document.activeElement).toBe(opener);
    opener.click();
    expect([el.querySelector('#mcp-name').value, el.querySelector('#mcp-error').textContent]).toEqual(['', '']);
    win.querySelector('.modal-close').click();
    expect(win.classList.contains('open')).toBe(false);
  });

  it('reads out why either form failed', () => {
    IntegrationsView.render(el);
    for (const [error, field] of [['#mcp-error', '#mcp-url'], ['#zapier-error', '#zapier-url']]) {
      expect(el.querySelector(error).getAttribute('role')).toBe('alert');
      expect(el.querySelector(field).getAttribute('aria-describedby')).toBe(error.slice(1));
    }
  });
});
