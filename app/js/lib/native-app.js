/* ═══════════════════════════════════════════════════════════════════
   La Forge — the phone and tablet app (iPhone, iPad and Android)
   The app (mobile/, Capacitor) runs this same page in a native web view,
   which sets window.Capacitor. In a browser or the desktop app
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

  function _base64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] || '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  /**
   * Gives the user a file to keep, where a web view has no downloads: on
   * iPhone and iPad the share sheet (Save to Files, Save Image), on Android
   * its own Save as (SaveFilePlugin in mobile/android). Resolves false when
   * the person closes it without saving; throws when it can't be saved.
   */
  async function save(name, blob) {
    const cap = _cap();
    if (!cap) throw new Error('Not in the app.');
    if (platform() === 'android') {
      const type = String(blob.type || '').split(';')[0] || 'application/octet-stream';
      try {
        await cap.nativePromise('SaveFile', 'save', { name, type, data: await _base64(blob) });
        return true;
      } catch (err) {
        if (err && err.code === 'CANCELED') return false;
        throw err;
      }
    }
    try {
      await navigator.share({ files: [new File([blob], name, { type: blob.type })] });
      return true;
    } catch (err) {
      if (err && err.name === 'AbortError') return false;
      throw err;
    }
  }

  /* A colour as [r, g, b] (0-255), from #rgb, #rrggbb or rgb()/rgba(); null
     otherwise, and for a transparent one, which has no colour to read. */
  function _rgb(c) {
    const v = String(c || '').trim();
    let m = v.match(/^#([0-9a-f]{3})$/i);
    if (m) return [...m[1]].map(h => parseInt(h + h, 16));
    m = v.match(/^#([0-9a-f]{6})/i);
    if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
    m = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?/i);
    if (!m || (m[4] !== undefined && +m[4] === 0)) return null;
    return [+m[1], +m[2], +m[3]];
  }

  /* Whether light text reads better on this colour than dark: its relative
     luminance (WCAG) is under 0.179, where the two contrast alike. */
  function _isDark(c) {
    const rgb = _rgb(c);
    if (!rgb) return false;
    const [r, g, b] = rgb.map(x => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.179;
  }

  /* The page's own background (--bg), as the browser resolves it. */
  function _pageColour() {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;width:0;height:0;background:var(--bg)';
    document.documentElement.appendChild(probe);
    const resolved = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return _rgb(resolved) ? resolved : getComputedStyle(document.documentElement).getPropertyValue('--bg');
  }

  /**
   * The status bar's icons (and, on Android, the navigation bar's) follow the
   * page, not the phone: with the phone in dark mode and a light theme, the
   * system's white icons vanished on the page's white. Dark icons on a light
   * page, light on a dark one; called at start and on each change of theme.
   */
  function matchBars() {
    const cap = _cap();
    const bars = cap && cap.Plugins && cap.Plugins.SystemBars;
    if (!bars || typeof bars.setStyle !== 'function') return;
    // DARK is Capacitor's style for a dark page: light icons.
    Promise.resolve(bars.setStyle({ style: _isDark(_pageColour()) ? 'DARK' : 'LIGHT' })).catch(() => {});
  }

  /* Closes what lies on top of the page, as Escape does from a keyboard:
     whatever is open answers the key, and says so by taking it. A menu that
     only listens to itself is asked where the key did not start inside it. */
  function _closeTop() {
    const press = (at) => {
      const key = new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true });
      at.dispatchEvent(key);
      return key.defaultPrevented;
    };
    if (press(document.activeElement || document.body)) return true;
    // The browser's own window closes on a real key only: it is asked as
    // the browser asks it, and one that says no stays.
    const box = [...document.querySelectorAll('dialog[open]')].pop();
    if (box) {
      if (box.dispatchEvent(new Event('cancel', { cancelable: true }))) box.close();
      return true;
    }
    const open = [...document.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"], [aria-modal="true"]')].filter(n => n.getClientRects().length);
    if (open.length && press(open[open.length - 1])) return true;
    // The panel beside a chat covers it on a phone, and closes by its button.
    const side = document.querySelector('.nc-side');
    const shut = side && getComputedStyle(side).position === 'absolute' && side.querySelector('[data-act="side-close"], [data-act="artifact-close"]');
    if (shut) shut.click();
    return !!shut;
  }

  /**
   * Android's Back, its button or a swipe in from the side. The web view by
   * itself takes it as "one page back" whatever is open over the page. Here
   * it first closes the window, menu or panel on top. With none open it goes
   * a page back, and from the first page it leaves the app, which waits
   * where it was.
   */
  function followBack() {
    const app = platform() === 'android' && _cap().Plugins && _cap().Plugins.App;
    if (!app || typeof app.addListener !== 'function') return;
    app.addListener('backButton', (e) => {
      if (_closeTop()) return;
      if (e && e.canGoBack) history.back();
      else if (typeof app.minimizeApp === 'function') Promise.resolve(app.minimizeApp()).catch(() => {});
    });
  }

  return { isApp, platform, signIn, save, matchBars, followBack, RETURN_URL, _readReturn, _isDark };
})();
