// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { parseAppLink, linkFromArgv, createLinkQueue, isStartLink } = require('../app-link.js');

describe('laforge:// links', () => {
  it('reads a finished connector and a sign-in code', () => {
    expect(parseAppLink('laforge://connected?service=stripe')).toEqual({ kind: 'connected', service: 'stripe' });
    expect(parseAppLink('laforge://connected/?service=cf-browser')).toEqual({ kind: 'connected', service: 'cf-browser' });
    const claim = 'A'.repeat(42) + '_';
    expect(parseAppLink('laforge://connected?service=stripe&claim=' + claim)).toEqual({ kind: 'connected', service: 'stripe', claim });
    // A claim that isn't one is left off, not trusted.
    expect(parseAppLink('laforge://connected?service=stripe&claim=short')).toEqual({ kind: 'connected', service: 'stripe' });
    // Declined at the provider: said so, and never with a claim.
    expect(parseAppLink('laforge://connected?service=stripe&declined=1')).toEqual({ kind: 'connected', service: 'stripe', declined: true });
    expect(parseAppLink('laforge://connected?service=stripe&declined=1&claim=' + claim)).toEqual({ kind: 'connected', service: 'stripe', declined: true });
    expect(parseAppLink('laforge://auth?code=3f1b6c2e-9a7d-4c1e-8b2a-0d5e6f7a8b9c')).toEqual({ kind: 'auth', code: '3f1b6c2e-9a7d-4c1e-8b2a-0d5e6f7a8b9c' });
    expect(parseAppLink('LAFORGE://auth?error=access_denied&error_description=The+user+said+no')).toEqual({ kind: 'auth', error: 'The user said no' });
  });

  it('ignores other schemes, other paths and anything odd in them', () => {
    for (const bad of [
      'nice://app/app/', 'https://laforgeos.com/desktop-return?service=stripe', 'laforge://open?url=https://evil.example',
      'laforge://connected', 'laforge://connected?service=../../x', 'laforge://connected?service=Stripe%0A',
      'laforge://auth', 'laforge://auth?code=a%20b', 'laforge://user:pw@auth?code=abc',
      'laforge://connected?service=' + 'a'.repeat(41), 'laforge://auth?code=' + 'a'.repeat(3000), null, 42,
    ]) expect(parseAppLink(bad), String(bad)).toBeNull();
  });

  it('finds the link among a launch\'s arguments', () => {
    expect(linkFromArgv(['C:\\La Forge\\La Forge.exe', '--allow-file-access', 'laforge://auth?code=abc'])).toBe('laforge://auth?code=abc');
    expect(linkFromArgv(['/usr/bin/laforge', '.'])).toBeNull();
    expect(linkFromArgv(undefined)).toBeNull();
  });

  it('keeps links until the page takes them, each once, and only the newest few', () => {
    const q = createLinkQueue(2);
    q.push({ kind: 'connected', service: 'a' });
    q.push(null);
    q.push({ kind: 'connected', service: 'b' });
    q.push({ kind: 'connected', service: 'c' });
    expect(q.take().map(l => l.service)).toEqual(['b', 'c']);
    expect(q.take()).toEqual([]);
  });

  it('opens only the connector\'s own start link on the API host', () => {
    const api = 'https://api.laforgeos.com';
    expect(isStartLink('https://api.laforgeos.com/functions/v1/stripe-oauth/begin?ticket=abc', api, 'stripe')).toBe(true);
    expect(isStartLink('https://connect.stripe.com/oauth/authorize?x=1', api, 'stripe')).toBe(false);
    expect(isStartLink('https://api.laforgeos.com/functions/v1/github-oauth/begin?ticket=abc', api, 'stripe')).toBe(false);
    expect(isStartLink('http://api.laforgeos.com/functions/v1/stripe-oauth/begin', api, 'stripe')).toBe(false);
    expect(isStartLink('https://api.laforgeos.com.evil.example/functions/v1/stripe-oauth/begin', api, 'stripe')).toBe(false);
    expect(isStartLink('https://x@api.laforgeos.com/functions/v1/stripe-oauth/begin', api, 'stripe')).toBe(false);
    expect(isStartLink('file:///etc/passwd', api, 'stripe')).toBe(false);
  });
});
