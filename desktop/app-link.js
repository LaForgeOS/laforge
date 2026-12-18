/* laforge:// links: how the user's browser hands a sign-in back to the
   desktop app. Any web page can open such a link, so nothing in it works
   on its own and the app trusts nothing in it:

     laforge://connected?service=<id>[&claim=<id>]
                                        a connector finished signing in. With
                                        a claim, the server holds the sign-in
                                        until the app, signed in as the user it
                                        was started for, claims it. The page
                                        then reloads its connections and says
                                        so only when the server has the row.
     laforge://connected?service=<id>&declined=1
                                        the user said no on the provider's
                                        page: the page says it didn't connect.
     laforge://auth?code=<code>         an account sign-in came back. The code
                                        is worth nothing without the PKCE
                                        verifier the page kept, and is used
                                        only while a sign-in it started waits.
     laforge://auth?error=<text>        the provider or Supabase said no.

   Anything else is ignored. */

const SCHEME = 'laforge';
const SERVICE = /^[a-z][a-z0-9-]{0,39}$/;
const CODE = /^[A-Za-z0-9._~-]{1,512}$/;
const CLAIM = /^[A-Za-z0-9_-]{43}$/;
const MAX_LENGTH = 2048;

/** { kind: 'connected', service[, claim | declined] } | { kind: 'auth', code } | { kind: 'auth', error } | null */
function parseAppLink(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_LENGTH) return null;
  let u;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== SCHEME + ':' || u.username || u.password) return null;
  // laforge://auth?… parses with host 'auth'; laforge:auth?… with the path.
  const what = (u.host || u.pathname.replace(/^\/+/, '')).replace(/\/+$/, '').toLowerCase();
  const q = u.searchParams;
  if (what === 'connected') {
    const service = q.get('service') || '';
    if (!SERVICE.test(service)) return null;
    if (q.get('declined') === '1') return { kind: 'connected', service, declined: true };
    const claim = q.get('claim') || '';
    return CLAIM.test(claim) ? { kind: 'connected', service, claim } : { kind: 'connected', service };
  }
  if (what === 'auth') {
    const code = q.get('code') || '';
    if (CODE.test(code)) return { kind: 'auth', code };
    const error = q.get('error_description') || q.get('error') || '';
    if (error) return { kind: 'auth', error: error.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 200) };
  }
  return null;
}

/** The laforge:// link among a launch's arguments (Windows and Linux hand
 *  the link to a new process this way), or null. */
function linkFromArgv(argv) {
  if (!Array.isArray(argv)) return null;
  const hit = argv.find(a => typeof a === 'string' && a.toLowerCase().startsWith(SCHEME + ':'));
  return hit || null;
}

/** Links that came in before the page could take them, and after: the page
 *  takes them all at once (take()), so one that arrives while it starts is
 *  neither lost nor handled twice. Keeps the newest few. */
function createLinkQueue(limit = 10) {
  let items = [];
  return {
    push(link) { if (link) { items.push(link); if (items.length > limit) items = items.slice(-limit); } },
    take() { const out = items; items = []; return out; },
    get size() { return items.length; },
  };
}

/** The server's one-time start link for a connector, as the app may open it:
 *  on the API host, under that connector's own function, nothing else. */
function isStartLink(url, apiBase, service) {
  if (typeof url !== 'string' || !SERVICE.test(String(service || ''))) return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  const base = new URL(apiBase);
  return u.protocol === 'https:' && u.host === base.host && !u.username && !u.password
    && u.pathname.startsWith('/functions/v1/' + service + '-oauth/');
}

module.exports = { SCHEME, SERVICE, CLAIM, parseAppLink, linkFromArgv, createLinkQueue, isStartLink };
