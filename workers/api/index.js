// api.laforgeos.com: La Forge's own address for its Supabase project, so
// sign-in callbacks and the OAuth binding cookie live on a laforgeos.com host
// while api.nicespaceship.ai keeps serving nicespaceship.ai. It forwards to one
// fixed project only, so it can't be used to reach anything else.
export const UPSTREAM = 'https://zacllshbgmnwsmliteqx.supabase.co';

export function upstreamRequest(request) {
  const url = new URL(request.url);
  // Set the parts on the project's URL rather than resolving the path against
  // it: a path like //other.host/ would otherwise resolve to another host.
  const target = new URL(UPSTREAM);
  target.pathname = url.pathname;
  target.search = url.search;
  // Redirects go back to the browser untouched: OAuth flows answer with 302s
  // whose Location the browser must follow itself.
  return new Request(target, new Request(request, { redirect: 'manual' }));
}

export default {
  fetch(request) {
    return fetch(upstreamRequest(request));
  },
};
