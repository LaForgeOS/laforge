'use strict';
/**
 * Runs after `npm install` in desktop/. node-pty 1.1.0 ships its macOS
 * spawn-helper without the executable bit, and every terminal then fails
 * with "posix_spawnp failed". Its 1.2 betas fix the file's mode; until a
 * stable release does, this sets it. Safe to run any number of times, and
 * does nothing where there is no helper (Windows) or it is fine already.
 */

const fs = require('fs');
const path = require('path');

function helpers(root) {
  const found = [];
  const prebuilds = path.join(root, 'prebuilds');
  let dirs = [];
  try { dirs = fs.readdirSync(prebuilds); } catch { dirs = []; }
  for (const d of dirs) found.push(path.join(prebuilds, d, 'spawn-helper'));
  found.push(path.join(root, 'build', 'Release', 'spawn-helper'));
  return found.filter(f => fs.existsSync(f));
}

/** Makes each helper executable. Returns the files it changed. */
function fix(root) {
  const changed = [];
  for (const file of helpers(root)) {
    const mode = fs.statSync(file).mode & 0o777;
    if ((mode & 0o111) === 0o111) continue;
    // A read-only install is left as it is: the app then says the terminal
    // can't start and runs single commands, which beats a failed install.
    try { fs.chmodSync(file, mode | 0o755); } catch { continue; }
    changed.push(file);
  }
  return changed;
}

if (require.main === module) {
  if (process.platform !== 'win32') fix(path.join(__dirname, '..', 'node_modules', 'node-pty'));
}

module.exports = { fix };
