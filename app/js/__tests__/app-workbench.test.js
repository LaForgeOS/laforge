import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { crc32 } from 'node:zlib';
import { loadModule } from './helpers/view-harness.js';

for (const lib of ['program-check', 'app-assets', 'app-check', 'app-workbench']) loadModule('lib/' + lib + '.js');

const files = {
  'schema.sql': 'CREATE TABLE notes (title TEXT);',
  'server.js': 'export function handle() { return []; }',
  'view.js': 'export function render() { return "<p>Hello</p>"; }',
  'lib/greet.js': 'export const hello = "✦ café";',
};
const checks = [{ action: 'add', fields: { title: 'Orchid' }, text: 'Orchid', sql: 'SELECT title FROM notes', rows: [{ title: 'Orchid' }] }];
const show = options => AppWorkbench.open({ files, checks, title: 'Notes', passed: true, ...options });
const view = selector => document.querySelector('.nc-workbench ' + selector);
const click = selector => view(selector).click();
const edit = text => {
  view('textarea').value = text;
  view('textarea').dispatchEvent(new Event('input'));
};
const select = name => {
  view('.aw-files select').value = name;
  view('.aw-files select').dispatchEvent(new Event('change'));
};
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  vi.stubGlobal('AppRunner', { open: vi.fn(async () => ({ close: vi.fn() })) });
});
afterEach(() => {
  AppWorkbench.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('previews only on open and keeps edits separate from the chat and running app', async () => {
  expect(AppRunner.open).not.toHaveBeenCalled();
  const onRevise = vi.fn(() => true);
  show({ onRevise });
  await tick();
  const [snapshot, { signal, mount }] = AppRunner.open.mock.calls[0];
  expect(mount).toBe(view('.aw-mount'));
  expect(view('.aw-status').textContent).toContain('1 check passed');
  edit('edited view');
  expect(view('.aw-status').textContent).not.toContain('passed');
  select('checks.json');
  expect(view('textarea').readOnly).toBe(true);
  expect(JSON.parse(view('textarea').value)).toEqual(checks);
  select('server.js');
  edit('edited server');
  select('view.js');
  expect(view('textarea').value).toBe('edited view');
  expect(snapshot).toEqual(files);
  expect(AppRunner.open).toHaveBeenCalledTimes(1);
  click('.aw-reset');
  expect(signal.aborted).toBe(true);
  expect(AppRunner.open.mock.calls[1][0]).toEqual(files);
  click('.aw-apply');
  const edited = { ...files, 'view.js': 'edited view', 'server.js': 'edited server' };
  expect(AppRunner.open.mock.calls[2][0]).toEqual(edited);
  expect(view('.aw-status').textContent).not.toContain('passed');
  expect(onRevise).not.toHaveBeenCalled();
  click('.aw-revise');
  expect(onRevise).toHaveBeenCalledWith(edited);
  expect(AppRunner.open.mock.calls[2][1].signal.aborted).toBe(true);
  expect(document.querySelector('.nc-workbench')).toBeNull();
});

it('keeps deployment gated behind successful fresh checks on unchanged files', async () => {
  vi.stubGlobal('AppPublish', { publish: vi.fn() });
  const recheck = vi.spyOn(AppCheck, 'recheck').mockRejectedValue(new Error('Save check failed'));
  show({ passed: false });
  expect(view('.aw-deploy').disabled).toBe(true);
  show();
  await tick();
  click('.aw-deploy');
  expect(view('.aw-target select').value).toBe('preview');
  click('.aw-review');
  await tick();
  expect(recheck).toHaveBeenCalledOnce();
  expect(view('.aw-result').textContent).toBe('Save check failed');
  expect(AppPublish.publish).not.toHaveBeenCalled();
  edit('changed');
  expect(view('.aw-publish').hidden).toBe(true);
  expect(view('.aw-deploy').disabled).toBe(true);
});

const screenshots = {
  desktop: 'data:image/png;base64,iVBORw0KGgoA', mobile: 'data:image/png;base64,iVBORw0KGgoB',
  label: 'initial view',
};

it('compares the draft on demand without updating the running app, sharing captures or approving publication', async () => {
  const onRevise = vi.fn();
  const recheck = vi.spyOn(AppCheck, 'recheck').mockImplementation(async (_, __, ___, opts) => opts.onVisual(screenshots));
  show({ onRevise });
  await tick();
  expect(recheck).not.toHaveBeenCalled();
  edit('edited view');
  click('.aw-compare');
  await tick();
  const [source, actions, installed, opts] = recheck.mock.calls[0];
  expect(source).toEqual({ ...files, 'view.js': 'edited view' });
  expect(actions).toEqual(checks);
  expect(installed).toEqual({});
  expect(opts.active()).toBe(true);
  expect(opts.storageKey).toBeUndefined();
  expect(view('.aw-layouts [role="status"]').textContent).toContain('initial view');
  expect(view('.aw-shots img').src).toBe(screenshots.desktop);
  const phone = view('.aw-shots button:last-child');
  phone.click();
  expect(view('.aw-detail img').src).toBe(screenshots.mobile);
  expect(document.activeElement).toBe(view('.aw-detail'));
  view('.aw-layouts').dispatchEvent(new Event('cancel', { cancelable:true }));
  expect(document.activeElement).toBe(phone);
  expect(view('.aw-detail img')).toBeNull();
  click('.aw-layouts .aw-close');
  expect(opts.signal.aborted).toBe(true);
  expect(view('.aw-layouts')).toBeNull();
  expect(document.activeElement).toBe(view('.aw-compare'));
  expect(view('.aw-deploy').disabled).toBe(true);
  expect(AppRunner.open).toHaveBeenCalledOnce();
  expect(onRevise).not.toHaveBeenCalled();
});

it('clears stale comparisons and ignores callbacks from cancelled runs', async () => {
  let finish;
  const recheck = vi.spyOn(AppCheck, 'recheck').mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockImplementationOnce(async (_, __, ___, opts) => opts.onVisual(screenshots));
  show();
  click('.aw-compare');
  const opts = recheck.mock.calls[0][3];
  click('.aw-layouts .aw-close');
  expect(opts.signal.aborted).toBe(true);
  opts.onVisual(screenshots);
  finish();
  await tick();
  expect(view('.aw-layouts')).toBeNull();
  click('.aw-compare');
  await tick();
  expect(view('.aw-shots img')).toBeTruthy();
  edit('new edit');
  expect(view('.aw-layouts')).toBeNull();
  expect(recheck.mock.calls[1][3].signal.aborted).toBe(true);
});

it('presents the failing screenshot pair when the layout check identifies an exact view', async () => {
  const message = 'Mobile control overlaps. Use Check & fix to repair this app.';
  vi.spyOn(AppCheck, 'recheck').mockImplementation(async (_, __, ___, opts) => {
    opts.onVisual({ ...screenshots, label: 'After add', error: true });
    throw new Error(message);
  });
  show({ passed: false });
  click('.aw-compare');
  await tick();
  expect(view('.aw-layouts [role="status"]').textContent).toBe('After add · ' + message);
  expect(view('.aw-shots').hidden).toBe(false);
  expect(view('.aw-shots img').src).toBe(screenshots.desktop);
  expect(view('.aw-deploy').disabled).toBe(true);
});

it('shows failures as text and never presents an unverified comparison or remote image', async () => {
  const message = 'FAIL  Visual · <img src=x> overlaps';
  vi.spyOn(AppCheck, 'recheck')
    .mockImplementationOnce(async (_, __, ___, opts) => { opts.onVisual(screenshots); throw new Error(message); })
    .mockImplementationOnce(async (_, __, ___, opts) => opts.onVisual({ ...screenshots, desktop: 'https://example.org/a.png' }));
  show();
  click('.aw-compare');
  await tick();
  expect(view('.aw-layouts [role="status"]').textContent).toBe(message);
  expect(view('.aw-shots').hidden).toBe(true);
  expect(view('img')).toBeNull();
  click('.aw-layouts .aw-close');
  click('.aw-compare');
  await tick();
  expect(view('.aw-layouts [role="status"]').textContent).toContain('Could not display');
  expect(view('img')).toBeNull();
  show({ checks: [] });
  expect(view('.aw-compare').hidden).toBe(true);
});

it('checks a pending deployment without sending the snapshot twice', async () => {
  const pending = { project:'sample', environment:'preview', status:'pending', deploymentId:'one' };
  const url = 'https://one.sample.pages.dev';
  vi.stubGlobal('AppPublish', {
    publish: vi.fn().mockResolvedValue(pending),
    status: vi.fn().mockResolvedValue({ ...pending, status:'success', live:true, url }),
  });
  vi.spyOn(AppCheck, 'recheck').mockResolvedValue();
  show();
  await tick();
  click('.aw-deploy');
  click('.aw-review');
  click('.aw-review');
  await tick();
  expect(view('.aw-review').disabled).toBe(true);
  expect(view('.aw-site').hidden).toBe(true);
  click('.aw-check-status');
  await tick();
  expect(AppPublish.publish).toHaveBeenCalledOnce();
  expect(AppPublish.status).toHaveBeenCalledOnce();
  expect(view('.aw-site').href).toBe(url + '/');
});

it('retains edits on draft conflict and asks before discarding them', () => {
  show({ onRevise: () => false });
  edit('changed');
  click('.aw-revise');
  expect(view('.aw-hint').textContent).toContain('draft');
  click('.aw-close');
  expect(view('.aw-confirm').hidden).toBe(false);
  click('.aw-keep');
  expect(view('textarea').value).toBe('changed');
  click('.aw-close');
  click('.aw-discard');
  expect(document.querySelector('.nc-workbench')).toBeNull();
});

it('rejects unsafe archive paths before mounting or running any code', () => {
  for (const name of ['../escape.js', 'lib/../../bad.js', '/file.js', 'x\\y.js', 'SERVER.js', 'con.js', '<img>.js']) {
    expect(() => show({ files: { ...files, [name]: 'test' } })).toThrow();
  }
  expect(AppRunner.open).not.toHaveBeenCalled();
});

it('shows runtime errors and source as inert text and allows a fresh preview', async () => {
  const bad = '</textarea><img src=x onerror=alert(1)>';
  AppRunner.open.mockRejectedValueOnce(new Error(bad));
  show({ title: bad, files: { ...files, 'view.js': bad } });
  await tick();
  expect(view('img')).toBeNull();
  expect(view('h2').textContent).toBe(bad);
  expect(view('textarea').value).toBe(bad);
  expect(view('.aw-error').textContent).toBe(bad);
  click('.aw-reset');
  await tick();
  expect(view('.aw-error').hidden).toBe(true);
});

it('closes a late boot without changing the next workbench', async () => {
  let resolve;
  AppRunner.open.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  show();
  show({ title: 'Second app', passed: false });
  const close = vi.fn();
  resolve({ close });
  await tick();
  expect(close).toHaveBeenCalledOnce();
  expect(view('h2').textContent).toBe('Second app');
  expect(view('.aw-status').textContent).not.toContain('passed');
});

// Walk the ZIP directory as an extractor would. Check the offsets and
// use Node's independent CRC implementation on every UTF-8 file.
async function entries(blob) {
  const buffer = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsArrayBuffer(blob);
  });
  const data = new DataView(buffer), end = buffer.byteLength - 22;
  const u32 = at => data.getUint32(at, true), u16 = at => data.getUint16(at, true);
  const text = new TextDecoder(), result = {};
  expect(u32(end)).toBe(0x06054b50);
  let record = u32(end + 16);
  expect(record + u32(end + 12)).toBe(end);
  for (let i = 0; i < u16(end + 10); i++) {
    expect(u32(record)).toBe(0x02014b50);
    const size = u32(record + 24), n = u16(record + 28), start = u32(record + 42);
    const name = text.decode(new Uint8Array(buffer, record + 46, n));
    expect(u32(start)).toBe(0x04034b50);
    expect(text.decode(new Uint8Array(buffer, start + 30, n))).toBe(name);
    const bytes = new Uint8Array(buffer, start + 30 + n, size);
    expect(crc32(bytes)).toBe(u32(record + 16));
    result[name] = text.decode(bytes);
    record += 46 + n;
  }
  expect(record).toBe(end);
  return result;
}

it('downloads a complete ZIP including unapplied edits, checks, versions and the reimportable draft', async () => {
  const save = vi.spyOn(Utils, 'saveFile').mockResolvedValue(true);
  show();
  edit('export function render() { return "🪴"; }');
  click('.aw-download');
  expect(save).toHaveBeenCalledOnce();
  const [name, blob] = save.mock.calls[0];
  expect(name).toBe('laforge-app.zip');
  expect(blob.type).toBe('application/zip');
  const archive = await entries(blob);
  const edited = { ...files, 'view.js': view('textarea').value };
  expect(archive).toMatchObject(edited);
  expect(JSON.parse(archive['checks.json'])).toEqual(checks);
  expect(JSON.parse(archive['dependencies.json'])).toEqual({ ...AppAssets.versions, 'sql.js': AppAssets.sqlite });
  expect(archive['project.md']).toBe(AppCheck.draft(edited, checks));
  expect(archive['README.txt']).toContain('project.md');
});
