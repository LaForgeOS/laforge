/* ═══════════════════════════════════════════════════════════════════
   LaForge — laforge:// links in the desktop app
   Mac Google sign-in has its own system session. Other sign-ins return
   through a laforge:// link (desktop/app-link.js). Any web page can open
   such a link, so nothing in one is trusted:
     connected  a connector finished: IntegrationsView claims the sign-in
                the server holds for it (only this app's user can), then
                reloads its connections and says so only if the server
                has the row.
     auth       an account sign-in came back with a code. It is used only
                while a sign-in started here waits, and only with the PKCE
                verifier this page made, so a code from anywhere else fails.
   In a browser or the phone app there is no window.NiceDesktop.appLinks and
   nothing here runs.
═══════════════════════════════════════════════════════════════════ */

const DesktopLinks = (() => {
  // The web page the browser lands on after the provider's sign-in. It
  // forwards ?code=… to laforge://auth (site/desktop-return.html). Supabase
  // only sends people to addresses on its allow list: this one must be there.
  const RETURN_URL = 'https://laforgeos.com/desktop-return';

  let _started = false;
  let _macPending = false;
  let _waiter = null; // the sign-in waiting for its laforge://auth link
  // Claims already handed on. The return page opens the app itself and also
  // has a button with the same link: a second claim would be refused as
  // expired, right after the first had connected.
  const _claims = new Set();

  const _desk = () => {
    const d = typeof window !== 'undefined' ? window.NiceDesktop : null;
    return d && d.appLinks && typeof d.appLinks.take === 'function' ? d : null;
  };

  function isDesktop() { return !!_desk(); }

  /** Starts taking links: those that came before the page did, then each new one. */
  function start() {
    const d = _desk();
    if (!d || _started) return;
    _started = true;
    d.appLinks.onLink(_drain);
    _drain();
  }

  async function _drain() {
    const d = _desk();
    if (!d) return;
    let links = [];
    try { links = await d.appLinks.take(); } catch (_) { return; }
    for (const link of Array.isArray(links) ? links : []) _handle(link);
  }

  function _handle(link) {
    if (!link || typeof link !== 'object') return;
    if (link.kind === 'connected') {
      if (link.claim) {
        if (_claims.has(link.claim)) return;
        _claims.add(link.claim);
      }
      if (typeof IntegrationsView !== 'undefined' && typeof IntegrationsView.desktopConnected === 'function') {
        IntegrationsView.desktopConnected(link.service, link.claim, link.declined === true);
      }
      return;
    }
    if (link.kind === 'auth' && _waiter) {
      const w = _waiter;
      _waiter = null;
      if (link.code) { w.resolve(link.code); return; }
      // What the link gives as the reason may be any web page's words.
      console.warn('[DesktopLinks] sign-in not finished:', link.error);
      w.reject(new Error("Sign-in didn't finish. Try again."));
    }
  }

  /**
   * Google or Microsoft ('azure') sign-in: Supabase gives the
   * provider's address with a PKCE challenge, the user's browser opens it,
   * and the code it hands back is exchanged here, with the verifier only this
   * page has, for a session that then signs the app in. Resolves true once
   * signed in, false when a newer sign-in took over; throws on a failure.
   */
  async function signIn(client, provider) {
    const desktop = _desk();
    if (!desktop) throw new Error('Not in the desktop app.');
    start();
    // A Mac system session delivers its own callback directly. Do not also
    // accept a global laforge:// link or start a second exchange on a double tap.
    if (_macPending) return false;
    const mac = desktop.platform === 'darwin' && provider === 'google';
    if (mac) {
      if (!desktop.appLinks.googleSignIn) throw new Error('Restart LaForge or sign in with email.');
      if (_waiter) { _waiter.resolve(null); _waiter = null; }
      _macPending = true;
      try { return await _signIn(client, provider, desktop.appLinks.googleSignIn); }
      finally { _macPending = false; }
    }
    return _signIn(client, provider);
  }

  async function _signIn(client, provider, macSignIn) {
    const pk = SB.pkceClient();
    if (!pk) throw new Error('Service unavailable');
    const { data, error } = await pk.auth.signInWithOAuth({
      provider,
      options: { ...(provider === 'azure' ? { scopes: 'email' } : {}), redirectTo: macSignIn ? 'com.laforgeos.app://auth' : RETURN_URL, skipBrowserRedirect: true },
    });
    if (error) throw error;
    if (!data || typeof data.url !== 'string' || !data.url.startsWith('https://')) throw new Error('Could not start signing in. Try again.');
    // A sign-in left unfinished in the browser gives way to this one.
    if (_waiter) _waiter.resolve(null);
    const code = macSignIn ? await macSignIn(data.url) : await new Promise((resolve, reject) => {
      _waiter = { resolve, reject };
      // The desktop opens an https link the page opens in the user's
      // default browser (main.js, setWindowOpenHandler).
      window.open(data.url, '_blank', 'noopener');
    });
    if (!code) return false;
    // Email sign-in may have completed while the system browser was open
    // or while the exchange was in flight. Never replace that session.
    if (macSignIn && await _signedIn(client)) return false;
    const { data: got, error: e } = await pk.auth.exchangeCodeForSession(code);
    if (e) throw e;
    const s = got && got.session;
    if (!s || !s.access_token || !s.refresh_token) throw new Error("Sign-in didn't finish. Try again.");
    if (macSignIn && await _signedIn(client)) return false;
    const { error: e2 } = await client.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
    if (e2) throw e2;
    return true;
  }

  async function _signedIn(client) {
    const { data, error } = await client.auth.getSession();
    if (error || data?.session === undefined) throw new Error("Sign-in didn't finish. Try again.");
    return !!data.session;
  }

  function _reset() { _macPending = false; _started = false; _waiter = null; _claims.clear(); }

  // After every script has run, so IntegrationsView is there for a link
  // that started the app.
  if (typeof document !== 'undefined' && document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else if (typeof window !== 'undefined') start();

  return { isDesktop, start, signIn, get pending() { return _macPending; }, RETURN_URL, _handle, _reset };
})();
