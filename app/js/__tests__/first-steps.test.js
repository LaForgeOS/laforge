// @vitest-environment node
/**
 * What someone who just cloned the repository meets first: what README.md
 * and SECURITY.md say, the commands they name, and the documents and
 * licenses the code speaks of. Nothing else in the suite reads these.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

// These start programs (node, git), which a busy computer keeps waiting.
vi.setConfig({ testTimeout: 30000 });

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const json = (p) => JSON.parse(read(p));

describe('what the repository says about itself', () => {
  it('does not promise the backend\'s code, which stays private', () => {
    expect(fs.existsSync(path.join(ROOT, 'supabase', 'functions'))).toBe(false);
    expect(read('README.md')).toMatch(/hosted backend[^\n]*stays private/);
    expect(read('README.md')).not.toMatch(/not in this repository yet/);
    expect(read('SECURITY.md')).not.toMatch(/functions in this repository/);
  });

  it('says what a copy you run yourself can do without an account', () => {
    expect(read('README.md')).toMatch(/web app signs in to La Forge's live service/);
    expect(read('README.md')).toMatch(/With no account, use the desktop app/);
  });

  it('names a Node version that every part runs on, and tests with no older one', () => {
    const min = (range) => (/>=\s*(\d+)/.exec(range) || [])[1] * 1;
    const said = Number((/You need Node (\d+)/.exec(read('README.md')) || [])[1]);
    const needs = ['package.json', 'desktop/package.json', 'mobile/package.json'].map(f => min((json(f).engines || {}).node));
    for (const n of needs) expect(said).toBeGreaterThanOrEqual(n);
    // What the web app's own packages ask for.
    expect(needs[0]).toBeGreaterThanOrEqual(min(json('node_modules/@supabase/supabase-js/package.json').engines.node));
    for (const f of fs.readdirSync(path.join(ROOT, '.github', 'workflows'))) {
      const flow = read('.github/workflows/' + f);
      if (/\bnpm ci\b/.test(flow)) for (const [, v] of flow.matchAll(/node-version: '?(\d+)/g)) expect(Number(v), f).toBeGreaterThanOrEqual(needs[0]);
    }
  });

  it('names what the commands need besides: the test browsers, and Xcode\'s tools', () => {
    expect(read('README.md')).toContain('npx playwright install');
    expect(read('README.md')).toContain('xcode-select --install');
  });

  it('points to no document that is not here', () => {
    const lost = [];
    const look = (dir) => {
      for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const p = dir + '/' + e.name;
        if (e.isDirectory()) { if (!/^(vendor|assets|node_modules|dist|www)$/.test(e.name)) look(p); continue; }
        if (!/\.(js|css|html)$/.test(e.name) || p.endsWith('first-steps.test.js')) continue;
        for (const [doc] of read(p).matchAll(/\bCLAUDE\.md\b|\bdocs\/[\w-]+\.md\b/g)) if (!fs.existsSync(path.join(ROOT, doc))) lost.push(p + ': ' + doc);
      }
    };
    ['app', 'public', 'site', 'desktop', 'mobile', 'workers', 'scripts', 'e2e'].forEach(look);
    expect(lost).toEqual([]);
  });

  it('names no customer\'s account in the database\'s history', () => {
    const dir = path.join(ROOT, 'supabase/migrations');
    const named = fs.readdirSync(dir).filter(f => /\b(cus|sub)_[A-Za-z0-9]{14,}|INSERT INTO public\.profiles \(id, is_admin\)/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
    expect(named).toEqual([]);
  });

  it('carries the licenses of what it borrowed, and claims no one else\'s name', () => {
    const text = read('app/vendor/THIRD-PARTY.txt');
    expect(text).toContain('Copyright (c) 2017-present Drifty Co.');
    expect(text).toContain('Permission is hereby granted, free of charge');
    expect(read('app/index.html')).toContain('lucide.dev');
    expect(text).toContain('held by Lucide Contributors');
    expect(text).toContain('Permission to use, copy, modify, and/or distribute this software');
    expect(read('TRADEMARKS.md')).toMatch(/Other names and marks belong to their owners/);
  });
});

describe('the commands in the README', () => {
  let child = null;
  afterEach(() => { if (child) child.kill(); child = null; });
  const get = (url) => new Promise((ok, no) => http.get(url, (res) => { let t = ''; res.on('data', d => { t += d; }); res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, text: t })); }).on('error', no));
  const freePort = () => new Promise((ok) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

  it('npm run dev prints the address of the app, and the addresses above it lead there', async () => {
    const port = await freePort();
    child = spawn(process.execPath, ['scripts/dev-server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '' } });
    const said = await new Promise((ok, no) => {
      let out = '';
      child.stdout.on('data', (d) => { out += d; const m = /https?:\/\/\S+/.exec(out); if (m && out.includes('\n')) ok(m[0]); });
      child.on('exit', () => no(new Error('it ended: ' + out)));
    });
    const page = await get(said);
    expect(page.status).toBe(200);
    expect(page.text).toContain('id="app-view"');
    for (const above of ['/', '/app']) expect(await get(`http://127.0.0.1:${port}${above}`)).toMatchObject({ status: 302, to: '/app/' });
  });

  it('npm run dev needs one free port, and says so when that one is taken', async () => {
    const port = await freePort();
    const start = () => spawn(process.execPath, ['scripts/dev-server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), HOST: '' } });
    const ended = (c) => new Promise((ok) => { let out = ''; c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { out += d; }); c.on('exit', (code) => ok({ code, out })); });
    // Another program has the port above.
    const other = http.createServer().on('error', () => {});
    await new Promise((ok) => { other.listen(port + 1, '127.0.0.1', ok).on('error', ok); });
    try {
      child = start();
      const end = ended(child);
      await new Promise((ok) => child.stdout.once('data', ok));
      // The page is told of a change through the same port.
      const told = await Promise.race([end, new Promise((ok) => { const ws = new WebSocket(`ws://127.0.0.1:${port}`); ws.onopen = () => { ws.close(); ok('connected'); }; ws.onerror = () => ok('refused'); })]);
      expect(told).toBe('connected');
      const two = await ended(start());
      expect(two.code).toBe(1);
      expect(two.out).toBe(`[dev-server] Port ${port} is taken. Stop what uses it, or set PORT to another.\n`);
    } finally { other.close(); }
  });

  it('every script runs on Windows too, where NAME=value before a command is an error', () => {
    for (const f of ['package.json', 'desktop/package.json', 'mobile/package.json']) {
      for (const [name, run] of Object.entries(json(f).scripts || {})) expect(run, `${f}: ${name}`).not.toMatch(/(^|&&\s*)[A-Z_][A-Z0-9_]*=/);
    }
  });

  it('the browser tests read the built site when asked to, from a server of one known version', () => {
    const command = (env) => {
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', "const c = (await import('./playwright.config.js')).default; console.log(c.webServer.command)"], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1', E2E_ROOT: '', npm_lifecycle_event: '', ...env } });
      expect(r.stderr).toBe('');
      return r.stdout.trim();
    };
    expect(command({})).toMatch(/ serve@\d+\.\d+\.\d+ \. /);
    expect(command({ npm_lifecycle_event: 'test:e2e:dist' })).toMatch(/ serve@\d+\.\d+\.\d+ dist /);
    expect(command({ E2E_ROOT: 'dist' })).toMatch(/ dist /);
  });
});

// CONTRIBUTING.md asks for a sign-off on every commit from outside. The
// step's own script, in a shallow copy as the runner has it.
describe.skipIf(process.platform === 'win32')('a pull request from a fork', () => {
  const ci = read('.github/workflows/ci.yml');
  const step = ci.split(/^ {6}- /m).find(x => /^name: Signed off$/m.test(x)) || '';
  const script = (/^ {8}run: \|\n([\s\S]*)$/m.exec(step) || ['', ''])[1].split('\n').map(l => l.slice(10)).join('\n');
  let dir;
  const git = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd, encoding: 'utf8' }); if (r.status) throw new Error(r.stderr); return r.stdout.trim(); };
  afterEach(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); dir = null; });

  /** A pull request with these commits, checked out one commit deep. */
  const check = (messages) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'laforge-signoff-'));
    const up = path.join(dir, 'up'); fs.mkdirSync(up);
    git(up, 'init', '-q', '-b', 'main');
    git(up, 'commit', '-q', '--allow-empty', '-m', 'Start');
    git(up, 'checkout', '-q', '-b', 'theirs');
    for (const m of messages) git(up, 'commit', '-q', '--allow-empty', '-m', m);
    const HEAD = git(up, 'rev-parse', 'HEAD');
    git(up, 'checkout', '-q', 'main');
    git(up, 'commit', '-q', '--allow-empty', '-m', 'Work on main, not signed off');
    const BASE = git(up, 'rev-parse', 'HEAD');
    // GitHub's own ref for the merge, on no branch of the repository.
    git(up, 'checkout', '-q', '--detach');
    git(up, 'merge', '-q', '--no-ff', '-m', 'Merge theirs', 'theirs');
    git(up, 'update-ref', 'refs/pull/1/merge', 'HEAD');
    git(up, 'checkout', '-q', 'main');
    git(up, 'branch', '-q', '-D', 'theirs');
    const copy = path.join(dir, 'run'); fs.mkdirSync(copy);
    git(copy, 'init', '-q');
    git(copy, 'remote', 'add', 'origin', 'file://' + up);
    git(copy, 'fetch', '-q', '--no-tags', '--depth=1', 'origin', '+refs/pull/1/merge:refs/remotes/pull/1/merge');
    git(copy, 'checkout', '-q', '--force', 'refs/remotes/pull/1/merge');
    const r = spawnSync('bash', ['-e', '-c', script], { cwd: copy, encoding: 'utf8', env: { ...process.env, BASE, HEAD } });
    return { passed: r.status === 0, said: r.stdout + r.stderr };
  };

  it('is stopped when a commit has no sign-off, and told how to add it', () => {
    expect(step).toContain('if: github.event.pull_request.head.repo.fork');
    const r = check(['Fix one\n\nSigned-off-by: A <a@example.com>', 'Fix two']);
    expect(r.passed).toBe(false);
    expect(r.said).toContain('Fix two');
    expect(r.said).not.toContain('Fix one');
    expect(r.said).not.toContain('Work on main');
    expect(r.said).toContain('git rebase --signoff main');
  });

  it('goes on when every commit has one', () => {
    expect(script).not.toBe('');
    expect(check(['Fix one\n\nSigned-off-by: A <a@example.com>'])).toMatchObject({ passed: true });
  });
});
