import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const { SB, State, Notify } = installViewMocks({ path: '/connections' });
beforeAll(() => loadModule('views/integrations.js'));

const uuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeef';
const accountId = 'ab'.repeat(16);
const fixtures = [
  { catalogId: 'supabase', name: 'Supabase', project: 'x'.repeat(20), token: 'sbp_fc' + 'fixture'.repeat(6), badge: 'R' },
  { catalogId: 'cf-pages', name: 'Cloudflare Pages', project: 'fixture-site', token: 'fake-pages-'.repeat(3), badge: 'R+W' },
];
const gateway = vi.fn();
const list = vi.fn();
const field = part => document.getElementById('project-connector-' + part);
const click = (catalogId, kind = 'connect') => document.querySelector(`.mcp-${kind}-btn[data-catalog-id="${catalogId}"]`).click();
const flush = () => new Promise(resolve => setTimeout(resolve));
const submit = () => field('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
function fill({ project, token }) {
  if (field('account')) field('account').value = accountId;
  field('project').value = project;
  field('token').value = token;
}
const saved = (f, status = 'connected') => ({
  id: uuid, catalog_id: f.catalogId, name: f.name + ' · ' + f.project, status,
  available_tools: IntegrationsView.MCP_CATALOG.find(c => c.id === f.catalogId).tools,
});
const success = { data: { ok: true, connectionId: uuid }, error: null };
let host;
beforeEach(() => {
  gateway.mockReset().mockResolvedValue(success);
  list.mockReset().mockResolvedValue([]);
  SB.functions = { invoke: gateway };
  SB.db = () => ({ list });
  State.set('user', { id: 'alice' });
  State.set('mcp_connections', []);
  host = document.createElement('div');
  document.body.appendChild(host);
  IntegrationsView.render(host);
});
afterEach(() => {
  IntegrationsView.destroy();
  vi.restoreAllMocks();
});

describe.each(fixtures)('$name project connection', f => {
  it('sends the credential only in the setup call and refreshes the redacted connection', async () => {
    list.mockResolvedValueOnce([saved(f)]);
    click(f.catalogId);
    expect(field('token').type).toBe('password');
    expect(field('token').autocomplete).toBe('off');
    expect(!!field('account')).toBe(f.catalogId === 'cf-pages');
    fill(f);
    submit();
    expect(field('token').value).toBe('');
    expect(field('form').querySelector('button').disabled).toBe(true);
    submit();
    await flush();
    expect(gateway).toHaveBeenCalledExactlyOnceWith('mcp-gateway', {
      body: { action: 'connect-project', catalogId: f.catalogId, project: f.project, token: f.token,
        expectedUserId: 'alice', ...(f.catalogId === 'cf-pages' ? { accountId } : {}) },
    });
    expect(list).toHaveBeenCalledWith({ userId: 'alice' });
    expect(State.get('mcp_connections')).toEqual([saved(f)]);
    expect(field('form')).toBeNull();
    expect(host.querySelector('.intg-project-name').textContent).toBe(f.project);
    expect(host.querySelector('.mcp-scope-badge').textContent).toBe(f.badge);
    expect(JSON.stringify([host.innerHTML, Notify.send.mock.calls, location.href, localStorage, sessionStorage])).not.toContain(f.token);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: f.name + ' connected' }));
  });

  it('requires a signed-in user instead of adding a synthetic connection', () => {
    State.set('user', null);
    click(f.catalogId);
    expect(field('form')).toBeNull();
    expect(gateway).not.toHaveBeenCalled();
    expect(State.get('mcp_connections')).toEqual([]);
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sign in required' }));
  });

  it('clears the password on cancel, account change and leaving the page', () => {
    for (const close of [
      () => document.querySelector('#modal-project-connector .modal-close').click(),
      () => window.dispatchEvent(new Event('pagehide')),
      () => State.set('user', { id: 'bob' }),
      () => IntegrationsView.destroy(),
    ]) {
      click(f.catalogId);
      expect(field('token').value).toBe('');
      fill(f);
      const token = field('token');
      close();
      expect(token.value).toBe('');
      expect(field('form')).toBeNull();
    }
    expect(gateway).not.toHaveBeenCalled();
  });

  it('can replace the token without deleting the project or resetting the tool selection', async () => {
    const current = { ...saved(f), enabled_tools: saved(f).available_tools.slice(0,1) };
    State.set('mcp_connections', [current]);
    list.mockResolvedValueOnce([current]);
    click(f.catalogId, 'reconnect');
    expect(field('project').readOnly).toBe(true);
    expect(field('token').value).toBe('');
    fill(f);
    submit();
    await flush();
    expect(gateway).toHaveBeenCalledTimes(1);
    expect(gateway.mock.calls[0][1].body.action).toBe('connect-project');
    expect(State.get('mcp_connections')).toEqual([current]);
  });

  it('reconnects the same project, then disconnects through the gateway', async () => {
    State.set('mcp_connections', [{ ...saved(f, 'error'), last_error: f.token }]);
    expect(host.innerHTML).not.toContain(f.token);
    click(f.catalogId, 'reconnect');
    expect(field('project').readOnly).toBe(true);
    expect(field('project').value).toBe(f.project);
    expect(field('token').value).toBe('');
    list.mockResolvedValueOnce([saved(f)]);
    fill(f);
    submit();
    await flush();
    expect(State.get('mcp_connections')).toEqual([saved(f)]);
    click(f.catalogId, 'disconnect');
    document.getElementById('disconnect-confirm').click();
    await flush();
    expect(gateway).toHaveBeenLastCalledWith('mcp-gateway', expect.objectContaining({ body: { action: 'disconnect', connectionIds: [uuid] } }));
    expect(State.get('mcp_connections')).toEqual([]);
    expect(Notify.send).toHaveBeenLastCalledWith(expect.objectContaining({ message: expect.stringMatching(/revoke/i) }));
  });
});

it('keeps the old account’s setup result out of a new account', async () => {
  const f = fixtures[0];
  click(f.catalogId);
  fill(f);
  submit();
  State.set('user', { id: 'bob' });
  await flush();
  expect(list).not.toHaveBeenCalled();
  expect(Notify.send).not.toHaveBeenCalled();
  expect(State.get('mcp_connections')).toEqual([]);
});

it.each([
  [0, 'project', 'https://example.test', /reference/],
  [0, 'token', 'sb_secret_' + 'fixture'.repeat(5), /scoped/],
  [0, 'token', 'sbp_' + 'unrestricted'.repeat(4), /scoped/],
  [1, 'account', 'abc', /account ID/],
  [1, 'project', '../other', /project name/],
  [1, 'project', 'a'.repeat(59), /project name/],
  [1, 'token', 'fixture with spaces'.repeat(2), /Cloudflare Pages API token/],
  [1, 'token', fixtures[0].token, /Cloudflare Pages API token/],
])('refuses invalid setup for provider %i field %s', async (i, part, value, expected) => {
  click(fixtures[i].catalogId);
  fill(fixtures[i]);
  field(part).value = value;
  submit();
  expect(field('token').value).toBe('');
  expect(field('error').textContent).toMatch(expected);
  expect(gateway).not.toHaveBeenCalled();
});

it.each([[400, /details/], [401, /Sign in/], [403, /permissions/], [404, /not found/], [409, /Disconnect/], [429, /Wait/], [503, /try again/], [504, /timed out/]])('explains %i without reflecting an upstream token', async (status, match) => {
  const f = fixtures[1];
  gateway.mockResolvedValueOnce({ error: { message: f.token, context: new Response(JSON.stringify({ error: f.token }), { status }) } });
  click(f.catalogId);
  fill(f);
  submit();
  await flush();
  expect(field('error').textContent).toMatch(match);
  expect(field('token').value).toBe('');
  expect(host.innerHTML).not.toContain(f.token);
  expect(field('form').querySelector('button').disabled).toBe(false);
  expect(list).not.toHaveBeenCalled();
});

it('makes no setup request while offline', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  click(fixtures[0].catalogId);
  fill(fixtures[0]);
  submit();
  expect(field('token').value).toBe('');
  expect(field('error').textContent).toMatch(/offline/);
  expect(gateway).not.toHaveBeenCalled();
});

it('only announces a connected project after reloading a verified row', async () => {
  list.mockRejectedValueOnce(new Error(fixtures[0].token));
  click(fixtures[0].catalogId);
  fill(fixtures[0]);
  submit();
  await flush();
  expect(Notify.send).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Project saved', message: expect.stringMatching(/Reload/) }));
  expect(State.get('mcp_connections')).toEqual([]);
});
