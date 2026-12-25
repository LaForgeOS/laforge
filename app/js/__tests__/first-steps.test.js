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
        if (e.isDirectory()) { if (!/vendor|assets/.test(e.name)) look(p); continue; }
        if (!/\.(js|css|html)$/.test(e.name) || p.endsWith('first-steps.test.js')) continue;
        for (const [doc] of read(p).matchAll(/\bCLAUDE\.md\b|\bdocs\/[\w-]+\.md\b/g)) if (!fs.existsSync(path.join(ROOT, doc))) lost.push(p + ': ' + doc);
      }
    };
    look('app');
    expect(lost).toEqual([]);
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
