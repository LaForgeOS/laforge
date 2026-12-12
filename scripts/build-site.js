#!/usr/bin/env node
// Builds what laforgeos.com serves into dist/: the front page (site/) at the
// root and the app at /app/, with the headers and redirects at the root.
// Nothing else in the repository is published. Cloudflare Pages runs it as
// the build command (output directory dist).
const { cpSync, rmSync, mkdirSync, existsSync, readFileSync, writeFileSync } = require('fs');
const { resolve, relative, sep, basename } = require('path');

const ROOT = resolve(__dirname, '..');
const OUT = resolve(ROOT, 'dist');

const SKIP = new Set([
  'site/_headers',
  'app/js/__tests__', 'app/icons/generate-icons.html', 'app/js/nice.bundle.js', 'app/js/nice.bundle.min.js',
]);

function keep(src) {
  const rel = relative(ROOT, src).split(sep).join('/');
  if (SKIP.has(rel)) return false;
  // Dotfiles stay out, except site/.well-known (domain verification files).
  return rel === 'site/.well-known' || !basename(src).startsWith('.');
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);

cpSync(resolve(ROOT, 'site'), OUT, { recursive: true, filter: keep });
for (const d of ['app', 'public', 'assets']) {
  cpSync(resolve(ROOT, d), resolve(OUT, d), { recursive: true, filter: keep });
}
for (const f of ['_headers', '_redirects']) cpSync(resolve(ROOT, f), resolve(OUT, f));

// Each deploy gets its own cache keys: the service worker's cache name and
// the ?v= on the app's scripts and styles, so no browser keeps old files.
const stamp = String(Date.now());
const sw = resolve(OUT, 'app/sw.js');
writeFileSync(sw, readFileSync(sw, 'utf8').replace(/const CACHE_VERSION = \d+/, `const CACHE_VERSION = ${stamp}`));
const page = resolve(OUT, 'app/index.html');
writeFileSync(page, readFileSync(page, 'utf8').replace(/\?v=[\w.-]+/g, `?v=${stamp}`));

// The site's pages are never cached, but their stylesheet and script are
// (an hour, _headers). Each page links them with a tag from the file's
// contents, so a deploy that changes one changes its address, and no
// browser pairs a new page with an old stylesheet or script.
const { createHash } = require('crypto');
const { readdirSync } = require('fs');
const SITE_ASSETS = ['style.css', 'home.js', 'site.js'];
const tags = {};
for (const f of SITE_ASSETS) tags[f] = createHash('sha256').update(readFileSync(resolve(OUT, f))).digest('hex').slice(0, 12);
for (const f of readdirSync(OUT).filter(n => n.endsWith('.html'))) {
  const file = resolve(OUT, f);
  let html = readFileSync(file, 'utf8');
  for (const a of SITE_ASSETS) html = html.split(`"/${a}"`).join(`"/${a}?v=${tags[a]}"`);
  const bare = SITE_ASSETS.find(a => new RegExp(`"/${a.replace('.', '\\.')}(?!\\?v=)`).test(html));
  if (bare) {
    console.error(`build-site: dist/${f} links /${bare} without a version`);
    process.exit(1);
  }
  writeFileSync(file, html);
}

// The app's policy runs its inline scripts by hash: check them on the page
// as it ships, after the stamp above.
const { inlineScriptHashes, appPolicy } = require('./csp-hashes');
const policy = appPolicy(readFileSync(resolve(OUT, '_headers'), 'utf8'));
const missing = inlineScriptHashes(readFileSync(page, 'utf8')).filter(h => !policy.includes(h));
if (!policy || missing.length) {
  console.error(`build-site: _headers does not allow app/index.html's inline scripts ${missing.join(' ') || '(no /app/* policy)'}`);
  process.exit(1);
}

for (const must of ['index.html', '404.html', 'app/index.html', 'app/sw.js', 'app/js/nice.js', '_headers']) {
  if (!existsSync(resolve(OUT, must))) {
    console.error(`build-site: dist/${must} is missing`);
    process.exit(1);
  }
}
console.log(`build-site: wrote dist/ (version ${stamp})`);
