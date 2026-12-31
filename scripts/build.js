#!/usr/bin/env node
/**
 * LaForge bundle script
 * Joins the app's own scripts in load order and minifies them with esbuild.
 * build-site.js ships the result as the one script laforgeos.com/app loads;
 * run on its own it writes app/js/nice.bundle.js and nice.bundle.min.js
 * (ignored by git) so the size can be checked.
 *
 * Usage: node scripts/build.js
 */
const { readFileSync, writeFileSync } = require('fs');
const { resolve } = require('path');

const ROOT = resolve(__dirname, '..');
const BUNDLE = 'js/nice.bundle.min.js';

// Screens reached only by their own address, which laforgeos.com loads when
// first opened instead of with the rest (LazyViews): each view's global and
// the scripts that make it, in page order. build-site.js writes each to
// LAZY_DIR/<Name>.js and lists it on the page as a prefetch. Kept out of
// the bundle, which has a size budget (ci.yml). Only screens nothing else
// calls into belong here. Desktop sign-in uses the original scripts, so
// the Connectors handler is still available on every desktop route.
const LAZY = {
  ControlView: ['js/lib/control.js', 'js/views/control.js'],
  ConnectionsView: ['js/views/integrations.js', 'js/views/connections.js'],
  VaultView: ['js/views/vault.js'],
  SettingsView: ['js/views/settings.js'],
  ProfileView: ['js/views/profile.js'],
  SecurityView: ['js/views/security.js'],
  ScheduledView: ['js/views/scheduled.js'],
  ThemesView: ['js/lib/theme-library.js', 'js/views/themes.js'],
  // It draws its cards and reactors with Themes', which it loads if need be.
  ThemeEditorView: ['js/lib/reactor-maker.js', 'js/views/theme-editor.js'],
  AlertsView: ['js/views/alerts.js'],
  UsageView: ['js/views/usage.js'],
  SharedChatView: ['js/views/shared-chat.js'],
  VoiceView: ['js/views/voice.js'],
  DocsView: ['js/lib/docs-content.js', 'js/views/docs.js'],
  // The desktop workspace loads the project tools when Code opens.
  CodePanels: ['js/lib/code-git.js', 'js/lib/code-results.js', 'js/lib/code-checks.js', 'js/lib/code-panels.js'],
  // Only opt-in app runs and previews need the app runtime.
  AppWorkbench: ['js/lib/app-assets.js', 'js/lib/app-npm.js', 'js/lib/app-data.js', 'js/lib/app-runner.js', 'js/lib/app-check.js', 'js/lib/app-publish.js', 'js/lib/app-workbench.js'],
  // Opened from Privacy settings or a reply's feedback buttons.
  ConsentPrompt: ['js/lib/consent-prompt.js'],
  // Not a screen: the window Font.choose opens over one.
  FontPicker: ['js/lib/font-list.js', 'js/lib/font-picker.js'],
};
const LAZY_DIR = 'js/lazy';
const LAZY_FILES = new Set(Object.values(LAZY).flat());

// The app's own script tags in a page, in load order: each tag as written
// and the file it names (js/..., relative to app/). Read from the page so
// the list can never drift from it. The vendored files are not among them.
function appScriptTags(html) {
  return [...String(html).matchAll(/<script[^>]*\ssrc="\.\/(js\/[^"?]+)[^>]*><\/script>/g)]
    .map(m => ({ tag: m[0], file: m[1] }));
}

// Every module is a top-level `const Name = (() => {...})()`, a global
// binding other modules reach by name. Joined into one script they stay
// top-level, and esbuild leaves top-level names alone unless told the file
// is a module, so each is still reachable under its own name.
function join(files) {
  return files
    .map(f => `/* === app/${f} === */\n${readFileSync(resolve(ROOT, 'app', f), 'utf8')}`)
    .join('\n\n');
}

function minify(contents) {
  return require('esbuild').buildSync({
    stdin: { contents, loader: 'js' },
    write: false,
    minify: true,
    target: 'es2020',
    charset: 'utf8',
  }).outputFiles[0].text;
}

// A stylesheet or a page's own script without its comments and spaces.
// Styles keep every fallback and every custom property as written: no
// target is named, so nothing in them is rewritten for older browsers.
function slim(text, loader) {
  return require('esbuild').transformSync(text, { loader, minify: true, charset: 'utf8', ...(loader === 'js' ? { target: 'es2020' } : {}) }).code;
}

// Browsers and Cloudflare keep a picture for a day under its address
// (/assets/*, _headers). A tag on that address, wherever a page, a style or
// a script names it, gives a picture that changed a new one: a new logo
// shows at once, not the old one in the new one's place until tomorrow.
// Fonts keep theirs, since the page that loads one ahead and the style that
// uses it must name the same address.
const PICTURE = /(?<=["'(]|https:\/\/laforgeos\.com)\/(assets\/[\w./-]+\.(?:svg|png|jpg|webp))(?=["')])/g;
const tagPictures = (text, tag) => text.replace(PICTURE, (address, file) => `${address}?v=${tag(file)}`);

// Electron loads the original scripts and handles its own sign-in links.
// The public site needs neither the desktop link listener nor the Mac bridge.
function bundle(html = readFileSync(resolve(ROOT, 'app/index.html'), 'utf8')) {
  const files = appScriptTags(html).map(s => s.file).filter(f => !LAZY_FILES.has(f) && f !== 'js/lib/desktop-links.js');
  const combined = join(files);
  return { files, combined, min: minify(combined) };
}

// Each screen that loads later, as the one minified script it ships as.
function lazyViews() {
  return Object.entries(LAZY).map(([name, files]) => ({
    name, files, file: `${LAZY_DIR}/${name}.js`, min: minify(join(files)),
  }));
}

module.exports = { BUNDLE, LAZY, LAZY_DIR, appScriptTags, bundle, lazyViews, slim, tagPictures };

if (require.main === module) {
  const { files, combined, min } = bundle();
  const later = lazyViews();
  const bundlePath = resolve(ROOT, 'app/js/nice.bundle.js');
  const minPath = resolve(ROOT, 'app', BUNDLE);
  writeFileSync(bundlePath, combined);
  writeFileSync(minPath, min);

  const origSize = Buffer.byteLength(combined);
  const minSize = Buffer.byteLength(min);
  const pct = ((1 - minSize / origSize) * 100).toFixed(1);

  console.log(`✓ ${files.length} scripts bundled`);
  console.log(`  ${(origSize / 1024).toFixed(0)}KB → ${(minSize / 1024).toFixed(0)}KB (${pct}% reduction)`);
  console.log(`  ${bundlePath}`);
  console.log(`  ${minPath}`);
  const laterSize = later.reduce((n, v) => n + Buffer.byteLength(v.min), 0);
  console.log(`  + ${later.length} screens loaded when first opened: ${(laterSize / 1024).toFixed(0)}KB`);
}
