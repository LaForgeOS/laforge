/* ═══════════════════════════════════════════════════════════════════
   BrowserTools — Reads a web page through the server (browser-proxy),
   for the links in a chat (chat-browse.js).
   ═══════════════════════════════════════════════════════════════════ */
const BrowserTools = (() => {

  /* ── State ── */
  const _pageCache = {};

  /* ── Config ── */
  const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
  const PAGE_WAIT = 30000;         // the server itself gives a page 15 seconds
  const TOO_LONG = 'The page took too long to load.';

  /* ── Core fetch ── */
  /** The page's { url, title, text, links, … }. */
  async function fetchPage(url) {
    const cached = _pageCache[url];
    if (cached && Date.now() - cached._ts < CACHE_TTL) return cached;

    if (typeof SB === 'undefined' || !SB.client) {
      throw new Error('Sign in to read pages.');
    }

    const supabaseUrl = SB.client.supabaseUrl || SB.client._supabaseUrl || '';

    const { data: { session } } = await SB.client.auth.getSession();
    if (!session?.access_token) throw new Error('Sign in to read pages.');

    const res = await Utils.fetchWithin(`${supabaseUrl}/functions/v1/browser-proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ url })
    }, PAGE_WAIT).catch((err) => {
      throw new Error(err && err.name === 'AbortError' ? TOO_LONG : Utils.plainError(err));
    });

    // Why not, in words: a model reads this under a link it was given.
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.error) {
      const said = String((data && data.error) || '');
      const type = said.match(/^Unsupported content-type: ([^;]+)/);
      throw new Error(res.status === 401 ? 'Sign in again to read pages.'
        : type ? `It is a file (${type[1]}), not a page.`
        : /aborted/.test(said) ? TOO_LONG
        : Utils.plainError(said, 'The site did not answer.'));
    }

    data._ts = Date.now();
    _pageCache[url] = data;
    return data;
  }

  return { fetchPage };
})();
