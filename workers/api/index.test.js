// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { upstreamRequest, UPSTREAM, asPage, PAGE_POLICY } from './index.js';

describe('api.laforgeos.com proxy', () => {
  it('sends the path and query to the Supabase project', () => {
    const req = upstreamRequest(new Request('https://api.laforgeos.com/functions/v1/github-oauth/callback?code=a&state=b'));
    expect(req.url).toBe(UPSTREAM + '/functions/v1/github-oauth/callback?code=a&state=b');
  });

  it('never leaves the project, whatever the path says', () => {
    const req = upstreamRequest(new Request('https://api.laforgeos.com//evil.example/x'));
    expect(new URL(req.url).origin).toBe(UPSTREAM);
  });

  it('keeps method, headers and body, and leaves redirects to the browser', async () => {
    const req = upstreamRequest(new Request('https://api.laforgeos.com/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: 'k', Cookie: '__Host-x=1', 'Content-Type': 'application/json' },
      body: '{"a":1}',
    }));
    expect(req.method).toBe('POST');
    expect(req.headers.get('apikey')).toBe('k');
    expect(req.headers.get('cookie')).toBe('__Host-x=1');
    expect(req.redirect).toBe('manual');
    expect(await req.text()).toBe('{"a":1}');
  });
});

describe('the pages of a sign-in to an app', () => {
  // As Supabase sends them: page code, called plain text.
  const page = '\n    <!DOCTYPE html><html><head><title>Access Denied</title></head><body><h1>Access Denied</h1></body></html>';
  const sent = (body, headers = {}) => new Response(body, { status: 400, headers: {
    'Content-Type': 'text/plain', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff', ...headers } });
  const get = (path) => new Request('https://api.laforgeos.com' + path);

  it('are shown as pages, with nothing in them allowed to run', async () => {
    const res = await asPage(get('/functions/v1/google-oauth/callback?error=access_denied'), sent(page));
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toBe(PAGE_POLICY);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(PAGE_POLICY).toMatch(/^default-src 'none';/);
    expect(PAGE_POLICY).not.toContain('script-src');
    expect(await res.text()).toBe(page);
  });

  it('leaves everything else as it came', async () => {
    const same = [
      [get('/functions/v1/browser-proxy/x'), sent(page)],
      [get('/storage/v1/object/public/x/google-oauth/y.html'), sent(page)],
      [get('/functions/v1/google-oauth/start'), sent('{"error":"x"}', { 'Content-Type': 'application/json' })],
      [new Request('https://api.laforgeos.com/functions/v1/google-oauth/claim', { method: 'POST', body: '{}' }), sent(page)],
    ];
    for (const [req, res] of same) expect(await asPage(req, res)).toBe(res);
    const words = await asPage(get('/functions/v1/google-oauth/nowhere'), sent('Unknown route'));
    expect(words.headers.get('content-type')).toBe('text/plain');
    expect(await words.text()).toBe('Unknown route');
  });

  it('keeps a redirect a redirect', async () => {
    const moved = new Response(null, { status: 302, headers: { Location: 'https://laforgeos.com/app/' } });
    expect(await asPage(get('/functions/v1/google-oauth/callback?code=a'), moved)).toBe(moved);
  });
});

describe('Control OAuth discovery', () => {
  it.each([['oauth-protected-resource','/mcp'], ['oauth-authorization-server','']])('routes %s only for Control', (key, suffix) => {
    const path = '/.well-known/' + key + '/functions/v1/control' + suffix;
    const send = p => upstreamRequest(new Request('https://api.laforgeos.com' + p)).url;
    expect(send(path)).toBe(UPSTREAM + '/functions/v1/control/.well-known/' + key);
    expect(send(path + '/another')).toBe(UPSTREAM + path + '/another');
  });
});
