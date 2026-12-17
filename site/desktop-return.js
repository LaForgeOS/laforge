/* laforgeos.com/desktop-return: the page the user's browser lands on after
   signing in for the La Forge desktop app. It hands back to the app through
   a laforge:// link (desktop/app-link.js) with only what the app needs:

     ?service=<id>   a connector finished (the server's callback sends people
                     here): laforge://connected?service=<id>. The app asks
                     the server whether it is connected; nothing else is sent.
     ?code=<code>    an account sign-in came back from Supabase (PKCE):
                     laforge://auth?code=<code>. Worth nothing without the
                     verifier the app kept. Taken out of the address after.
     ?error=…        the sign-in failed: the app stops waiting.

   It shows no text from the address: anyone can make a link to this page. */
const DesktopReturn = (() => {
  const SERVICE = /^[a-z][a-z0-9-]{0,39}$/;
  const CODE = /^[A-Za-z0-9._~-]{1,512}$/;

  function linkFor(search, hash) {
    const q = new URLSearchParams(search || '');
    const h = new URLSearchParams(String(hash || '').replace(/^#/, ''));
    const get = (k) => q.get(k) || h.get(k) || '';
    const error = (get('error_description') || get('error')).slice(0, 200);
    const service = get('service');
    if (service) {
      if (!SERVICE.test(service)) return null;
      return { kind: 'connected', ok: !error, link: 'laforge://connected?service=' + service };
    }
    const code = q.get('code');
    if (code) return CODE.test(code) ? { kind: 'auth', ok: true, link: 'laforge://auth?code=' + encodeURIComponent(code), secret: true } : null;
    if (error) return { kind: 'auth', ok: false, link: 'laforge://auth?error=' + encodeURIComponent(error), secret: true };
    return null;
  }

  const WORDS = {
    connected: { true: ['Connected', 'Return to La Forge to use it.'], false: ['Not connected', 'Return to La Forge and try again.'] },
    auth: { true: ['Signed in', 'Return to La Forge to carry on.'], false: ['Sign-in did not finish', 'Return to La Forge and try again.'] },
  };

  function run(loc, go, replaceState) {
    const r = linkFor(loc.search, loc.hash);
    const open = document.getElementById('open-app');
    if (!r) { open.hidden = true; return; }
    const [title, text] = WORDS[r.kind][r.ok];
    document.querySelector('h1').textContent = title;
    document.getElementById('return-text').textContent = text;
    open.setAttribute('href', r.link);
    open.hidden = false;
    // The code has done its job once handed over: keep it out of the
    // address bar and the browser's history.
    if (r.secret) replaceState(null, '', loc.pathname);
    go(r.link);
  }

  return { linkFor, run };
})();

if (typeof document !== 'undefined' && document.currentScript) {
  DesktopReturn.run(window.location, (link) => { window.location.href = link; }, (...a) => history.replaceState(...a));
}
