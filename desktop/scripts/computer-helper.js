'use strict';
/**
 * Builds the Mac helper that works the mouse and keyboard for computer
 * control (native/computer-helper.swift) into native/bin/laforge-computer,
 * one file for Apple silicon and Intel. Runs after `npm install` in
 * desktop/ on a Mac with Xcode's command line tools (swiftc), and so before
 * every release build (desktop-release.yml runs npm ci). Elsewhere, and on a
 * Mac without swiftc, it does nothing: the app then says computer control
 * isn't available. electron-builder.config.js refuses to package a Mac app
 * without the helper.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'native', 'computer-helper.swift');
const OUT = path.join(ROOT, 'native', 'bin', 'laforge-computer');
// The oldest macOS the app runs on (Electron 45).
const MIN_MACOS = '12.0';

function build({ log = console.log } = {}) {
  if (process.platform !== 'darwin') return null;
  try { execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }); }
  catch { log('computer-helper: no swiftc (install Xcode\'s command line tools); computer control will be off.'); return null; }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-computer-'));
  try {
    const parts = ['arm64', 'x86_64'].map((arch) => {
      const file = path.join(tmp, arch);
      execFileSync('xcrun', ['swiftc', '-O', '-target', arch + '-apple-macos' + MIN_MACOS, SOURCE, '-o', file], { stdio: 'inherit' });
      return file;
    });
    execFileSync('lipo', ['-create', ...parts, '-output', OUT], { stdio: 'inherit' });
    fs.chmodSync(OUT, 0o755);
    log('computer-helper: built ' + path.relative(ROOT, OUT));
    return OUT;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try { build(); }
  catch (e) {
    // An install shouldn't fail for it; a release build checks it is there.
    console.warn('computer-helper: build failed: ' + (e && e.message));
  }
}

module.exports = { build, OUT };
