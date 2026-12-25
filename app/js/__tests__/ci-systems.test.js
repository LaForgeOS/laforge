// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { spawnSync, execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/* ci.yml runs the desktop tests on a Mac only when a change touches what they use.
   These run its own script on small repositories, and check that every file
   the tests load from outside desktop/ is one it looks for. */
const ROOT = path.join(__dirname, '..', '..', '..');
const DESKTOP_TESTS = path.join(ROOT, 'desktop/__tests__');
const text = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n');
const step = text.slice(text.indexOf('- name: Pick the systems'));
const script = step.slice(step.indexOf('run: |\n') + 7, step.indexOf('\n\n')).split('\n').map(l => l.slice(10)).join('\n');

/** The systems the script picks for a commit changing `files`. */
function picked(files, { parent = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-systems-'));
  try {
    const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, stdio: 'pipe' });
    git('init', '-q');
    if (parent) git('commit', '-q', '--allow-empty', '-m', 'before');
    for (const f of files) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), 'x'); }
    git('add', '-A', '-f');
    git('commit', '-q', '-m', 'change');
    const out = path.join(dir, '.git', 'output');
    const r = spawnSync('bash', ['-e', '-c', script], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: out } });
    expect(r.status).toBe(0);
    return JSON.parse(fs.readFileSync(out, 'utf8').trim().replace(/^os=/, ''));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// The script runs on Linux; Windows has no bash to rely on.
describe.skipIf(process.platform === 'win32')('the systems the desktop tests run on', { timeout: 30000 }, () => {
  const both = ['windows-latest', 'macos-15'];

  it('is Windows alone for a change the desktop app has no part in', () => {
    expect(picked(['app/css/app.css', 'app/js/views/themes.js', 'e2e/desktop.spec.js', 'desktop/PLATFORMS.md'])).toEqual(['windows-latest']);
  });

  it('adds the Mac for a change to the desktop app, among others', () => {
    expect(picked(['app/css/app.css', 'desktop/main.js'])).toEqual(both);
    expect(picked(['package-lock.json'])).toEqual(both);
  });

  it('adds the Mac when the change cannot be read', () => {
    expect(picked(['app/css/app.css'], { parent: false })).toEqual(both);
  });

  it('adds the Mac for every app file the desktop tests load', () => {
    const loaded = fs.readdirSync(DESKTOP_TESTS).filter(f => f.endsWith('.test.js'))
      .flatMap(f => [...fs.readFileSync(path.join(DESKTOP_TESTS, f), 'utf8').matchAll(/require\('\.\.\/\.\.\/([^']+)'\)/g)].map(m => m[1]));
    expect(loaded.length).toBeGreaterThan(0);
    for (const file of new Set(loaded)) expect({ file, os: picked([file]) }).toEqual({ file, os: both });
  });
});
