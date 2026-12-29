import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/app-data.js');
const files = { 'schema.sql': 'CREATE TABLE notes(title TEXT)', 'view.js': 'view', 'server.js': 'handler' };
const pkg = { name: { version: '1.0.0', files: { 'app.js': 'code' } } };
const scope = 'user/project/thread/reply';

beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => vi.unstubAllGlobals());

it('binds each database to the account, app and exact package contents without depending on file order', async () => {
  const id = await AppData.key(files, pkg, scope);
  const reversed = Object.fromEntries(Object.entries(files).reverse());
  expect(id).not.toContain('user');
  expect(await AppData.key(reversed, { name: { files: pkg.name.files, version: '1.0.0' } }, scope)).toBe(id);
  expect(await AppData.key(files, pkg, 'another account')).not.toBe(id);
  expect(await AppData.key({ ...files, 'view.js': 'other' }, pkg, scope)).not.toBe(id);
  const changed = { name: { version: '1.0.0', files: { 'app.js': 'different' } } };
  expect(await AppData.key(files, changed, scope)).not.toBe(id);
  expect(await AppData.key(files, undefined, scope)).toBe(await AppData.key(files, {}, scope));
});

it('rejects unmatched source, empty scopes or malformed reset keys before opening storage', async () => {
  const open = vi.fn();
  vi.stubGlobal('indexedDB', { open });
  await expect(AppData.key(files, pkg, '')).rejects.toThrow('owner');
  await expect(AppData.attach(await AppData.key(files, pkg, scope), files, {})).rejects.toThrow('different version');
  await expect(AppData.clear('missing')).rejects.toThrow('Invalid database key');
  const original = await AppData.key(files, pkg, scope);
  await expect(AppData.move(original, original)).rejects.toThrow('between app versions');
  await expect(AppData.move(original, await AppData.key(files, {}, 'new owner'))).rejects.toThrow('between app versions');
  expect(open).not.toHaveBeenCalled();
});

it('fails closed on blocked IndexedDB and surfaces an actionable storage error', async () => {
  const id = await AppData.key(files, pkg, scope);
  vi.stubGlobal('indexedDB', { open: () => { throw new Error('storage blocked'); } });
  await expect(AppData.attach(id, files, pkg)).rejects.toThrow('storage is unavailable');
  await expect(AppData.clear(id)).rejects.toThrow('storage is unavailable');
});
