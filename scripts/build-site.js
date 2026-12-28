#!/usr/bin/env node
// Builds what laforgeos.com serves into dist/: the front page (site/) at the
// root and the app at /app/, with the headers at the root.
// Nothing else in the repository is published. Cloudflare Pages runs it as
// the build command (output directory dist).
const { cpSync, rmSync, rmdirSync, mkdirSync, existsSync, readFileSync, readdirSync, writeFileSync } = require('fs');
const { resolve, relative, sep, basename, dirname } = require('path');
const { BUNDLE, LAZY_DIR, appScriptTags, bundle, lazyViews, slim, tagPictures } = require('./build');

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
cpSync(resolve(ROOT, '_headers'), resolve(OUT, '_headers'));

// Each deploy gets its own cache keys: the service worker's cache name and
// the ?v= on the app's scripts and styles, so no browser keeps old files.
const stamp = String(Date.now());
const sw = resolve(OUT, 'app/sw.js');
writeFileSync(sw, readFileSync(sw, 'utf8').replace(/const CACHE_VERSION = \d+/, `const CACHE_VERSION = ${stamp}`));
const page = resolve(OUT, 'app/index.html');
let appHtml = readFileSync(page, 'utf8');

// The app's own scripts ship as one minified file. The page in the
// repository lists each module on its own, which is what the dev server
// and the tests load; served that way a first visit is a request for every
// one of them. The page in dist/ lists the bundle where the first of them
// was, and the separate files stay out of dist/: nothing there loads them.
//
// The screens that load when first opened (build.js's LAZY) ship apart, a
// minified file each, which the page lists after the bundle as a prefetch:
// the browser fetches them when idle, the service worker keeps them (it
// keeps every script and link the page lists), and LazyViews runs one
// when its screen is first opened.
const own = appScriptTags(appHtml);
writeFileSync(resolve(OUT, 'app', BUNDLE), bundle(appHtml).min);
const later = lazyViews();
mkdirSync(resolve(OUT, 'app', LAZY_DIR), { recursive: true });
for (const v of later) writeFileSync(resolve(OUT, 'app', v.file), v.min);
const prefetch = later.map(v => `<link rel="prefetch" as="script" data-view="${v.name}" href="./${v.file}?v=0">\n`).join('');
own.forEach(({ tag, file }, i) => {
  const at = appHtml.indexOf(tag);
  const end = at + tag.length + (appHtml[at + tag.length] === '\n' ? 1 : 0);
  appHtml = appHtml.slice(0, at) + (i ? '' : `<script defer src="./${BUNDLE}?v=0"></script>\n${prefetch}`) + appHtml.slice(end);
  rmSync(resolve(OUT, 'app', file));
});
for (const dir of [...new Set(own.map(s => dirname(resolve(OUT, 'app', s.file))))].sort((a, b) => b.length - a.length)) {
  if (!readdirSync(dir).length) rmdirSync(dir);
}
const left = appScriptTags(appHtml).map(s => s.file);
if (!own.length || left.length !== 1 || left[0] !== BUNDLE) {
  console.error(`build-site: dist/app/index.html should load ${BUNDLE} alone, but lists ${left.join(', ') || 'no script of its own'}`);
  process.exit(1);
}

writeFileSync(page, appHtml.replace(/\?v=[\w.-]+/g, `?v=${stamp}`));

// The styles, and the site's own scripts, ship without their comments and
// spaces. Nothing is drawn before the styles are in, and written out they
// were most of the wait for a first visit on a slow line. The files in the
// repository, which the desktop and phone apps read, stay as they are.
// flight.js ships as written: the front page puts its own lines on a wall,
// for people to read, and has nothing to draw there without them.
const SITE_ASSETS = ['style.css', 'home.js', 'site.js', 'desktop-return.js', 'preflight.js', 'flight.js', 'theme-cores.css', 'theme-cores.js'];
for (const f of ['app/css/app.css', 'app/css/app-workbench.css', 'public/css/theme.css', ...SITE_ASSETS.filter(name => name !== 'flight.js')]) {
  const file = resolve(OUT, f);
  writeFileSync(file, slim(readFileSync(file, 'utf8'), f.endsWith('.css') ? 'css' : 'js'));
}

// The site's pages are never cached, but their stylesheet and script are
// (an hour, _headers), and the pictures (a day). Each is named with a tag
// from the file's contents, so a deploy that changes one changes its
// address, and no browser pairs a new page with an old one. The pictures
// first: the styles and scripts that name one change with it.
const { createHash } = require('crypto');
const tagOf = f => createHash('sha256').update(readFileSync(resolve(OUT, f))).digest('hex').slice(0, 12);
const sitePages = readdirSync(OUT).filter(n => n.endsWith('.html'));
// The sign-in style and the service worker's offline copy need the same URL.
for (const f of [...SITE_ASSETS, ...sitePages, 'app/index.html', 'app/css/app.css', 'app/sw.js']) {
  const file = resolve(OUT, f);
  writeFileSync(file, tagPictures(readFileSync(file, 'utf8'), tagOf));
}
const tags = {};
for (const f of SITE_ASSETS) tags[f] = tagOf(f);
for (const f of sitePages) {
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

for (const must of ['index.html', '404.html', 'app/index.html', 'app/sw.js', `app/${BUNDLE}`, '_headers']) {
  if (!existsSync(resolve(OUT, must))) {
    console.error(`build-site: dist/${must} is missing`);
    process.exit(1);
  }
}
console.log(`build-site: wrote dist/ (version ${stamp})`);
