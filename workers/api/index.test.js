// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { upstreamRequest, UPSTREAM } from './index.js';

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
