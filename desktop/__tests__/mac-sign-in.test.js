// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { PassThrough } from 'node:stream';

const require = createRequire(import.meta.url);
const { createMacSignIn, googleURL } = require('../mac-sign-in.js');
const host = require('../app-protocol.js').API_HOSTS.find(h => h.endsWith('.supabase.co'));
const start = 'https://' + host + '/auth/v1/authorize?provider=google&redirect_to=com.laforgeos.app%3A%2F%2Fauth&code_challenge=' + 'a'.repeat(43) + '&code_challenge_method=s256';

it('only opens the Google PKCE request for the dedicated callback', () => {
  expect(googleURL(start)).toBe(start);
  for (const url of [
    undefined, start.replace(host, 'example.org'), start.replace(host, host + '.example.org'),
    start.replace('https:', 'http:'), start.replace(host, 'test@' + host),
    start.replace('google', 'azure'), start.replace('/authorize', '/token'),
    start.replace('app%3A', 'other%3A'), start.replace('s256', 'plain'),
    start.replace('a'.repeat(43), 'short'), start + '&redirect_to=elsewhere', start + '#data',
  ]) expect(googleURL(url)).toBeNull();
});

it('uses a private pipe, cancels on teardown, and allows a fresh sign-in', async () => {
  let finish;
  const child = { stdin: new PassThrough(), kill: vi.fn() };
  const run = vi.fn((_bin, _args, _options, cb) => { finish = cb; return child; });
  const mac = createMacSignIn('test-helper', run);
  await expect(mac.start('https://example.org')).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
  const done = mac.start(start);
  expect(run.mock.calls[0][1]).toEqual([]);
  expect(child.stdin.read().toString()).toBe(start);
  await expect(mac.start(start)).rejects.toThrow(/open Google/);
  mac.cancel();
  expect(child.kill).toHaveBeenCalledOnce();
  finish(null, '');
  expect(await done).toBeNull();
  child.stdin = new PassThrough();
  const again = mac.start(start);
  finish(null, 'test-code');
  expect(await again).toBe('test-code');
});

it('never forwards native errors or non-code results to the page', async () => {
  for (const [err, result] of [[new Error('internal details'), ''], [null, 'not a code']]) {
    const mac = createMacSignIn('test-helper', (_bin, _args, _opts, cb) => {
      queueMicrotask(() => cb(err, result));
      return { stdin: new PassThrough() };
    });
    await expect(mac.start(start)).rejects.toThrow('Google sign-in did not finish. Try again or sign in with email.');
  }
});

it('includes the session helper and bridge in Mac builds', () => {
  const config = require('../electron-builder.config.js');
  expect(config.mac.extraResources).toContainEqual({ from: 'native/bin/laforge-sign-in', to: 'laforge-sign-in' });
  expect(config.files).toContain('mac-sign-in.js');
});

it('explains a missing helper and allows retry even when no input pipe opened', async () => {
  const run = vi.fn((_bin, _args, _opts, cb) => {
    queueMicrotask(() => cb(Object.assign(new Error('local path'), { code: 'ENOENT' })));
    return { stdin: null };
  });
  const mac = createMacSignIn('missing', run);
  for (let i = 0; i < 2; i++) await expect(mac.start(start)).rejects.toThrow(/missing from this build/);
  expect(run).toHaveBeenCalledTimes(2);
});

it('rebuilds an absent or outdated Mac helper on source startup only', () => {
  const { needsSignInBuild } = require('../scripts/computer-helper.js');
  const fs = require('node:fs');
  const stat = vi.spyOn(fs, 'statSync');
  try {
    expect(needsSignInBuild('win32')).toBe(false);
    stat.mockReturnValueOnce(undefined);
    expect(needsSignInBuild('darwin')).toBe(true);
    stat.mockReturnValueOnce({ mtimeMs: 1 }).mockReturnValueOnce({ mtimeMs: 2 });
    expect(needsSignInBuild('darwin')).toBe(true);
    stat.mockReturnValueOnce({ mtimeMs: 2 }).mockReturnValueOnce({ mtimeMs: 1 });
    expect(needsSignInBuild('darwin')).toBe(false);
  } finally { stat.mockRestore(); }
});
