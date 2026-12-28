import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { webcrypto, createHash } from 'node:crypto';
import { loadModule } from './helpers/view-harness.js';

for (const name of ['program-check', 'app-assets', 'app-npm', 'app-check', 'app-publish']) loadModule('lib/' + name + '.js');

const files = {
  'schema.sql': 'CREATE TABLE notes(title TEXT);',
  'server.js': 'export async function handle(action, fields, db) { return db.all("SELECT * FROM notes"); }',
  'view.js': 'export function render() { return "<h1>Notes</h1>"; }',
};
const destination = { project: 'fixture-site', accountId: 'c'.repeat(32), ticket: 'one-use-ticket' };
const connection = {
  id: 'connection', status: 'connected', catalog_id: 'cf-pages',
  available_tools: ['cf_pages_deploy', 'cf_pages_status'],
};
const deployed = {
  project: destination.project, deploymentId: 'face-b00c', environment: 'preview',
  status: 'success', live: true, url: 'https://face.fixture-site.pages.dev',
};
const pending = { ...deployed, status: 'accepted', live: false };
const result = data => ({ data: { result: JSON.stringify(data) } });
const bodies = () => SB.functions.invoke.mock.calls.map(([, { body }]) => body);
const submits = () => bodies().filter(body => body.tool === 'cf_pages_deploy');

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('fetch', vi.fn(async url => new Response(url.includes('app-frame') ? 'frame' : 'launcher')));
  vi.stubGlobal('Confirm', { ask: vi.fn(async () => true) });
  vi.stubGlobal('SB', { functions: { invoke: vi.fn(async (name, { body }) => {
    if (name !== 'mcp-gateway') throw new Error('Unexpected backend call');
    if (body.action === 'prepare-deployment') return { data: destination };
    if (body.tool === 'cf_pages_deploy') return result({ ...pending, environment: body.input.environment });
    if (body.tool === 'cf_pages_status') return result({ ...deployed, environment: submits()[0].input.environment });
    throw new Error('Unexpected tool');
  }) } });
  State.set('user', { id: 'tester' });
  State.set('mcp_connections', [connection]);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it('packages only app sources and installed modules, outside the trusted host scripts', async () => {
  const project = { ...files, 'view.js': 'export function render(){return "</script><h1>private demonstration</h1>"}' };
  const site = await AppPublish.bundle({
    files: project, checks: ['private checks'], requirements: 'private user prompt', data: 'unsaved database',
  });
  expect(site.map(f => f.path)).toEqual(['index.html', 'public/app-launch.js', 'public/app-frame.html', 'project.json']);
  const [index, launch, frame, content] = site.map(f => f.content);
  expect(index).toContain("script-src 'self'");
  expect(index).toContain("default-src 'none'");
  expect(index).not.toContain('private demonstration');
  expect([launch, frame]).toEqual(['launcher', 'frame']);
  expect(JSON.parse(content)).toEqual({ files: project, packages: {} });
  for (const [path, name] of [['app-launch.js', 'launch'], ['app-frame.html', 'frame']]) {
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/public/' + path + '?v=' + AppAssets[name + 'Version']),
      expect.objectContaining({ credentials: 'omit', integrity: 'sha256-' + AppAssets.integrity[name] }));
  }
  expect(SB.functions.invoke).not.toHaveBeenCalled();
});

it('blocks credentials in app files before review or bundling', async () => {
  const project = { ...files, 'server.js': 'const api_key = "fixture-private-value";' };
  await expect(AppPublish.publish({ files: project })).rejects.toThrow(/credential/);
  expect(fetch).not.toHaveBeenCalled();
  expect(SB.functions.invoke).not.toHaveBeenCalled();
});

it('fails closed on missing or oversized runtime assets', async () => {
  fetch.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(AppPublish.publish({ files })).rejects.toThrow(/launcher/);
  fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(AppPublish.publish({ files })).rejects.toThrow(/launcher/);
  fetch.mockResolvedValueOnce(new Response('é'.repeat(262144)));
  await expect(AppPublish.publish({ files })).rejects.toThrow(/512 KiB/);
  expect(SB.functions.invoke).not.toHaveBeenCalled();
});

it.each(['preview', 'production'])('reviews and submits exactly one %s snapshot, then reads status', async environment => {
  const source = { ...files };
  const publication = AppPublish.publish({ files: source, ...(environment === 'production' ? { environment } : {}) });
  source['view.js'] = 'edit during preparation';
  const receipt = await publication;
  expect(receipt).toEqual({ ...deployed, environment });
  expect(Object.isFrozen(receipt)).toBe(true);
  expect(Confirm.ask).toHaveBeenCalledOnce();
  const review = Confirm.ask.mock.calls[0][0];
  const input = { environment, files: review.files };
  expect(JSON.parse(input.files.at(-1).content)).toEqual({ files, packages: {} });
  expect(review.message).toContain(destination.accountId);
  expect(review.message).toContain(destination.project);
  expect(review.confirm).toBe(environment === 'preview' ? 'Publish preview' : 'Replace live site');
  const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  expect(bodies()).toEqual([
    { action: 'prepare-deployment', connectionId: connection.id, expectedUserId: 'tester', digest },
    { action: 'invoke', connectionId: connection.id, expectedUserId: 'tester', ticket: destination.ticket, tool: 'cf_pages_deploy', input },
    { action: 'invoke', connectionId: connection.id, tool: 'cf_pages_status', input: { deploymentId: deployed.deploymentId } },
  ]);
  expect(JSON.stringify([receipt, review])).not.toContain(destination.ticket);
  expect(McpBridge.getToolIds()).toEqual([]);
});

it('rejects ambiguous destinations and missing status or deployment permissions', async () => {
  for (const connections of [[], [connection, { ...connection, id: 'other' }], [{ ...connection, status: 'error' }],
    [{ ...connection, enabled_tools: ['cf_pages_deploy'] }], [{ ...connection, enabled_tools: ['cf_pages_status'] }]]) {
    State.set('mcp_connections', connections);
    await expect(AppPublish.publish({ files })).rejects.toThrow(/Cloudflare Pages/);
  }
  expect(SB.functions.invoke).not.toHaveBeenCalled();
});

it.each(['deny','disconnected','signed out','changed chat','aborted'])('transmits only a digest on %s', async reason => {
  const controller = new AbortController();
  let active = true;
  Confirm.ask.mockImplementationOnce(async () => {
    if (reason === 'disconnected') State.set('mcp_connections', []);
    if (reason === 'signed out') State.set('user', null);
    if (reason === 'changed chat') active = false;
    if (reason === 'aborted') controller.abort();
    return reason !== 'deny';
  });
  const attempt = AppPublish.publish({ files, signal: controller.signal, active: () => active });
  if (reason === 'deny') expect(await attempt).toBeNull();
  else await expect(attempt).rejects.toThrow();
  expect(bodies().map(b => b.action)).toEqual(['prepare-deployment']);
  expect(JSON.stringify(bodies())).not.toContain('server.js');
});

it('does not retry an ambiguous write', async () => {
  SB.functions.invoke.mockResolvedValueOnce({ data: destination }).mockRejectedValueOnce(new Error('Submission timeout'));
  await expect(AppPublish.publish({ files })).rejects.toThrow(/timeout/);
  expect(submits()).toHaveLength(1);
});

it('polls the status tool alone and exposes a read-only follow-up after a delayed deployment', async () => {
  vi.useFakeTimers();
  SB.functions.invoke.mockResolvedValueOnce({ data: destination }).mockResolvedValueOnce(result(pending));
  for (let i = 0; i < 5; ++i) SB.functions.invoke.mockResolvedValueOnce(result(pending));
  const publishing = AppPublish.publish({ files });
  await vi.waitFor(() => expect(bodies().some(b => b.tool === 'cf_pages_status')).toBe(true));
  await vi.runAllTimersAsync();
  const receipt = await publishing;
  expect(receipt).toEqual({ ...pending, url: null });
  await expect(AppPublish.status({ ...receipt })).rejects.toThrow(/session/);
  expect(await AppPublish.status(receipt)).toEqual(deployed);
  expect(submits()).toHaveLength(1);
  expect(Confirm.ask).toHaveBeenCalledOnce();
  State.set('user', { id: 'other' });
  await expect(AppPublish.status(receipt)).rejects.toMatchObject({ name: 'AbortError' });
});

it.each([{ deploymentId:'another' }, { environment:'production' }, { project:'other' }])('refuses a status for another deployment %o', async mismatch => {
  SB.functions.invoke.mockResolvedValueOnce({ data: destination }).mockResolvedValueOnce(result(deployed))
    .mockResolvedValueOnce(result({ ...deployed, ...mismatch }));
  const receipt = await AppPublish.publish({ files });
  expect(receipt).toEqual({ ...deployed, url: null, live: false, status: 'unknown' });
  expect(await AppPublish.status(receipt)).toEqual(deployed);
  expect(submits()).toHaveLength(1);
});

it.each(['javascript:alert(1)', 'https://not.pages.dev/review', 'https://a.b.pages.dev.invalid/',
         'https://a.b.pages.dev/?private', 'http://a.b.pages.dev/'])('withholds invalid link %s', async url => {
  SB.functions.invoke.mockResolvedValueOnce({ data: destination }).mockResolvedValueOnce(result(pending))
    .mockResolvedValueOnce(result({ ...deployed, url }));
  expect(await AppPublish.publish({ files })).toEqual({ ...deployed, url: null });
});

it('prevents other connector tools and unreviewed deployment through the dedicated bridge', async () => {
  for (const tool of ['cf_pages_project', 'other', 'cf_pages_deploy'])
    await expect(McpBridge.invokePages(connection.id, tool, {}, () => true)).rejects.toThrow();
  expect(SB.functions.invoke).not.toHaveBeenCalled();
});
