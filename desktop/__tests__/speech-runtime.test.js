// @vitest-environment node
/**
 * desktop/scripts/speech-runtime.js: Transformers.js, which the desktop app
 * hears speech with, comes from npm rather than git. Pinned here:
 *   - the file is taken out of the package's tarball, and only when the
 *     package matches npm's SHA-512 and the file its own SHA-256,
 *   - a file already in place and right is not fetched again; a wrong one is,
 *   - it runs after `npm install` in desktop/ and before the app is packed,
 *     and git does not keep the file.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import { createHash } from 'crypto';
import { gzipSync } from 'zlib';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const runtime = require('../scripts/speech-runtime.js');
const PINNED = { ...runtime.PACKAGE, ...runtime.FILE };

// A tar archive (ustar) of the given files.
function tar(files) {
  const blocks = [];
  for (const [name, body] of Object.entries(files)) {
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write(body.length.toString(8).padStart(11, '0') + '\0', 124);
    head.write('0', 156);
    head.write('ustar\0', 257);
    blocks.push(head, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}
const JS = Buffer.from('export const pipeline = 1;\n');
const pin = (tgz, file = JS) => {
  runtime.PACKAGE.integrity = 'sha512-' + createHash('sha512').update(tgz).digest('base64');
  runtime.FILE.sha256 = createHash('sha256').update(file).digest('hex');
};

let dir, dest, fetched;
const fetchOf = (tgz) => async (url) => { fetched.push(url); return { ok: true, arrayBuffer: async () => tgz.buffer.slice(tgz.byteOffset, tgz.byteOffset + tgz.length) }; };
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'speech-runtime-')); dest = path.join(dir, 'vendor', 'transformers.min.js'); fetched = []; });
afterEach(() => { Object.assign(runtime.PACKAGE, { tarball: PINNED.tarball, integrity: PINNED.integrity }); Object.assign(runtime.FILE, { entry: PINNED.entry, sha256: PINNED.sha256 }); fs.rmSync(dir, { recursive: true, force: true }); });

describe('the speech runtime', () => {
  it('is pinned to one npm release, by its integrity and the file\'s checksum', () => {
    expect(PINNED.tarball).toBe('https://registry.npmjs.org/@huggingface/transformers/-/transformers-4.3.2.tgz');
    expect(PINNED.integrity).toMatch(/^sha512-[A-Za-z0-9+/]{86}==$/);
    expect(PINNED.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(runtime.DEST.split(path.sep).slice(-4).join('/')).toBe('app/vendor/transformers-4.3.2/transformers.min.js');
  });

  it('takes the file out of the package and puts it in place', async () => {
    const tgz = gzipSync(tar({ 'package/package.json': Buffer.from('{}'), [PINNED.entry]: JS }));
    pin(tgz);
    await runtime.ensure({ dest, fetchImpl: fetchOf(tgz) });
    expect(fs.readFileSync(dest)).toEqual(JS);
    expect(fetched).toEqual([PINNED.tarball]);
    // There and right: not fetched again.
    await runtime.ensure({ dest, fetchImpl: fetchOf(tgz) });
    expect(fetched).toHaveLength(1);
    // There and wrong: fetched again.
    fs.writeFileSync(dest, 'tampered');
    await runtime.ensure({ dest, fetchImpl: fetchOf(tgz) });
    expect(fetched).toHaveLength(2);
    expect(fs.readFileSync(dest)).toEqual(JS);
  });

  it('refuses a package that does not match npm\'s integrity, and writes nothing', async () => {
    const tgz = gzipSync(tar({ [PINNED.entry]: JS }));
    pin(tgz);
    const other = gzipSync(tar({ [PINNED.entry]: Buffer.from('evil();') }));
    await expect(runtime.ensure({ dest, fetchImpl: fetchOf(other) })).rejects.toThrow(/integrity/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('refuses a file that does not match its checksum, or a package without it', async () => {
    const tgz = gzipSync(tar({ [PINNED.entry]: JS }));
    pin(tgz, Buffer.from('something else'));
    await expect(runtime.ensure({ dest, fetchImpl: fetchOf(tgz) })).rejects.toThrow(/checksum/);
    const empty = gzipSync(tar({ 'package/README.md': Buffer.from('hi') }));
    pin(empty);
    await expect(runtime.ensure({ dest, fetchImpl: fetchOf(empty) })).rejects.toThrow(/not in the package/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it('says so when npm will not answer', async () => {
    await expect(runtime.ensure({ dest, fetchImpl: async () => ({ ok: false, status: 503 }) })).rejects.toThrow(/503/);
  });

  it('runs after npm install and before packing, and git does not keep the file', async () => {
    const pkg = require('../package.json');
    expect(pkg.scripts.postinstall).toContain('node scripts/speech-runtime.js');
    delete require.cache[require.resolve('../electron-builder.config.js')];
    const config = require('../electron-builder.config.js');
    expect(typeof config.beforePack).toBe('function');
    const ignore = fs.readFileSync(path.join(__dirname, '../../.gitignore'), 'utf8');
    expect(ignore.split(/\r?\n/)).toContain('app/vendor/transformers-4.3.2/transformers.min.js');
  });
});
