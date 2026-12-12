/* ═══════════════════════════════════════════════════════════════════
   La Forge — the iPhone and iPad app
   The phone app (mobile/, Capacitor) runs this same page in a native web
   view, which sets window.Capacitor. In a browser or the desktop app
   NativeApp.isApp() is false and nothing here runs.
═══════════════════════════════════════════════════════════════════ */

const NativeApp = (() => {
  // Where Google and GitHub send the sign-in back to: the app's own
  // address, which Apple's sign-in sheet watches for (WebAuthPlugin in
  // mobile/ios/App/App/CapacitorView.swift).
  const SCHEME = 'com.laforgeos.app';
  const RETURN_URL = SCHEME + '://auth';

  function _cap() {
    const cap = typeof window !== 'undefined' ? window.Capacitor : null;
    return cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform() ? cap : null;
  }

  function isApp() { return !!_cap(); }

  /** 'ios' or 'android' in the phone app, else ''. */
  function platform() {
    const cap = _cap();
    return cap && typeof cap.getPlatform === 'function' ? cap.getPlatform() : '';
  }

  /* The session in the address the sign-in came back to: tokens in the
     '#…' part (Supabase's implicit flow) or a ?code= (its PKCE flow), or
     the provider's error. */
  function _readReturn(raw) {
    const url = new URL(raw);
    const hash = new URLSearchParams(url.hash.replace(/^#/, ''));
    const query = url.searchParams;
    const error = hash.get('error_description') || query.get('error_description') || hash.get('error') || query.get('error');
    return {
      error,
      code: query.get('code'),
      access_token: hash.get('access_token'),
      refresh_token: hash.get('refresh_token'),
    };
  }

  /**
   * Google or GitHub sign-in in the phone app: Supabase gives the provider's
   * address without leaving the page, Apple's sign-in sheet opens it, and
   * the session it brings back signs the page in. Resolves false when the
   * person closes the sheet, true once signed in; throws on any other failure.
   */
  async function signIn(client, provider) {
    const cap = _cap();
    if (!cap) throw new Error('Not in the app.');
    const { data, error } = await client.auth.signInWithOAuth({
      provider,
      options: { redirectTo: RETURN_URL, skipBrowserRedirect: true },
    });
    if (error) throw error;
    let back;
    try {
      back = await cap.nativePromise('WebAuth', 'start', { url: data.url, callbackScheme: SCHEME });
    } catch (err) {
      if (err && err.code === 'CANCELED') return false;
      throw err;
    }
    const r = _readReturn(back.url);
    if (r.error) throw new Error(r.error);
    if (r.code) {
      const { error: e } = await client.auth.exchangeCodeForSession(r.code);
      if (e) throw e;
      return true;
    }
    if (!r.access_token || !r.refresh_token) throw new Error("Sign-in didn't finish. Try again.");
    const { error: e } = await client.auth.setSession({ access_token: r.access_token, refresh_token: r.refresh_token });
    if (e) throw e;
    return true;
  }

  return { isApp, platform, signIn, RETURN_URL, _readReturn };
})();
