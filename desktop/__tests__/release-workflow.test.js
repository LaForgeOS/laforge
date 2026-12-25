// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/* The release workflow publishes what it builds as the latest release, which
   signed Macs then install by themselves. These check, on the workflow's
   own text, that only main is published and that the tests run first. The
   file is YAML and the repository has no YAML reader, so jobs and steps are
   found by their indentation. */
const WORKFLOW = path.join(__dirname, '..', '..', '.github', 'workflows', 'desktop-release.yml');
/** A workflow file's text with \n line ends: a checkout on Windows has
    \r\n, where no line would end as these checks expect it to. */
const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const text = read(WORKFLOW);

/** The text of one job: from its name to the next line indented as it is. */
function job(name, src = text) {
  const lines = src.split('\n');
  const from = lines.indexOf('  ' + name + ':');
  if (from === -1) return '';
  let to = from + 1;
  while (to < lines.length && !/^ {2}\S/.test(lines[to])) to++;
  return lines.slice(from, to).join('\n');
}

/** The shell script of the step called `name` in a job's text. */
function script(jobText, name) {
  const lines = jobText.split('\n');
  const at = lines.findIndex(l => l.trim() === '- name: ' + name);
  if (at === -1) return null;
  let i = at + 1;
  while (i < lines.length && !/^ {8}run: \|$/.test(lines[i])) {
    if (/^ {6}- /.test(lines[i])) return null;
    i++;
  }
  const out = [];
  for (i++; i < lines.length && (lines[i].trim() === '' || lines[i].startsWith('          ')); i++) out.push(lines[i].slice(10));
  return out.join('\n');
}

describe('the desktop release workflow', () => {
  // The other jobs run the install scripts of some hundred packages, which
  // must not be able to replace a download people already get.
  it('lets only the job that publishes change the releases, and leaves the others no key', () => {
    expect(text.slice(0, text.indexOf('\njobs:'))).toMatch(/^permissions:\n {2}contents: read$/m);
    expect(job('publish')).toMatch(/^ {4}permissions:\n {6}contents: write$/m);
    for (const name of ['version', 'test', 'build']) {
      expect(job(name), name).not.toContain('permissions:');
      const steps = job(name).split(/^ {6}- /m).filter(x => x.startsWith('uses: actions/checkout@'));
      expect(steps.length, name).toBe(1);
      expect(steps[0], name).toMatch(/^ {10}persist-credentials: false$/m);
    }
  });

  // Electron's switches are set when the app is built, and a build where they
  // don't hold looks the same as one where they do.
  it('changes a copy of the built app, on a Mac and on Windows, and stops if that runs', () => {
    const windows = read(path.join(path.dirname(WORKFLOW), 'computer-windows.yml'));
    for (const [name, steps, app] of [['desktop-release.yml', job('build'), '"$APP"'], ['computer-windows.yml', job('app', windows), '"dist/win-unpacked/La Forge.exe"']]) {
      const starts = steps.indexOf('- name: Check the app starts'), sealed = steps.indexOf('- name: Check no other code runs in it');
      expect(starts, name).toBeGreaterThan(0);
      expect(sealed, name).toBeGreaterThan(starts);
      expect(steps.slice(sealed), name).toContain('run: node scripts/sealed-check.js ' + app);
      expect(steps.slice(sealed).split('- name:')[1], name).not.toContain('if:');
    }
  });

  it('is read the same from a checkout with Windows line ends', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-release-crlf-'));
    try {
      const copy = path.join(dir, 'desktop-release.yml');
      fs.writeFileSync(copy, text.replace(/\n/g, '\r\n'));
      expect(fs.readFileSync(copy, 'utf8')).toContain('\r\n');
      const windows = read(copy);
      for (const name of ['version', 'test', 'build', 'publish']) {
        expect(job(name), name).not.toBe('');
        expect(job(name, windows), name).toBe(job(name));
      }
      expect(script(job('version', windows), 'Publish only from main')).toBe(script(job('version'), 'Publish only from main'));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs the desktop tests on a Mac and on Windows, and builds only after they pass', () => {
    const test = job('test');
    expect(test).toMatch(/os: \[windows-latest, macos-15\]/);
    expect(test).toMatch(/run: npm ci\b/);
    expect(test).toMatch(/run: npx vitest run desktop\b/);
    expect(job('build')).toMatch(/^ {4}needs: \[version, test\]$/m);
    // Publishing still waits for the build.
    expect(job('publish')).toMatch(/^ {4}needs: \[version, build\]$/m);
  });

  it('has the whole history at hand where it checks the commit is on main', () => {
    const version = job('version');
    expect(version).toMatch(/uses: actions\/checkout@v\d+\n {8}with:\n {10}fetch-depth: 0/);
    expect(version.indexOf('fetch-depth: 0')).toBeLessThan(version.indexOf('- name: Publish only from main'));
    // The answer comes from the workflow's own inputs, as text: a tag push has none.
    expect(version).toMatch(/DRY_RUN: \$\{\{ inputs\.dry_run \}\}/);
    expect(version).toMatch(/REF: \$\{\{ github\.ref \}\}/);
  });

  describe('refuses to publish anything but main', () => {
    const guard = script(job('version'), 'Publish only from main');
    let repo, onMain, offMain;
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim();
    const run = ({ dryRun, ref, sha }) => {
      const r = spawnSync('bash', ['-c', guard], { cwd: repo, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: repo, DRY_RUN: dryRun, REF: ref, GITHUB_SHA: sha } });
      return { code: r.status, said: r.stdout + r.stderr };
    };
    // The script is bash with git, as on the runner: not run under Windows.
    const posix = process.platform !== 'win32';

    beforeAll(() => {
      if (!posix) return;
      repo = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-release-guard-'));
      git('init', '-q', '-b', 'main');
      git('commit', '-q', '--allow-empty', '-m', 'on main');
      onMain = git('rev-parse', 'HEAD');
      // What the checkout leaves on the runner: main as origin/main.
      git('update-ref', 'refs/remotes/origin/main', onMain);
      git('checkout', '-q', '-b', 'claude/try-a-build');
      git('commit', '-q', '--allow-empty', '-m', 'on a branch');
      offMain = git('rev-parse', 'HEAD');
    });
    afterAll(() => { if (repo) fs.rmSync(repo, { recursive: true, force: true }); });

    it('is a step of the version job, which every other job waits for', () => {
      expect(guard).toBeTruthy();
      expect(guard).toContain('git merge-base --is-ancestor "$GITHUB_SHA" origin/main');
    });

    it.runIf(posix)('stops a run from a branch with the dry run box left unticked', () => {
      const r = run({ dryRun: 'false', ref: 'refs/heads/claude/try-a-build', sha: offMain });
      expect(r.code).toBe(1);
      expect(r.said).toMatch(/::error::.*main/);
      expect(r.said).toMatch(/dry run/i);
      // Also when the branch's tip happens to be a commit of main.
      expect(run({ dryRun: 'false', ref: 'refs/heads/claude/old', sha: onMain }).code).toBe(1);
    });

    it.runIf(posix)('stops a desktop-v tag pushed on a commit that is not on main', () => {
      // A tag push has no inputs: dry_run arrives empty.
      const r = run({ dryRun: '', ref: 'refs/tags/desktop-v9.9.9', sha: offMain });
      expect(r.code).toBe(1);
      expect(r.said).toMatch(/::error::.*main/);
    });

    it.runIf(posix)('stops a tag that is not a desktop release tag', () => {
      expect(run({ dryRun: 'false', ref: 'refs/tags/v1.0.0', sha: onMain }).code).toBe(1);
    });

    it.runIf(posix)('lets main and a desktop-v tag on main through', () => {
      expect(run({ dryRun: 'false', ref: 'refs/heads/main', sha: onMain })).toMatchObject({ code: 0 });
      expect(run({ dryRun: '', ref: 'refs/tags/desktop-v9.9.9', sha: onMain })).toMatchObject({ code: 0 });
    });

    it.runIf(posix)('lets a dry run build from any branch: it publishes nothing', () => {
      expect(run({ dryRun: 'true', ref: 'refs/heads/claude/try-a-build', sha: offMain })).toMatchObject({ code: 0 });
      // And publishing is still skipped then.
      expect(job('publish')).toMatch(/^ {4}if: \$\{\{ !inputs\.dry_run \}\}$/m);
    });
  });

  describe('publishes only a signed Mac app', () => {
    const build = job('build');
    const guard = script(build, 'Publish only a signed Mac app');
    const SECRETS = ['MAC_CERT_P12_BASE64', 'MAC_CERT_PASSWORD', 'APPLE_API_KEY_P8', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'];
    const all = Object.fromEntries(SECRETS.map(n => ['HAS_' + n, 'true']));
    const run = (env) => {
      const r = spawnSync('bash', ['-c', guard], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
      return { code: r.status, said: r.stdout + r.stderr };
    };
    const posix = process.platform !== 'win32';

    it('is a Mac step of the build job, before the build, told about each secret', () => {
      expect(guard).toBeTruthy();
      const at = build.indexOf('- name: Publish only a signed Mac app');
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeLessThan(build.indexOf('- name: Build'));
      const step = build.slice(at, build.indexOf('- name: Build'));
      expect(step).toMatch(/if: matrix\.platform == 'mac'/);
      expect(step).toMatch(/DRY_RUN: \$\{\{ inputs\.dry_run \}\}/);
      for (const n of SECRETS) expect(step).toContain(`HAS_${n}: \${{ secrets.${n} != '' }}`);
      // Only whether each is set reaches the script, never a value.
      expect(step).not.toMatch(/: \$\{\{ secrets\.[A-Z_]+ \}\}/);
    });

    it.runIf(posix)('lets a release through with every secret set', () => {
      expect(run({ ...all, DRY_RUN: 'false' }).code).toBe(0);
      expect(run({ ...all, DRY_RUN: '' }).code).toBe(0);
    });

    it.runIf(posix)('stops a release, or a tag push, missing any one secret, and names it', () => {
      for (const n of SECRETS) {
        for (const dryRun of ['false', '']) {
          const r = run({ ...all, ['HAS_' + n]: 'false', DRY_RUN: dryRun });
          expect(r.code, n).toBe(1);
          expect(r.said).toMatch(new RegExp('::error::Not set: ' + n + '\\b'));
        }
      }
      expect(run({ DRY_RUN: 'false' }).code).toBe(1);
    });

    it.runIf(posix)('lets a dry run build without them', () => {
      const r = run({ DRY_RUN: 'true' });
      expect(r.code).toBe(0);
      expect(r.said).toMatch(/ad hoc/);
    });
  });
});
