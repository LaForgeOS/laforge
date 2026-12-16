#!/usr/bin/env node
/**
 * La Forge bundle script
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
function bundle(html = readFileSync(resolve(ROOT, 'app/index.html'), 'utf8')) {
  const files = appScriptTags(html).map(s => s.file);
  const combined = files
    .map(f => `/* === app/${f} === */\n${readFileSync(resolve(ROOT, 'app', f), 'utf8')}`)
    .join('\n\n');
  const result = require('esbuild').buildSync({
    stdin: { contents: combined, loader: 'js' },
    write: false,
    minify: true,
    target: 'es2020',
    charset: 'utf8',
  });
  return { files, combined, min: result.outputFiles[0].text };
}

module.exports = { BUNDLE, appScriptTags, bundle };

if (require.main === module) {
  const { files, combined, min } = bundle();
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
}
