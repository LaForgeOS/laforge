#!/usr/bin/env node
/* Copies the web app into www/, the folder Capacitor bundles into the
   phone app. Like the desktop app, it carries app/, public/ and assets/
   under the same paths the site serves them from, so the page's
   <base href="/app/"> works unchanged at capacitor://localhost/app/ on
   iPhone and iPad and https://localhost/app/ on Android. Capacitor answers
   every path without a file extension (/, /app/, a route) with
   www/index.html, so that file is the app's own page; the app starts at
   /app/ (capacitor.config.json, server.appStartPath, with its leading
   slash: Android adds the path to the host as it is), where its links are
   hash changes as on the web. */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.resolve(__dirname, '..', 'www');
// Not needed in the app: tests, and the unminified bundle.
const SKIP = new Set(['__tests__', 'nice.bundle.js']);

fs.rmSync(OUT, { recursive: true, force: true });
for (const dir of ['app', 'public', 'assets']) {
  fs.cpSync(path.join(ROOT, dir), path.join(OUT, dir), {
    recursive: true,
    filter: (src) => !SKIP.has(path.basename(src)),
  });
}
fs.copyFileSync(path.join(OUT, 'app', 'index.html'), path.join(OUT, 'index.html'));
console.log('Copied the web app to ' + path.relative(process.cwd(), OUT) + '/');
