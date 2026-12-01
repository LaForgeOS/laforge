#!/usr/bin/env node
/**
 * La Forge bundle script
 * Concatenates all IIFE modules in load order and minifies via esbuild.
 * Output: app/js/nice.bundle.min.js
 *
 * Usage: node scripts/build.js
 */
const { readFileSync, writeFileSync, mkdirSync } = require('fs');
const { resolve } = require('path');
const esbuild = require('esbuild');

const ROOT = resolve(__dirname, '..');

// The app's own scripts in load order, read from app/index.html so this
// list can never drift from the page.
const html = readFileSync(resolve(ROOT, 'app/index.html'), 'utf-8');
const SCRIPTS = [...html.matchAll(/<script[^>]*\ssrc="\.\/(js\/[^"?]+)/g)].map(m => `app/${m[1]}`);

// Concatenate
const combined = SCRIPTS.map(f => {
  const path = resolve(ROOT, f);
  return `/* === ${f} === */\n${readFileSync(path, 'utf-8')}`;
}).join('\n\n');

// Write unminified bundle
const outDir = resolve(ROOT, 'app/js');
const bundlePath = resolve(outDir, 'nice.bundle.js');
writeFileSync(bundlePath, combined);

// Minify with esbuild
const result = esbuild.buildSync({
  stdin: { contents: combined, loader: 'js' },
  write: false,
  minify: true,
  target: 'es2020',
  charset: 'utf8',
});

const minPath = resolve(outDir, 'nice.bundle.min.js');
writeFileSync(minPath, result.outputFiles[0].text);

const origSize = Buffer.byteLength(combined);
const minSize = result.outputFiles[0].text.length;
const pct = ((1 - minSize / origSize) * 100).toFixed(1);

console.log(`✓ ${SCRIPTS.length} scripts bundled`);
console.log(`  ${(origSize / 1024).toFixed(0)}KB → ${(minSize / 1024).toFixed(0)}KB (${pct}% reduction)`);
console.log(`  ${bundlePath}`);
console.log(`  ${minPath}`);
