'use strict';
/**
 * Builds the computer control helper and the Mac system sign-in helper
 * into native/bin/, after `npm install` in desktop/ and so before every
 * release build (desktop-release.yml runs npm ci on each platform):
 *
 *   Mac      native/computer-helper.swift → laforge-computer, one file for
 *            Apple silicon and Intel, with Xcode's command line tools (swiftc).
 *            native/sign-in.swift → laforge-sign-in for Google sign-in.
 *   Windows  native/computer-helper.cs → laforge-computer.exe, with the C#
 *            compiler that comes with Windows (.NET Framework 4's csc.exe),
 *            so nothing has to be installed. One file for x64 and Arm64.
 *
 * Elsewhere, or without the compiler, it does nothing: the app then says
 * computer control isn't available. electron-builder.config.js refuses to
 * package an app without it.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BIN = path.join(ROOT, 'native', 'bin');
const OUT = path.join(BIN, 'laforge-computer');
const SIGN_IN = path.join(BIN, 'laforge-sign-in');
const OUT_WIN = path.join(BIN, 'laforge-computer.exe');
// The oldest macOS the app runs on (Electron 45).
const MIN_MACOS = '12.0';

/** The helper's file for a platform. */
const outFor = (platform = process.platform) => (platform === 'win32' ? OUT_WIN : OUT);

function buildMac(log) {
  try { execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }); }
  catch { log("Install Xcode's command line tools to build Mac Google sign-in and computer control."); return null; }
  fs.mkdirSync(BIN, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-computer-'));
  try {
    buildUniversal('sign-in.swift', SIGN_IN);
    buildUniversal('computer-helper.swift', OUT);
    return OUT;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  function buildUniversal(name, output) {
    const source = path.join(ROOT, 'native', name);
    const parts = ['arm64', 'x86_64'].map((arch) => {
      const file = path.join(tmp, arch);
      execFileSync('xcrun', ['swiftc', '-O', '-target', arch + '-apple-macos' + MIN_MACOS, source, '-o', file], { stdio: 'inherit' });
      return file;
    });
    execFileSync('lipo', ['-create', ...parts, '-output', output], { stdio: 'inherit' });
    fs.chmodSync(output, 0o755);
    log('Built ' + path.relative(ROOT, output));
  }
}

/** .NET Framework 4's compiler and the UI Automation assemblies beside it, or null. */
function findCsc(env = process.env, exists = fs.existsSync) {
  const windir = env.WINDIR || env.SystemRoot || 'C:\\Windows';
  for (const fw of ['Framework64', 'Framework']) {
    const dir = path.win32.join(windir, 'Microsoft.NET', fw, 'v4.0.30319');
    const csc = path.win32.join(dir, 'csc.exe');
    if (!exists(csc)) continue;
    const wpf = path.win32.join(dir, 'WPF');
    const refs = ['UIAutomationClient.dll', 'UIAutomationTypes.dll', 'WindowsBase.dll'].map(f => path.win32.join(wpf, f));
    if (refs.every(f => exists(f))) return { csc, refs };
  }
  return null;
}

/** csc's arguments for the helper. */
function cscArgs(refs, source, out) {
  return ['/nologo', '/optimize+', '/target:exe', '/platform:anycpu', '/out:' + out,
    '/r:System.Web.Extensions.dll', '/r:Microsoft.CSharp.dll', '/r:System.Core.dll',
    ...refs.map(r => '/r:' + r), source];
}

function buildWindows(log) {
  const found = findCsc();
  if (!found) { log('computer-helper: no .NET Framework 4 compiler (csc.exe) found; computer control will be off.'); return null; }
  fs.mkdirSync(BIN, { recursive: true });
  execFileSync(found.csc, cscArgs(found.refs, path.join(ROOT, 'native', 'computer-helper.cs'), OUT_WIN), { stdio: 'inherit' });
  log('computer-helper: built ' + path.relative(ROOT, OUT_WIN));
  return OUT_WIN;
}

function build({ log = console.log } = {}) {
  if (process.platform === 'darwin') return buildMac(log);
  if (process.platform === 'win32') return buildWindows(log);
  return null;
}

// An existing checkout can acquire a new helper without rerunning npm ci.
function needsSignInBuild(platform = process.platform) {
  if (platform !== 'darwin') return false;
  const previous = fs.statSync(SIGN_IN, { throwIfNoEntry: false });
  return !previous || previous.mtimeMs < fs.statSync(path.join(ROOT, 'native', 'sign-in.swift')).mtimeMs;
}

if (require.main === module) {
  if (process.argv.includes('--ensure-sign-in') && !needsSignInBuild()) process.exit(0);
  // --strict (CI's check): no helper is a failure. Otherwise an install
  // shouldn't fail for it; a release build checks it is there.
  const strict = process.argv.includes('--strict');
  let out = null;
  try { out = build(); }
  catch (e) { console.warn('computer-helper: build failed: ' + (e && e.message)); }
  if (strict && !out) process.exit(1);
}

module.exports = { build, OUT, OUT_WIN, needsSignInBuild, outFor, findCsc, cscArgs };
