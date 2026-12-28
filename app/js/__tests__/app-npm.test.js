import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { tar } from './helpers/npm-archive.js';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/app-npm.js');

// Real checksums, gzip and ustar records. No network or third-party code.
const name = '@example/accent', version = '1.2.3';
const manifest = dependencies => ({ 'package.json': JSON.stringify({ dependencies }) });
const files = manifest({ [name]: version });
const archive = 'https://registry.npmjs.org/@example/accent/-/accent-1.2.3.tgz';
const integrity = bytes => 'sha512-' + createHash('sha512').update(bytes).digest('base64');
const meta = {
  name, version, type: 'module', scripts: { postinstall: 'never execute' },
  exports: { '.': { browser: './src/browser.mjs', default: './index.js' } },
};
const contents = [
  ['package.json', JSON.stringify(meta)],
  ['LICENSE.md', 'Example license'],
  ['index.js', 'throw Error("non-browser entry");'],
  ['src/browser.mjs', 'export { accent } from "./accent.js";'],
  ['src/accent.js', 'export const accent = "é";'],
];

function registry(raw = tar(contents), overrides = {}) {
  const bytes = gzipSync(raw);
  const metadata = { name, version, dist: { integrity: integrity(bytes), tarball: archive, ...overrides } };
  fetch.mockResolvedValueOnce(Response.json(metadata)).mockResolvedValueOnce(new Response(bytes));
  return metadata;
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('crypto', webcrypto);
});
afterEach(() => vi.unstubAllGlobals());

describe('AppNpm', () => {
  it('does not fetch for apps without dependencies or aborted runs', async () => {
    expect(await AppNpm.install({})).toEqual({});
    expect(await AppNpm.install(manifest({}))).toEqual({});
    const controller = new AbortController();
    controller.abort();
    await expect(AppNpm.install(files, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('only accepts small exact manifests before touching the registry', async () => {
    const rejected = [
      { 'package.json': 'not JSON' }, { 'package.json': '{"dependencies":{},"scripts":{"install":"never"}}' },
      ...['latest','^8.0.0','1.2.3/xxx','1.2.3?other','file:../project','https://example.org'].map(v => manifest({ pkg: v })),
      ...['__proto__','constructor','../test','https://example.org','@acme/one/two','x%2ffoo','x?name','dayjs'].map(k => manifest({ [k]: version })),
      manifest({ a: version, b: version, c: version, d: version, e: version }),
    ];
    for (const bad of rejected) await expect(AppNpm.install(bad)).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('pins, verifies and unpacks a scoped browser entry and helpers without running scripts', async () => {
    const metadata = registry();
    const result = await AppNpm.install(files);
    expect(fetch.mock.calls.map(c => c[0])).toEqual(['https://registry.npmjs.org/@example%2Faccent/1.2.3', archive]);
    for (const [, options] of fetch.mock.calls) expect(options).toMatchObject({
      credentials: 'omit', mode: 'cors', redirect: 'error', referrerPolicy: 'no-referrer',
    });
    expect(result).toEqual({ [name]: {
      version, integrity: metadata.dist.integrity, entry: 'src/browser.mjs',
      files: Object.fromEntries(contents.slice(2)), license: 'Example license',
    } });
    expect(AppNpm.validate(files, JSON.parse(JSON.stringify(result)))).toEqual(result);
    for (const patch of [
      { version: '2.0.0' }, { entry: '../root.js' }, { integrity: 'none' }, { bogus: true },
      { files: { ...result[name].files, '../escape.js': 'x' } },
      { files: { ...result[name].files, 'large.js': 'é'.repeat(85000) } },
    ]) expect(() => AppNpm.validate(files, { [name]: { ...result[name], ...patch } })).toThrow();
    expect(() => AppNpm.validate({}, result)).toThrow();
    expect(() => AppNpm.validate(files, {})).toThrow();
  });

  it('rejects altered downloads and never follows a package-provided URL', async () => {
    registry(undefined, { tarball: 'https://example.org/elsewhere.tgz' });
    await expect(AppNpm.install(files)).rejects.toThrow('registry metadata');
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockReset();
    registry(undefined, { integrity: integrity(Buffer.from('other bytes')) });
    await expect(AppNpm.install(files)).rejects.toThrow('integrity check failed');
  });

  it('rejects links, traversal, damaged records and conflicting duplicate paths', async () => {
    const damaged = tar(contents);
    damaged[15] ^= 1;
    for (const raw of [damaged, tar([...contents, ['../outside', 'x']]), tar([...contents, ['link.js', '', '2']]),
      tar([...contents, ['src/accent.js', 'duplicate']]), tar(contents).subarray(0, 520)]) {
      registry(raw);
      await expect(AppNpm.install(files)).rejects.toThrow('Invalid npm archive');
    }
  });

  it('bounds downloads as well as decompressed bytes', async () => {
    fetch.mockResolvedValueOnce(new Response(Buffer.alloc(256 * 1024 + 1)));
    await expect(AppNpm.install(files)).rejects.toThrow('size limit');
    registry(Buffer.alloc(2 * 1024 * 1024 + 1));
    await expect(AppNpm.install(files)).rejects.toThrow('size limit');
  });
});
