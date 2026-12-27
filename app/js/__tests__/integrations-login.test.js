import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const { SB, State, Notify } = installViewMocks({ path: '/connections' });
beforeAll(() => loadModule('views/integrations.js'));

const setup = 'q'.repeat(43);
const accountId = 'ef'.repeat(16);
const ref = 'abcdefghijklmnopqrst';
const uuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeef';
const user = { id: 'alice' };
const expected = { setup, expectedUserId: user.id };
const login = 'test-only';
const list = vi.fn();
const post = vi.fn();
const tick = () => new Promise(resolve => setTimeout(resolve));
const response = (data, status = 200) => Response.json(data, { status });
const picker = () => document.querySelector('#modal-project-picker');
const account = () => document.querySelector('#picker-account');
const project = () => document.querySelector('#picker-project');
const confirm = () => picker().querySelector('button[type=submit]');
const error = () => picker().querySelector('[role=alert]').textContent;
const selected = (field, value) => {
  field.value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
};
let host;
function render(query = '') {
  history.replaceState(null, '', '#/connections' + (query && '?' + query));
  IntegrationsView.render(host);
}
const returned = (service = 'supabase') => render('service=' + service + '&setup=' + setup);

beforeEach(() => {
  vi.stubGlobal('fetch', post.mockReset().mockRejectedValue(new Error('Offline')));
  SB.auth = { getSession: vi.fn(async () => ({ user, access_token: login })) };
  list.mockReset().mockResolvedValue([]);
  SB.db = () => ({ list });
  State.set('user', user);
  State.set('mcp_connections', []);
  host = document.body.appendChild(document.createElement('div'));
});
afterEach(async () => {
  IntegrationsView.destroy();
  await tick();
  history.replaceState(null, '', '#/connections');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('provider sign-in', () => {
  it('leaves upcoming cards disabled and keeps Zapier manual setup a separate choice', async () => {
    render();
    expect(host.querySelectorAll('button[aria-label$=": coming soon"]:disabled')).toHaveLength(5);
    post.mockResolvedValueOnce(response({ code: 'not_configured' }, 503));
    host.querySelector('.mcp-connect-btn[data-catalog-id=zapier]').click();
    await tick();
    expect(Notify.send.mock.calls.at(-1)[0].message).toContain('Manual setup');
    expect(post).toHaveBeenCalledTimes(1);
    vi.stubGlobal('NiceDesktop', { connectorStart: vi.fn().mockRejectedValue({ code: 'ENOTCONFIGURED' }) });
    await IntegrationsView._connectMcp('zapier', host);
    expect(Notify.send.mock.calls.at(-1)[0].message).toContain('Manual setup');
    expect(host.querySelector('.modal-overlay.open')).toBeNull();
    expect(State.get('mcp_connections')).toEqual([]);
  });

  describe.each([
    ['supabase', 'Supabase', ref],
    ['cf-pages', 'Cloudflare Pages', 'test-site'],
  ])('%s staged login', (id, name, projectId) => {
    it.each([
      ['web', 'connect', 503],
      ['web', 'reconnect', 404],
      ['desktop', 'connect', 404],
      ['desktop', 'reconnect', 503],
    ])('opens the token form on %s %s when login is missing (%i)', async (platform, action, status) => {
      const existing = action === 'reconnect'
        ? [{ id: uuid, name: name + ' · ' + projectId, catalog_id: id, status: 'connected' }] : [];
      State.set('mcp_connections', existing);
      const connectorStart = vi.fn().mockRejectedValue(status === 404 ? { code: 'ESTART', status } : { code: 'ENOTCONFIGURED' });
      if (platform === 'desktop') vi.stubGlobal('NiceDesktop', { connectorStart });
      else post.mockResolvedValueOnce(response({ code: status === 503 ? 'not_configured' : 'NOT_FOUND' }, status));
      render();
      host.querySelector('.mcp-' + action + '-btn[data-catalog-id="' + id + '"]').click();
      await tick();
      if (platform === 'desktop') expect(connectorStart).toHaveBeenCalledExactlyOnceWith(id, login);
      expect(post).toHaveBeenCalledTimes(platform === 'web' ? 1 : 0);
      const form = host.querySelector('#project-connector-form');
      expect(form.querySelector('#project-login-note').textContent).toContain(name + ' sign-in isn’t available');
      expect(!!form.querySelector('#project-connector-account')).toBe(id === 'cf-pages');
      expect(form.querySelector('#project-connector-project').value).toBe(existing.length ? projectId : '');
      expect(form.querySelector('#project-connector-project').readOnly).toBe(!!existing.length);
      expect(form.querySelector('#project-connector-token').value).toBe('');
      expect(State.get('mcp_connections')).toEqual(existing);
      expect(Notify.send).not.toHaveBeenCalled();
      host.querySelector('#modal-project-connector .modal-close').click();
      expect(host.querySelector('#project-connector-form')).toBeNull();
      host.querySelector('.mcp-manual-btn[data-catalog-id="' + id + '"]').click();
      expect(host.querySelector('#project-connector-form')).not.toBeNull();
      expect(host.querySelector('#project-login-note')).toBeNull();
    });
  });

  it.each([401, 403, 429, 500, 503])('never asks for a token on a web or desktop failure (%i)', async status => {
    render();
    post.mockResolvedValueOnce(response({ error: 'untrusted message' }, status));
    await IntegrationsView._connectMcp('cf-pages', host);
    expect(host.querySelector('#project-connector-form')).toBeNull();
    vi.stubGlobal('NiceDesktop', { connectorStart: vi.fn().mockRejectedValue({ code: 'ESTART', status }) });
    await IntegrationsView._connectMcp('supabase', host);
    expect(host.querySelector('#project-connector-form')).toBeNull();
    expect(Notify.send).toHaveBeenCalledTimes(2);
    if (status === 503) {
      for (const [notice] of Notify.send.mock.calls) expect(notice.message).toMatch(/temporarily unavailable.*Try again/);
    }
  });

  it.each(['route', 'destroy', 'account', 'dialog'])('ignores late setup fallback after a change of %s', async change => {
    let finish;
    post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render();
    const pending = IntegrationsView._connectMcp('cf-pages', host);
    await tick();
    if (change === 'route') history.replaceState(null, '', '#/chat');
    if (change === 'destroy') IntegrationsView.destroy();
    if (change === 'account') State.set('user', { id: 'bob' });
    if (change === 'dialog') host.querySelector('.mcp-manual-btn[data-catalog-id=supabase]').click();
    const prior = host.querySelector('#project-connector-form');
    finish(response({ code: 'not_configured' }, 503));
    await pending;
    expect(host.querySelector('#project-connector-form')).toBe(prior);
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('does not fall back for a failed session lookup, network failure or cancelled provider login', async () => {
    render();
    await IntegrationsView._connectMcp('supabase', host);
    expect(host.querySelector('#project-connector-form')).toBeNull();
    render('cf_pages_error=declined');
    expect(host.querySelector('#project-connector-form')).toBeNull();
    const connectorStart = vi.fn().mockResolvedValue(false);
    vi.stubGlobal('NiceDesktop', { connectorStart });
    SB.auth.getSession.mockRejectedValueOnce({ status: 404 });
    await IntegrationsView._connectMcp('cf-pages', host);
    expect(connectorStart).not.toHaveBeenCalled();
    await IntegrationsView._connectMcp('supabase', host);
    await IntegrationsView.desktopConnected('supabase', null, true);
    expect(host.querySelector('#project-connector-form')).toBeNull();
  });

  it('refuses a stale session before starting, claiming or loading projects', async () => {
    SB.auth.getSession.mockResolvedValue({ user: { id: 'bob' }, access_token: login });
    await IntegrationsView._connectMcp('supabase', host);
    expect(Notify.send.mock.calls.at(-1)[0].message).toContain('Sign in to LaForge');
    const connectorStart = vi.fn();
    const connectorClaim = vi.fn();
    vi.stubGlobal('NiceDesktop', { connectorStart, connectorClaim });
    await IntegrationsView._connectMcp('supabase', host);
    await IntegrationsView.desktopConnected('supabase', 'c'.repeat(43));
    expect(connectorStart).not.toHaveBeenCalled();
    expect(connectorClaim).not.toHaveBeenCalled();
    returned();
    await tick();
    expect(error()).toContain('Sign in to LaForge');
    expect(post).not.toHaveBeenCalled();
  });

  it.each([['supabase', /exactly one Supabase project.*Manual setup/], ['cf-pages', /account read access.*Pages Edit/]])('explains missing %s permissions on web and desktop', async (id, pattern) => {
    render(id.replace('-', '_') + '_error=permission');
    expect(location.hash).toBe('#/connections');
    expect(Notify.send.mock.calls.at(-1)[0].message).toMatch(pattern);
    const connectorClaim = vi.fn().mockRejectedValue({ code: 'EACCESS' });
    vi.stubGlobal('NiceDesktop', { connectorClaim });
    Notify.send.mockClear();
    await IntegrationsView.desktopConnected(id, 'c'.repeat(43));
    expect(Notify.send.mock.calls.at(-1)[0].message).toMatch(pattern);
    expect(post).not.toHaveBeenCalled();
  });

  it('starts all active connectors via the desktop browser bridge', async () => {
    const connectorStart = vi.fn(async () => true);
    vi.stubGlobal('NiceDesktop', { connectorStart });
    render();
    for (const { id } of IntegrationsView.MCP_CATALOG.filter(c => !c.comingSoon)) {
      await IntegrationsView._connectMcp(id, host);
      expect(connectorStart).toHaveBeenLastCalledWith(id, login);
    }
    expect(connectorStart).toHaveBeenCalledTimes(22);
    expect(post).not.toHaveBeenCalled();
  });

  it('offers manual setup only where supported and keeps existing Zapier URLs until an explicit upgrade', async () => {
    const byUrl = { id: uuid, name: 'Zapier', catalog_id: 'zapier', auth_type: 'none', status: 'connected' };
    const manuals = () => [...host.querySelectorAll('.mcp-manual-btn')].map(b => b.dataset.catalogId);
    render();
    expect(manuals()).toEqual(['supabase', 'cf-pages', 'zapier']);
    State.set('mcp_connections', [byUrl]);
    expect(post).not.toHaveBeenCalled();
    host.querySelector('.mcp-reconnect-btn[data-catalog-id=zapier]').click();
    await tick();
    expect(post.mock.calls[0][0]).toMatch(/\/zapier-oauth\/start$/);
    expect(State.get('mcp_connections')).toEqual([byUrl]);
    State.set('mcp_connections', [{ ...byUrl, auth_type: 'oauth', status: 'error' }]);
    expect(manuals()).toEqual(['supabase', 'cf-pages']);
    await IntegrationsView._connectMcp('zapier', host, { manual: true });
    expect(host.querySelector('#modal-zapier.open')).toBeNull();
  });

  it('loads actions only after the server reports a connected OAuth Zapier row', async () => {
    const discoverTools = vi.fn(async () => []);
    vi.stubGlobal('McpBridge', { discoverTools });
    list.mockResolvedValue([{ id: uuid, auth_type: 'none', catalog_id: 'zapier', status: 'connected' }]);
    await IntegrationsView.desktopConnected('zapier');
    expect(discoverTools).not.toHaveBeenCalled();
    list.mockResolvedValue([{ id: uuid, auth_type: 'oauth', catalog_id: 'zapier', status: 'connected' }]);
    await IntegrationsView.desktopConnected('zapier');
    expect(discoverTools).toHaveBeenCalledExactlyOnceWith(uuid);
  });

  it('directs native users to the web when login cannot return to that app', async () => {
    vi.stubGlobal('NativeApp', { isApp: () => true });
    for (const id of ['supabase', 'cf-pages', 'zapier']) {
      await IntegrationsView._connectMcp(id, host);
      expect(Notify.send.mock.calls.at(-1)[0].title).toMatch(/on the web/);
    }
    expect(post).not.toHaveBeenCalled();
  });
});

describe('project selection', () => {
  it('scrubs the handle and sends only the selected Pages project after both choices and a confirmation', async () => {
    post.mockResolvedValueOnce(response({ accounts: [{ id: accountId, name: 'Fixture account' }] }))
      .mockResolvedValueOnce(response({ projects: [{ id: 'test-site', name: '<b>Fixture</b>' }] }))
      .mockResolvedValueOnce(response({ ok: true, connectionId: uuid }));
    list.mockResolvedValue([{ id: uuid, name: 'Cloudflare Pages · test-site', catalog_id: 'cf-pages', status: 'connected' }]);
    returned('cf-pages');
    expect(location.hash).toBe('#/connections');
    await tick();
    expect(account().value).toBe('');
    expect(account().textContent).toContain('Fixture account · …' + accountId.slice(-6));
    expect(account().textContent).not.toContain(accountId);
    expect(confirm().disabled).toBe(true);
    selected(account(), accountId);
    await tick();
    expect(project().value).toBe('');
    expect(project().querySelector('b')).toBeNull();
    expect(project().textContent).toContain('<b>Fixture</b>');
    expect(confirm().disabled).toBe(true);
    selected(project(), 'test-site');
    expect(post).toHaveBeenCalledTimes(2);
    expect(confirm().disabled).toBe(false);
    confirm().click();
    confirm().click();
    await tick();
    expect(picker()).toBeNull();
    expect(post.mock.calls.map(([url, init]) => [url.split('/').at(-1), JSON.parse(init.body)])).toEqual([
      ['projects', expected], ['projects', { ...expected, accountId }], ['select', { ...expected, accountId, project: 'test-site' }],
    ]);
    expect(list).toHaveBeenCalledExactlyOnceWith({ userId: user.id });
    expect(Notify.send.mock.calls.at(-1)[0].title).toBe('Cloudflare Pages connected');
    expect(JSON.stringify([document.body.innerHTML, localStorage, sessionStorage, Notify.send.mock.calls])).not.toContain(setup);
  });

  it('resumes after a stored session is restored and sends nothing for a signed-out visitor', async () => {
    State.set('user', null);
    const stored = vi.spyOn(Utils, 'hasAuthSession').mockReturnValue(false);
    returned();
    expect(Notify.send.mock.calls.at(-1)[0].title).toBe('Sign in required');
    stored.mockReturnValue(true);
    returned();
    expect(picker()).toBeNull();
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValueOnce(response({ projects: [{ id: ref, name: 'Data' }] }));
    State.set('user', user);
    await tick();
    expect(project().disabled).toBe(false);
    expect(post.mock.calls[0][0]).toMatch(/\/supabase-oauth\/projects$/);
  });

  it('keeps an existing Supabase project pinned on reconnect and cancels when closed', async () => {
    State.set('mcp_connections', [{ id: uuid, catalog_id: 'supabase', name: 'Supabase · ' + ref, status: 'connected' }]);
    post.mockResolvedValueOnce(response({ projects: [{ id: ref, name: 'Test' }, { id: 'x'.repeat(20), name: 'Other' }] }));
    returned();
    await tick();
    expect(project().textContent).not.toContain('Other');
    selected(project(), ref);
    expect(confirm().disabled).toBe(false);
    picker().querySelector('.modal-close').click();
    await tick();
    expect(picker()).toBeNull();
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][0]).toMatch(/\/supabase-oauth\/cancel$/);
    expect(JSON.parse(post.mock.calls[1][1].body)).toEqual(expected);
    expect(list).not.toHaveBeenCalled();
  });

  it('accepts desktop selection only after a successful claim and verifies the saved row', async () => {
    const claim = 'z'.repeat(43);
    const connectorClaim = vi.fn(async () => ({ setup }));
    vi.stubGlobal('NiceDesktop', { connectorClaim });
    post.mockResolvedValueOnce(response({ projects: [{ id: ref, name: 'Data' }] }))
      .mockResolvedValueOnce(response({ ok: true, connectionId: uuid }));
    await IntegrationsView.desktopConnected('supabase', claim);
    expect(connectorClaim).toHaveBeenCalledWith('supabase', claim, login);
    expect(post.mock.calls[0][0]).toBe('https://api.laforgeos.com/functions/v1/supabase-oauth/projects');
    expect(JSON.parse(post.mock.calls[0][1].body)).toEqual(expected);
    expect(account()).toBeNull();
    selected(project(), ref);
    confirm().click();
    await tick();
    expect(JSON.parse(post.mock.calls[1][1].body)).toEqual({ ...expected, project: ref });
    expect(Notify.send.mock.calls.at(-1)[0].title).toBe('Project saved');
  });

  it.each(['service=google&setup=' + setup, 'service=supabase&setup=short', 'service=cf-pages&setup=' + setup + '&setup=' + setup])('cleans but refuses invalid returns %s', query => {
    render(query);
    expect(location.hash).toBe('#/connections');
    expect(post).not.toHaveBeenCalled();
    expect(picker()).toBeNull();
  });

  it.each([[403, /denied/], [410, /expired/], [429, /Wait/], [503, /unavailable/]])('shows a safe error on HTTP %i', async (code, message) => {
    post.mockResolvedValueOnce(response({ error: setup }, code));
    returned();
    await tick();
    expect(error()).toMatch(message);
    expect(confirm().disabled).toBe(true);
    expect(picker().textContent).not.toContain(setup);
  });

  it.each(['network', 'refused'])('treats a select attempt as final even when %s fails', async reason => {
    post.mockResolvedValueOnce(response({ projects: [{ id: ref, name: 'Data' }] }));
    if (reason === 'refused') post.mockResolvedValueOnce(response({ error: setup }, 409));
    returned();
    await tick();
    selected(project(), ref);
    confirm().click();
    await tick();
    expect(error()).toMatch(/Check Connectors.*reconnect/);
    expect(error()).not.toContain(setup);
    expect(confirm().disabled).toBe(true);
    picker().querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    picker().querySelector('.modal-close').click();
    await tick();
    expect(post.mock.calls.map(([url]) => url.split('/').at(-1))).toEqual(['projects', 'select']);
    expect(list).not.toHaveBeenCalled();
  });

  it('closes the picker if the user changes while loading and ignores the old response', async () => {
    let finish;
    post.mockImplementationOnce(() => new Promise(yes => { finish = yes; }));
    returned();
    await tick();
    State.set('user', { id: 'bob' });
    finish(response({ projects: [{ id: ref, name: 'Private name' }] }));
    await tick();
    expect(picker()).toBeNull();
    expect(document.body.textContent).not.toContain('Private name');
    expect(post).toHaveBeenCalledTimes(1);
    expect(Notify.send).not.toHaveBeenCalled();
  });
});
