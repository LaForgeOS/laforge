/* ═══════════════════════════════════════════════════════════════════
   NICE — Auth Modal
   The sign-in page (ProfileView), opened over any view: the same layout
   and styles, in a window that covers the page under its header.
   Call AuthModal.open() to show, AuthModal.close() to hide.
═══════════════════════════════════════════════════════════════════ */

const AuthModal = (() => {
  let _overlay = null;
  let _release = null; // lets go of the keyboard when the dialog closes
  let _giveBack = null; // returns the centerpiece to the page (CoreReactor.borrow)
  let _unplace = null;  // stops following the header and the on-screen keyboard

  // Where OAuth and password-reset links land. No '#': Supabase appends its
  // tokens as a '#access_token=…' fragment, and a second '#' hides them from
  // the client, so the sign-in silently fails. _authStashReturn() restores the
  // user's route after sign-in instead.
  const RETURN_URL = location.origin + '/app/';

  // The shortest password a new or changed one may be. Supabase Auth's
  // minimum_password_length is the rule; this only says so before asking.
  const MIN_PASSWORD = 8;
  const MIN_PASSWORD_TEXT = `Use at least ${MIN_PASSWORD} characters.`;
  const BRAND = `
          <div class="auth-brand">
            <span class="auth-logo" role="img" aria-label="LaForge"></span>
            <span>The open-source AI workspace</span>
          </div>`;
  // The foot of the sign-in page and of this window.
  const FOOT = `
          <div class="auth-foot">
            <p>LaForge open source · Apache 2.0</p>
            <nav class="auth-foot-links" aria-label="Legal">
              <a class="auth-foot-link" href="https://laforgeos.com/privacy" target="_blank" rel="noopener noreferrer">Privacy</a>
              <a class="auth-foot-link" href="https://laforgeos.com/terms" target="_blank" rel="noopener noreferrer">Terms</a>
            </nav>
          </div>`;
  // Said to everyone who signs up: an address that has an account already gets
  // no email, and the server doesn't say which it was.
  const SIGNED_UP = 'Check your email to confirm your account. Already have one? Sign in instead.';
  const HEADINGS = { signin: 'Sign in to LaForge', signup: 'Create your LaForge account' };

  /* `message` says what needs an account. A screen reader hears it; on
     screen the form speaks for itself, unless the window came up with
     nothing pressed: then `opts.show` puts the reason above the form. */
  function open(message, opts = {}) {
    if (_overlay) { _tell(message, opts.show); return; }
    _show(`
        <h2 class="sr-only" id="am-heading">${HEADINGS.signin}</h2>
        <p class="sr-only" id="am-why">Sign in to continue</p>
        <div class="auth-core" aria-hidden="true"></div>
        ${BRAND}
        <div class="auth-tabs">
          <button type="button" class="auth-tab active" data-tab="signin" aria-pressed="true">Sign in</button>
          <button type="button" class="auth-tab" data-tab="signup" aria-pressed="false">Sign up</button>
        </div>

        <form class="auth-form" id="am-form-signin">
          <div class="auth-field">
            <label for="am-si-email">Email</label>
            <input type="email" id="am-si-email" required autocomplete="email" placeholder="you@example.com" />
          </div>
          <div class="auth-field">
            <label for="am-si-pass">Password</label>
            <input type="password" id="am-si-pass" required autocomplete="current-password" placeholder="Enter password" />
          </div>
          <div class="auth-row">
            <label class="auth-remember">
              <input type="checkbox" id="am-si-remember" checked />
              <span>Keep me signed in</span>
            </label>
            <button type="button" class="auth-link" id="am-forgot-btn">Forgot password?</button>
          </div>
          <div class="auth-error" id="am-si-error" role="status"></div>
          <button type="submit" class="auth-submit" id="am-si-btn">Sign in</button>
          <div class="auth-divider"><span>or</span></div>
          <div class="auth-providers">
            <button type="button" class="auth-google-btn" id="am-google-btn" title="Google">
              <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#4285F4" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#34A853" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#EA4335" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
              <span class="sr-only">Sign in with Google</span>
            </button>
          </div>
        </form>

        <form class="auth-form" id="am-form-signup" style="display:none">
          <div class="auth-field">
            <label for="am-su-name">Display name</label>
            <input type="text" id="am-su-name" required maxlength="300" autocomplete="name" placeholder="Your name" />
          </div>
          <div class="auth-field">
            <label for="am-su-email">Email</label>
            <input type="email" id="am-su-email" required autocomplete="email" placeholder="you@example.com" />
          </div>
          <div class="auth-field">
            <label for="am-su-pass">Password</label>
            <input type="password" id="am-su-pass" required minlength="${MIN_PASSWORD}" autocomplete="new-password" placeholder="At least ${MIN_PASSWORD} characters" />
          </div>
          <label class="auth-accept">
            <input type="checkbox" id="am-su-accept" required />
            <span>I agree to the <a href="https://laforgeos.com/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a> and <a href="https://laforgeos.com/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</span>
          </label>
          <div class="auth-error" id="am-su-error" role="status"></div>
          <button type="submit" class="auth-submit" id="am-su-btn">Create account</button>
          <div class="auth-divider"><span>or</span></div>
          <div class="auth-providers">
            <button type="button" class="auth-google-btn" id="am-google-btn-su" title="Google">
              <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#4285F4" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#34A853" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#EA4335" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
              <span class="sr-only">Sign up with Google</span>
            </button>
          </div>
        </form>`);
    _tell(message, opts.show);
    _bind();
    _hold('#am-si-email');
  }

  function _tell(message, show) {
    const why = document.getElementById('am-why');
    // The new-password form says its own.
    if (!why || !message || !document.getElementById('am-form-signin')) return;
    why.textContent = message;
    why.className = show ? 'auth-sub' : 'sr-only';
    // Shown, it stands by the switch it is about; the picture is over both.
    if (show) _overlay.querySelector('.auth-tabs').before(why);
  }

  // The window: the sign-in page's own layout (.auth-wrap, .auth-card,
  // .auth-core) around `form`, over everything below the page's header.
  function _show(form) {
    _overlay = document.createElement('div');
    _overlay.className = 'auth-modal-overlay open';
    _overlay.innerHTML = `
      <div class="auth-modal" role="dialog" aria-modal="true" aria-labelledby="am-heading" aria-describedby="am-why">
        <div class="auth-wrap">
          <button type="button" class="auth-modal-close" aria-label="Close">${Utils.icon('x', 'icon-sm')}</button>
          <div class="auth-card">${form}
          </div>${FOOT}
        </div>
      </div>
    `;
    document.body.appendChild(_overlay);
    _overlay.querySelector('.auth-modal-close').addEventListener('click', close);
    // What the window leaves in view, the header and the menu, is behind it:
    // a press there closes it.
    _overlay.addEventListener('click', e => { if (e.target === _overlay) close(); });
    _unplace = _place(_overlay);
    if (typeof CoreReactor !== 'undefined') _giveBack = CoreReactor.borrow(_overlay.querySelector('.auth-core'));
  }

  // Keeps the window under the page's header, whose height changes with
  // the page and its width, and above the on-screen keyboard, which covers
  // a page without resizing it: the form then scrolls all the way.
  function _place(overlay) {
    const vv = window.visualViewport;
    let kb = 0;
    const put = () => {
      const head = [...document.querySelectorAll('.app-main :is(.page-head, .nc-head, .code-chat-hdr, .voice-head)')].find(n => n.getClientRects().length);
      overlay.style.setProperty('--auth-top', (head ? Math.round(head.getBoundingClientRect().bottom) : 0) + 'px');
      // Zoomed in, the screen shows part of the page with no keyboard up.
      const now = vv && vv.scale < 1.05 ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
      if (now === kb) return;
      overlay.style.setProperty('--auth-kb', now + 'px');
      const field = document.activeElement;
      if (now > kb && field && overlay.contains(field) && field.scrollIntoView) field.scrollIntoView({ block: 'nearest' });
      kb = now;
    };
    put();
    const main = document.querySelector('.app-main');
    const watch = main && typeof ResizeObserver === 'function' ? new ResizeObserver(put) : null;
    if (watch) watch.observe(main);
    window.addEventListener('resize', put);
    if (vv) for (const t of ['resize', 'scroll']) vv.addEventListener(t, put);
    return () => {
      if (watch) watch.disconnect();
      window.removeEventListener('resize', put);
      if (vv) for (const t of ['resize', 'scroll']) vv.removeEventListener(t, put);
    };
  }

  // The dialog has the keyboard while it is up: Tab stays inside, Escape
  // closes it, and focus goes back to where it was (Utils.holdFocus). With
  // a mouse or trackpad focus starts in the first field; on a touch screen
  // it starts on the dialog itself, so the on-screen keyboard does not
  // cover the other ways to sign in before anything is chosen.
  function _hold(field) {
    if (typeof Utils === 'undefined' || !Utils.holdFocus) return;
    const box = _overlay.querySelector('.auth-modal');
    const fine = !window.matchMedia || window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!fine) box.setAttribute('tabindex', '-1');
    _release = Utils.holdFocus(box, { onEscape: close, first: fine ? field : box });
  }

  function close() {
    if (_unplace) { _unplace(); _unplace = null; }
    if (_giveBack) { _giveBack(); _giveBack = null; }
    if (_overlay) {
      _overlay.classList.remove('open');
      _overlay.remove();
      _overlay = null;
    }
    if (_release) { _release(); _release = null; }
  }

  function _bind() {
    _overlay.querySelectorAll('.auth-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        _overlay.querySelectorAll('.auth-tab').forEach(t => { t.classList.toggle('active', t === tab); t.setAttribute('aria-pressed', String(t === tab)); });
        document.getElementById('am-form-signin').style.display = tab.dataset.tab === 'signin' ? '' : 'none';
        document.getElementById('am-form-signup').style.display = tab.dataset.tab === 'signup' ? '' : 'none';
        document.getElementById('am-heading').textContent = HEADINGS[tab.dataset.tab] || HEADINGS.signin;
      });
    });

    document.getElementById('am-form-signin').addEventListener('submit', _handleSignIn);
    document.getElementById('am-form-signup').addEventListener('submit', _handleSignUp);
    document.getElementById('am-forgot-btn').addEventListener('click', _handleForgotPassword);
    offerMicrosoft(_overlay, signup => _handleOAuth('azure', 'Microsoft', signup));
    document.getElementById('am-google-btn').addEventListener('click', () => _handleOAuth('google', 'Google', false));
    document.getElementById('am-google-btn-su').addEventListener('click', () => _handleOAuth('google', 'Google', true));
  }

  // Microsoft sign-in is independent of the Microsoft 365 connector. Older
  // servers reject a disabled provider on a raw error page. Only offer it
  // after the public sign-in settings say it is available.
  let _microsoftCheck = null;
  async function _microsoftEnabled() {
    const res = await Utils.fetchWithin(SB._url + '/auth/v1/settings', {
      headers: { apikey: SB._key }, cache: 'no-store',
    }, 5000);
    return res.ok && (await res.json())?.external?.azure === true;
  }

  // Recheck only forms still on screen when the connection returns. The
  // listener holds no reference to a dialog that has since been closed.
  const _retryMicrosoft = new WeakMap();
  function _backOnline() {
    for (const row of document.querySelectorAll('.auth-providers')) {
      const retry = _retryMicrosoft.get(row);
      if (!retry) continue;
      _retryMicrosoft.delete(row);
      retry();
    }
  }

  async function offerMicrosoft(root, start) {
    const rows = root.querySelectorAll('.auth-providers');
    if (!rows.length || !SB._url || !SB._key) return;
    try {
      // Profile can redraw as it subscribes to the current user. Share
      // the pending check and let later visits read fresh settings.
      if (!_microsoftCheck) _microsoftCheck = _microsoftEnabled().finally(() => { _microsoftCheck = null; });
      if (!await _microsoftCheck) return;
    } catch {
      if (rows[0].isConnected) {
        _retryMicrosoft.set(rows[0], () => offerMicrosoft(root, start));
        window.addEventListener('online', _backOnline, { once: true });
      }
      return;
    }
    for (const row of rows) {
      if (!root.contains(row) || row.querySelector('.auth-microsoft-btn')) continue;
      const signup = row.closest('form').id.endsWith('signup');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'auth-microsoft-btn';
      btn.title = 'Microsoft';
      btn.setAttribute('aria-label', signup ? 'Sign up with Microsoft' : 'Sign in with Microsoft');
      btn.innerHTML = `<svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
        <path fill="#f25022" d="M0 0h10v10H0z"/><path fill="#7fba00" d="M11 0h10v10H11z"/>
        <path fill="#00a4ef" d="M0 11h10v10H0z"/><path fill="#ffb900" d="M11 11h10v10H11z"/>
      </svg>`;
      btn.addEventListener('click', () => start(signup));
      row.appendChild(btn);
    }
  }

  // "Keep me signed in". Off, the session ends with the browser (SB): this
  // tab remembers it is still the same visit, and so does every other tab by
  // a cookie with no end date, which the browser drops as it closes. A phone
  // app has one page, and its cookies outlive it, so it goes by its own page.
  function keep(on) {
    const K = Utils.KEYS.ephemeralSession;
    for (const store of [localStorage, sessionStorage]) on ? store.removeItem(K) : store.setItem(K, '1');
    const app = typeof NativeApp !== 'undefined' && NativeApp.isApp();
    document.cookie = `${K}=1; path=/; SameSite=Lax` + (on || app ? '; max-age=0' : '');
  }

  function _submitButton(id) {
    return document.getElementById(`am-${id}-btn`);
  }

  async function _handleSignIn(e) {
    e.preventDefault();
    const email = document.getElementById('am-si-email').value;
    const pass  = document.getElementById('am-si-pass').value;
    const errEl = document.getElementById('am-si-error');
    const btn   = _submitButton('si');

    errEl.style.color = '';
    errEl.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Signing in...';

    const remember = document.getElementById('am-si-remember')?.checked !== false;

    try {
      if (typeof window._authStashReturn === 'function') window._authStashReturn();
      await SB.auth.signIn(email, pass);
      keep(remember);
      close();
      // Re-render current view by re-navigating to the current hash
      if (typeof Router !== 'undefined') {
        const h = location.hash || '#/';
        location.hash = '';
        setTimeout(() => { location.hash = h; }, 0);
      }
    } catch (err) {
      sayRefused(err, email, errEl);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  }

  async function _handleSignUp(e) {
    e.preventDefault();
    const name  = document.getElementById('am-su-name').value;
    const email = document.getElementById('am-su-email').value;
    const pass  = document.getElementById('am-su-pass').value;
    const errEl = document.getElementById('am-su-error');
    const btn   = _submitButton('su');

    errEl.style.color = '';
    errEl.textContent = '';
    if (pass.length < MIN_PASSWORD) { errEl.textContent = MIN_PASSWORD_TEXT; return; }
    btn.disabled = true;
    btn.textContent = 'Creating account...';

    try {
      await SB.auth.signUp(email, pass, name);
      errEl.style.color = 'var(--accent)';
      errEl.textContent = SIGNED_UP;
    } catch (err) {
      errEl.textContent = Utils.plainError(err, 'Could not make your account. Try again.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create account';
    }
  }

  // OAuth buttons are type="button", so the signup form's required terms
  // checkbox never fires on its own — gate the redirect here instead.
  function _termsAccepted(errEl) {
    const accept = document.getElementById('am-su-accept');
    if (accept?.checked) return true;
    accept?.reportValidity();
    if (errEl) errEl.textContent = 'Please accept the Terms of Service and Privacy Policy to continue.';
    return false;
  }

  async function _handleOAuth(provider, name, fromSignup) {
    if (typeof DesktopLinks !== 'undefined' && DesktopLinks.pending) return;
    const errEl = document.getElementById(fromSignup ? 'am-su-error' : 'am-si-error');
    if (fromSignup && !_termsAccepted(errEl)) return;
    if (errEl) errEl.textContent = '';
    try {
      const c = SB.client;
      if (!c) throw new Error('Service unavailable');
      if (typeof window._authStashReturn === 'function') window._authStashReturn();
      keep(fromSignup || document.getElementById('am-si-remember')?.checked !== false);
      // Sign-in asks Google only who you are. Gmail, Calendar and Drive are
      // connected from Integrations, through a separate Google app.
      // In the iPhone and iPad app, sign-in opens Apple's sign-in sheet and
      // comes back to the page (NativeApp); the dialog stays until it's done.
      if (typeof NativeApp !== 'undefined' && NativeApp.isApp()) {
        if (await NativeApp.signIn(c, provider)) close();
        return;
      }
      // DesktopLinks waits for the system session or the browser's return link.
      if (typeof DesktopLinks !== 'undefined' && DesktopLinks.isDesktop()) {
        if (errEl) { errEl.style.color = 'var(--accent)'; errEl.textContent = 'Finish signing in in your browser.'; }
        if (await DesktopLinks.signIn(c, provider)) close();
        else if (errEl) errEl.textContent = '';
        return;
      }
      const { error } = await c.auth.signInWithOAuth({
        provider,
        options: { ...(provider === 'azure' ? { scopes: 'email' } : {}), redirectTo: RETURN_URL },
      });
      if (error) throw error;
      close();
    } catch (err) {
      if (errEl) { errEl.style.color = ''; errEl.textContent = Utils.plainError(err, name + " sign-in didn't finish. Try again."); }
    }
  }

  function _handleForgotPassword() {
    return sendReset(document.getElementById('am-si-email'), document.getElementById('am-si-error'), document.getElementById('am-forgot-btn'));
  }

  // "Forgot password?", here and on the sign-in page: emails a link to the
  // address in `input`, and says what happened in `msg`.
  async function sendReset(input, msg, btn) {
    const say = (text, ok) => { msg.style.color = ok ? 'var(--accent)' : ''; msg.textContent = text; };
    const email = input.value.trim();
    if (!email || !input.checkValidity()) {
      say(email ? 'Check your email address first.' : 'Enter your email above first.');
      input.focus();
      return;
    }
    say('');
    btn.disabled = true;
    btn.textContent = 'Sending…';
    try {
      const c = SB.client;
      if (!c) throw new Error('Service unavailable');
      // The recovery link signs the user in and emits PASSWORD_RECOVERY, which
      // opens the new-password dialog wherever they land. The email opens in a
      // browser, so from the desktop and phone apps, whose pages have no web
      // address, the link goes to the website.
      const inApp = !/^https?:$/.test(location.protocol) || (typeof NativeApp !== 'undefined' && NativeApp.isApp());
      const { error } = await c.auth.resetPasswordForEmail(email, { redirectTo: inApp ? 'https://laforgeos.com/app/' : RETURN_URL });
      if (error) throw error;
      // The same words whether or not the address has an account.
      say('If that email has an account, a reset link is on its way.', true);
    } catch (err) {
      say(Utils.plainError(err, 'Could not send the link. Try again.'));
    } finally {
      btn.disabled = false;
      btn.textContent = 'Forgot password?';
    }
  }

  // Why a sign-in was refused, here and on the sign-in page. An address not
  // confirmed yet can have its link sent again: the first one may be lost.
  function sayRefused(err, email, msg) {
    if (!err || err.code !== 'email_not_confirmed') { msg.textContent = Utils.plainError(err, 'Could not sign you in. Try again.'); return; }
    msg.textContent = 'Confirm your email first. ';
    const again = document.createElement('button');
    again.type = 'button';
    again.className = 'auth-link';
    again.textContent = 'Send the link again';
    msg.append(again);
    again.addEventListener('click', async () => {
      again.disabled = true;
      try {
        const { error } = await SB.client.auth.resend({ type: 'signup', email });
        if (error) throw error;
        msg.style.color = 'var(--accent)';
        msg.textContent = 'The link is on its way. Check your email.';
      } catch (e) {
        msg.textContent = Utils.plainError(e, 'Could not send the link. Try again.');
      }
    });
  }

  /** The link of "Forgot password?" signed them in: only the new one. */
  const openPasswordReset = (email) => _passwordForm(email, null);
  /** From Security, signed in: the one they have first, so nobody at a
      computer left open can take the account. `done` runs once it is changed. */
  const openPasswordChange = (email, done = () => {}) => _passwordForm(email, done);

  function _passwordForm(email, done) {
    // Tear down any existing sign-in overlay first.
    close();
    _show(`
        <div class="auth-core" aria-hidden="true"></div>
        <h2 id="am-heading">${done ? 'Change your password' : 'Set a new password'}</h2>
        <p class="auth-sub" id="am-why">${done ? 'This signs out your other devices.' : 'Enter a new password for your account.'}</p>
        <form class="auth-form" id="am-form-reset">
          <input type="email" id="am-rs-email" autocomplete="username" readonly hidden />
          ${done ? `<div class="auth-field">
            <label for="am-rs-now">Current password</label>
            <input type="password" id="am-rs-now" required autocomplete="current-password" placeholder="Enter password" />
          </div>
          <div class="auth-row"><button type="button" class="auth-link" id="am-rs-forgot">Forgot password?</button></div>` : ''}
          <div class="auth-field">
            <label for="am-rs-pass">New password</label>
            <input type="password" id="am-rs-pass" required minlength="${MIN_PASSWORD}" autocomplete="new-password" placeholder="At least ${MIN_PASSWORD} characters" />
          </div>
          <div class="auth-field">
            <label for="am-rs-pass2">Confirm password</label>
            <input type="password" id="am-rs-pass2" required minlength="${MIN_PASSWORD}" autocomplete="new-password" placeholder="Re-enter password" />
          </div>
          <div class="auth-error" id="am-rs-error" role="status"></div>
          <button type="submit" class="auth-submit" id="am-rs-btn">Update password</button>
        </form>`);
    // For a password manager: whose new password this is.
    const who = document.getElementById('am-rs-email');
    who.value = email || '';
    document.getElementById('am-form-reset').addEventListener('submit', (e) => _handlePasswordUpdate(e, email, done));
    document.getElementById('am-rs-forgot')?.addEventListener('click', (e) => sendReset(who, document.getElementById('am-rs-error'), e.currentTarget));
    _hold(done ? '#am-rs-now' : '#am-rs-pass');
  }

  // Signs in with it on a client of its own, so this page's session stays as it is.
  async function _checkPassword(email, password) {
    const own = SB.pkceClient();
    const { error } = await own.auth.signInWithPassword({ email, password });
    if (error) throw error.code === 'invalid_credentials' ? new Error('That is not your current password.') : error;
    own.auth.signOut({ scope: 'local' }).catch(() => {});
  }

  async function _handlePasswordUpdate(e, email, done) {
    e.preventDefault();
    const pass  = document.getElementById('am-rs-pass').value;
    const pass2 = document.getElementById('am-rs-pass2').value;
    const errEl = document.getElementById('am-rs-error');
    const btn   = _submitButton('rs');

    errEl.style.color = '';
    errEl.textContent = '';
    if (pass.length < MIN_PASSWORD) { errEl.textContent = MIN_PASSWORD_TEXT; return; }
    if (pass !== pass2) {
      errEl.textContent = 'Passwords do not match.';
      return;
    }

    btn.disabled = true;
    btn.textContent = 'Updating...';
    try {
      const c = SB.client;
      if (!c) throw new Error('Service unavailable');
      if (done) await _checkPassword(email, document.getElementById('am-rs-now').value);
      const { error } = await c.auth.updateUser({ password: pass });
      if (error) throw error;
      errEl.style.color = 'var(--accent)';
      errEl.textContent = done ? 'Password updated.' : 'Password updated. You are now signed in.';
      setTimeout(() => {
        close();
        if (done) { done(); return; }
        // Re-render the current view now that the recovery session is live.
        if (typeof Router !== 'undefined') {
          const h = location.hash || '#/';
          location.hash = '';
          setTimeout(() => { location.hash = h; }, 0);
        }
      }, 1200);
    } catch (err) {
      errEl.textContent = Utils.plainError(err, 'Could not change your password. Try again.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Update password';
    }
  }

  const _esc = Utils.esc;

  return { open, close, offerMicrosoft, openPasswordReset, openPasswordChange, sendReset, sayRefused, keep, SIGNED_UP, MIN_PASSWORD, BRAND, FOOT };
})();
