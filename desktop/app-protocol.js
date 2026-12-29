/**
 * NICE Desktop — the nice:// scheme
 *
 * The desktop window loads NICE from nice://app/app/index.html instead of
 * file://. The page asks for /app/… and /public/… (its <base> is /app/),
 * which on file:// would point at the root of the disk; this scheme maps
 * them to the repo's own folders and nothing else. It also lets the page
 * carry a Content-Security-Policy, which file:// cannot, and avoids the
 * extra privileges Electron gives file:// pages.
 */

'use strict';

const path = require('path');

const SCHEME = 'nice';
const HOST = 'app';
const ORIGIN = `${SCHEME}://${HOST}`;
// Keep app previews off NICE's privileged origin, even when offline.
const FRAME_HOST = 'sandbox';
const FRAMES = ['/public/app-frame.html', '/public/app-audit.html'];
const SERVED_DIRS = ['app', 'public', 'assets'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
};

const crypto = require('crypto');

const SUPABASE_HOST = 'zacllshbgmnwsmliteqx.supabase.co';
const API_HOSTS = ['api.laforgeos.com', 'api.nicespaceship.ai', SUPABASE_HOST];
// Where the models that run on the device come from, the first time: the
// voice (local-voice.js) and the hearing (local-hearing.js) from Hugging
// Face, whose files are served from regional *.hf.co hosts, and ONNX
// Runtime's WebAssembly from jsDelivr (checked against its SHA-256 before
// it runs). Fetched as data only: no script comes from them.
const MODEL_HOSTS = ['https://huggingface.co', 'https://*.hf.co', 'https://cdn.jsdelivr.net'];

/* Only NICE's own scripts run: its files, plus the inline scripts written
   into the page it serves (allowed by hash, so a script injected later
   does not run), no eval, nothing from another origin. 'wasm-unsafe-eval'
   is not eval: it lets WebAssembly compile, for the models that run on the
   device, and nothing else. Styles may be inline (style attributes are
   everywhere). */
function scriptHashes(html) {
  const hashes = [];
  if (typeof html === 'string') {
    const re = /<script>([\s\S]*?)<\/script>/g;
    let m;
    // The browser hashes a script as it parsed it, every line end a plain
    // \n: a file checked out with Windows line ends (\r\n) must hash the same.
    while ((m = re.exec(html))) hashes.push("'sha256-" + crypto.createHash('sha256').update(m[1].replace(/\r\n?/g, '\n'), 'utf8').digest('base64') + "'");
  }
  return hashes;
}

// The sandbox documents have a different policy from the main window.
// Only their packaged scripts can start the pinned, networkless workers.
function frameCsp(html, audit) {
  return [
    "default-src 'none'",
    ["script-src 'wasm-unsafe-eval' data:", ...scriptHashes(html)].join(' '),
    'worker-src data:',
    "style-src 'unsafe-inline'",
    "connect-src 'none'",
    ...(audit ? ['img-src data:'] : []),
    "base-uri 'none'",
    "form-action 'none'",
    'sandbox allow-scripts',
    'frame-ancestors ' + ORIGIN,
  ].join('; ');
}

function cspFor(html, hit) {
  if (hit?.sandbox) return frameCsp(html, hit.audit);
  const hashes = scriptHashes(html);
  const api = API_HOSTS.map(h => 'https://' + h).join(' ');
  const ws = API_HOSTS.map(h => 'wss://' + h).join(' ');
  return [
    "default-src 'self'",
    ["script-src 'self' 'wasm-unsafe-eval'", ...hashes].join(' '),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: " + api,
    "connect-src 'self' " + api + ' ' + ws + ' ' + MODEL_HOSTS.join(' '),
    // The preview panel's browser shows outside sites. A different origin
    // cannot reach this page, and the frame has no popups or top navigation.
    // Agent HTML renders in a fully sandboxed srcdoc.
    ['frame-src https:', ...FRAMES.map(file => SCHEME + '://' + FRAME_HOST + file)].join(' '),
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

const CSP = cspFor('');

/**
 * The file behind a nice://app/… URL, or null when the URL is not one this
 * scheme serves (other host, outside the served folders, or malformed).
 */
function resolveAppRequest(url, root) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== SCHEME + ':' || u.username || u.password) return null;
  if (u.host === FRAME_HOST) {
    // Never serve scripts, arbitrary public files or the app on this host.
    if (!FRAMES.includes(u.pathname)) return null;
    return { file: path.join(root, u.pathname), mime: MIME['.html'], isDocument: true,
      sandbox: true, audit: u.pathname === '/public/app-audit.html' };
  }
  if (u.host !== HOST) return null;
  let pathname;
  try { pathname = decodeURIComponent(u.pathname); } catch { return null; }
  if (pathname.includes('\0') || pathname.includes('\\')) return null;
  // Judged before normalizing: /app/..%2fassets/x.svg would otherwise land in another served folder.
  if (pathname.split('/').includes('..')) return null;
  const norm = path.posix.normalize(pathname);
  const parts = norm.split('/').filter(Boolean);
  if (!parts.length || !SERVED_DIRS.includes(parts[0]) || parts.includes('..')) return null;
  if (norm.endsWith('/')) parts.push('index.html');
  const file = path.join(root, ...parts);
  const rel = path.relative(root, file);
  if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) return null;
  const ext = path.extname(file).toLowerCase();
  return { file, mime: MIME[ext] || 'application/octet-stream', isDocument: ext === '.html' };
}

/* The built app is not driven from outside. Chromium's debugging switches
   hand whoever starts the app with them its page, and through the page
   Code's commands, saved keys' use and computer control, under LaForge's
   name and with the permissions macOS gave it. Its launcher switches go
   further: each names a program of the caller's choosing, which Chromium
   starts as the app's own child process, with those same permissions. So
   the built app leaves when started with any of them. (That it can't be
   run as plain Node or with Node's inspector is set when it is built:
   electron-builder.config.js, electronFuses.) The development app and a
   test build keep them: that is how automated tests drive the app.
   This is a list of the switches known to do this, not of the ones that
   are safe: Chromium has many more switches, and a new one that hands
   over the app must be added here. */
const DRIVING_SWITCHES = [
  // The page, over the debugging protocol.
  'remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-allow-origins',
  // The main process, over Node's inspector.
  'inspect', 'inspect-brk', 'inspect-port', 'inspect-publish-uid',
  // A program to start in place of, or in front of, a child process (the
  // last two only on Linux).
  'gpu-launcher', 'browser-subprocess-path', 'renderer-cmd-prefix', 'utility-cmd-prefix', 'ppapi-plugin-launcher', 'zygote-cmd-prefix', 'nacl-loader-cmd-prefix',
];
function drivenFromOutside({ packaged, testBuild, hasSwitch }) {
  if (!packaged || testBuild === true) return false;
  return DRIVING_SWITCHES.some(s => hasSwitch(s));
}

/**
 * True for NICE's own page and nothing else: nice://app/app/ or
 * nice://app/app/index.html, with any query or hash. main.js lets only
 * this page, in the main frame, call the Code bridge.
 */
function isAppPage(url) {
  let u;
  try { u = new URL(String(url)); } catch { return false; }
  if (u.protocol !== SCHEME + ':' || u.host !== HOST || u.username || u.password) return false;
  return u.pathname === '/app/' || u.pathname === '/app/index.html';
}

/**
 * True when a did-start-navigation (Electron's details object) replaces
 * NICE's page: a main-frame, cross-document navigation to nice://app/, as a
 * reload is. External links fire it too, though will-navigate cancels them
 * and the page stays, so they are not counted.
 */
function replacesAppPage(details) {
  if (!details || details.isMainFrame !== true || details.isSameDocument) return false;
  return String(details.url || '').startsWith(ORIGIN + '/');
}

/**
 * Calls stop() whenever the page in `contents` (a webContents) goes away:
 * when a navigation that replaces it starts (replacesAppPage), when a new
 * document commits (did-navigate, which Electron fires only for the main
 * frame and never for a hash change), and when the renderer dies. The
 * commit catches calls the old page sent after the navigation started,
 * from a pagehide handler or a loop that runs again when its stopped
 * command comes back.
 */
function stopWhenPageGoes(contents, stop) {
  contents.on('did-start-navigation', (details) => { if (replacesAppPage(details)) stop(); });
  contents.on('did-navigate', () => stop());
  contents.on('render-process-gone', () => stop());
}

/**
 * Headers for a served file. no-cache: Chromium keeps nice:// responses in
 * its cache, and a plain reload checks only the page itself, so after an
 * update the old scripts ran until a force reload. The files come from disk,
 * so asking again each time costs nothing. no-cache rather than no-store:
 * with no validators it refetches all the same, and it keeps the page in the
 * back/forward cache.
 */
function fileHeaders(mime, csp) {
  return { 'content-type': mime, 'x-content-type-options': 'nosniff', 'content-security-policy': csp, 'cache-control': 'no-cache' };
}

module.exports = { SCHEME, HOST, ORIGIN, CSP, API_HOSTS, MODEL_HOSTS, SERVED_DIRS, cspFor, resolveAppRequest, isAppPage, replacesAppPage, stopWhenPageGoes, fileHeaders, DRIVING_SWITCHES, drivenFromOutside };
