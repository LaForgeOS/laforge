'use strict';
/**
 * Puts Transformers.js, which the desktop app hears speech with
 * (app/js/lib/local-hearing.js), at app/vendor/transformers-4.3.2/.
 *
 * The file is not kept in git: GitHub's secret scanning reads model class
 * names in it as an API key and blocks the push. So it comes from the npm
 * package itself, at a pinned version, checked twice: the package against
 * npm's SHA-512, and the file against its own SHA-256. It is taken from
 * the package's tarball, so none of the package's dependencies (a native
 * runtime and an image library the app has no use for) are installed.
 *
 * Runs after `npm install` in desktop/ (a failure there only warns), and
 * before electron-builder packs the app (where a failure stops the build).
 * Does nothing when the file is already there and right.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PACKAGE = {
  tarball: 'https://registry.npmjs.org/@huggingface/transformers/-/transformers-4.3.2.tgz',
  integrity: 'sha512-V3+dqf3iWlRYJ9I9GreM3zGQd0lAXnnoPeddmkOQYWAEE4l/+Fi6p7tx/qVUJlKQgLXGim2W76rTOzz+eC0i7g==',
};
const FILE = {
  entry: 'package/dist/transformers.min.js',
  sha256: '8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb',
};
const DEST = path.join(__dirname, '..', '..', 'app', 'vendor', 'transformers-4.3.2', 'transformers.min.js');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Whether the file at `dest` is there and is the one pinned. */
function present(dest = DEST) {
  try { return sha256(fs.readFileSync(dest)) === FILE.sha256; } catch { return false; }
}

/** The bytes of one file in a tar archive, or null. */
function readTar(tar, name) {
  let at = 0;
  while (at + 512 <= tar.length) {
    const head = tar.subarray(at, at + 512);
    if (head.every(b => b === 0)) return null; // the end
    const text = (from, len) => head.subarray(from, from + len).toString('utf8').replace(/\0.*$/s, '');
    const prefix = text(345, 155);
    const entry = (prefix ? prefix + '/' : '') + text(0, 100);
    const size = parseInt(text(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(head[156] || 48);
    const body = at + 512;
    if ((type === '0' || type === '\0') && entry === name) return tar.subarray(body, body + size);
    at = body + Math.ceil(size / 512) * 512;
  }
  return null;
}

/** The pinned file, out of the package's tarball, checked both ways. */
function extract(tgz) {
  const [algo, want] = PACKAGE.integrity.split('-');
  if (crypto.createHash(algo).update(tgz).digest('base64') !== want) throw new Error('the package does not match its integrity');
  const file = readTar(zlib.gunzipSync(tgz), FILE.entry);
  if (!file) throw new Error(FILE.entry + ' is not in the package');
  if (sha256(file) !== FILE.sha256) throw new Error(FILE.entry + ' does not match its checksum');
  return file;
}

/** Puts the file in place unless it is there already. Resolves to the path. */
async function ensure({ dest = DEST, fetchImpl = globalThis.fetch } = {}) {
  if (present(dest)) return dest;
  const res = await fetchImpl(PACKAGE.tarball);
  if (!res.ok) throw new Error('npm answered ' + res.status + ' for ' + PACKAGE.tarball);
  const file = extract(Buffer.from(await res.arrayBuffer()));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + '.part';
  fs.writeFileSync(tmp, file);
  fs.renameSync(tmp, dest);
  return dest;
}

module.exports = { PACKAGE, FILE, DEST, present, readTar, extract, ensure };

if (require.main === module) {
  ensure().then(
    (dest) => console.log('speech runtime: ' + path.relative(process.cwd(), dest)),
    (e) => {
      // An install without the network still installs; the build checks again.
      console.warn('speech runtime: not fetched (' + e.message + '). Voice will not hear in this build until it is.');
    },
  );
}
