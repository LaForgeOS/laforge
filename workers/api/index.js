// api.laforgeos.com: LaForge's own address for its Supabase project, so
// sign-in callbacks and the OAuth binding cookie live on a laforgeos.com host
// while api.nicespaceship.ai keeps serving nicespaceship.ai. It forwards to one
// fixed project only, so it can't be used to reach anything else.
export const UPSTREAM = 'https://zacllshbgmnwsmliteqx.supabase.co';

export function upstreamRequest(request) {
  const url = new URL(request.url);
  // Set the parts on the project's URL rather than resolving the path against
  // it: a path like //other.host/ would otherwise resolve to another host.
  const target = new URL(UPSTREAM);
  // OAuth path-based discovery (RFC 8414 and RFC 9728) lives at the
  // resource origin. Forward only the two advertised Control documents.
  const metadata = {
    '/.well-known/oauth-protected-resource/functions/v1/control/mcp': 'oauth-protected-resource',
    '/.well-known/oauth-authorization-server/functions/v1/control': 'oauth-authorization-server',
  }[url.pathname];
  target.pathname = metadata ? '/functions/v1/control/.well-known/' + metadata : url.pathname;
  target.search = url.search;
  // Redirects go back to the browser untouched: OAuth flows answer with 302s
  // whose Location the browser must follow itself.
  return new Request(target, new Request(request, { redirect: 'manual' }));
}

// Supabase sends every page its functions make as plain text, so a sign-in to
// an app that can't go on would show people page code. The *-oauth functions'
// own pages (fixed words, everything they echo escaped) go on as pages again,
// with no script, form or frame allowed in them.
const SIGN_IN = /^\/functions\/v1\/[a-z-]+-oauth\//;
export const PAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export async function asPage(request, response) {
  const plain = /^text\/plain\b/i.test(response.headers.get('Content-Type') || '');
  if (request.method !== 'GET' || !plain || !SIGN_IN.test(new URL(request.url).pathname)) return response;
  const text = await response.text();
  const headers = new Headers(response.headers);
  if (/^\s*<!DOCTYPE html>/i.test(text)) {
    headers.set('Content-Type', 'text/html; charset=utf-8');
    headers.set('Content-Security-Policy', PAGE_POLICY);
  }
  return new Response(text, { status: response.status, headers });
}

export default {
  async fetch(request) {
    return asPage(request, await fetch(upstreamRequest(request)));
  },
};
