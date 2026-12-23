/* ═══════════════════════════════════════════════════════════════════
   NICE — Auth Modal
   Inline sign-in / sign-up overlay usable from any view.
   Call AuthModal.open() to show, AuthModal.close() to hide.
═══════════════════════════════════════════════════════════════════ */

const AuthModal = (() => {
  let _overlay = null;
  let _release = null; // lets go of the keyboard when the dialog closes

  // Where OAuth and password-reset links land. No '#': Supabase appends its
  // tokens as a '#access_token=…' fragment, and a second '#' hides them from
  // the client, so the sign-in silently fails. _authStashReturn() restores the
  // user's route after sign-in instead.
  const RETURN_URL = location.origin + '/app/';

  // The shortest password a new or changed one may be. Supabase Auth's
  // minimum_password_length is the rule; this only says so before asking.
  const MIN_PASSWORD = 8;
  const MIN_PASSWORD_TEXT = `Use at least ${MIN_PASSWORD} characters.`;
  const HEADINGS = { signin: 'Sign in to La Forge', signup: 'Create your La Forge account' };

  function open(message) {
    if (_overlay) { _overlay.classList.add('open'); return; }

    _overlay = document.createElement('div');
    _overlay.className = 'auth-modal-overlay open';
    _overlay.innerHTML = `
      <div class="auth-modal" role="dialog" aria-modal="true" aria-labelledby="am-heading">
        <button type="button" class="auth-modal-close" aria-label="Close">&times;</button>
        <h2 id="am-heading">${HEADINGS.signin}</h2>
        <p class="auth-sub">${_esc(message || 'Sign in to continue')}</p>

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
          <button type="button" class="auth-google-btn" id="am-google-btn">
            <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#4285F4" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#34A853" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#EA4335" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
            Sign in with Google
          </button>
          <button type="button" class="auth-github-btn" id="am-github-btn">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>
            Sign in with GitHub
          </button>
          <p class="auth-consent-note">By continuing, you agree to the <a href="https://laforgeos.com/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a> and <a href="https://laforgeos.com/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</p>
        </form>

        <form class="auth-form" id="am-form-signup" style="display:none">
          <div class="auth-field">
            <label for="am-su-name">Display name</label>
            <input type="text" id="am-su-name" required placeholder="Your name" />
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
          <div class="auth-error" id="am-su-error"></div>
          <button type="submit" class="auth-submit" id="am-su-btn">Create account</button>
          <div class="auth-divider"><span>or</span></div>
          <button type="button" class="auth-google-btn" id="am-google-btn-su">
            <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#4285F4" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#34A853" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#EA4335" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
            Sign up with Google
          </button>
          <button type="button" class="auth-github-btn" id="am-github-btn-su">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z"/></svg>
            Sign up with GitHub
          </button>
        </form>
      </div>
    `;

    document.body.appendChild(_overlay);
    _bind();
    _hold('#am-si-email');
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
    if (_overlay) {
      _overlay.classList.remove('open');
      _overlay.remove();
      _overlay = null;
    }
    if (_release) { _release(); _release = null; }
  }

  function _bind() {
    _overlay.querySelector('.auth-modal-close').addEventListener('click', close);
    _overlay.addEventListener('click', e => { if (e.target === _overlay) close(); });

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
    document.getElementById('am-google-btn')?.addEventListener('click', () => _handleGoogleSignIn(false));
    document.getElementById('am-google-btn-su')?.addEventListener('click', () => _handleGoogleSignIn(true));
    document.getElementById('am-github-btn')?.addEventListener('click', () => _handleGitHubSignIn(false));
    document.getElementById('am-github-btn-su')?.addEventListener('click', () => _handleGitHubSignIn(true));
  }

  async function _handleSignIn(e) {
    e.preventDefault();
    const email = document.getElementById('am-si-email').value;
    const pass  = document.getElementById('am-si-pass').value;
    const errEl = document.getElementById('am-si-error');
    const btn   = document.getElementById('am-si-btn');

    errEl.style.color = '';
    errEl.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Signing in...';

    const remember = document.getElementById('am-si-remember')?.checked !== false;

    try {
      await SB.auth.signIn(email, pass);
      // If "Remember me" is unchecked, mark session as ephemeral
      // localStorage flag persists for next browser launch detection
      // sessionStorage flag marks current tab as active session
      if (!remember) {
        localStorage.setItem(Utils.KEYS.ephemeralSession, '1');
        sessionStorage.setItem(Utils.KEYS.ephemeralSession, '1');
      } else {
        localStorage.removeItem(Utils.KEYS.ephemeralSession);
        sessionStorage.removeItem(Utils.KEYS.ephemeralSession);
      }
      close();
      // Re-render current view by re-navigating to the current hash
      if (typeof Router !== 'undefined') {
        const h = location.hash || '#/';
        location.hash = '';
        setTimeout(() => { location.hash = h; }, 0);
      }
    } catch (err) {
      errEl.textContent = err.message || 'Sign in failed';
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
    const btn   = document.getElementById('am-su-btn');

    errEl.style.color = '';
    errEl.textContent = '';
    if (pass.length < MIN_PASSWORD) { errEl.textContent = MIN_PASSWORD_TEXT; return; }
    btn.disabled = true;
    btn.textContent = 'Creating account...';

    try {
      await SB.auth.signUp(email, pass, name);
      errEl.style.color = 'var(--accent)';
      errEl.textContent = 'Check your email to confirm your account.';
    } catch (err) {
      errEl.textContent = err.message || 'Sign up failed';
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

  async function _handleGoogleSignIn(fromSignup) {
    const errEl = document.getElementById(fromSignup ? 'am-su-error' : 'am-si-error');
    if (fromSignup && !_termsAccepted(errEl)) return;
    if (errEl) errEl.textContent = '';
    try {
      const c = SB.client;
      if (!c) throw new Error('Service unavailable');
      if (typeof window._authStashReturn === 'function') window._authStashReturn();
      // Sign-in asks Google only who you are. Gmail, Calendar and Drive are
      // connected from Integrations, through a separate Google app.
      // In the iPhone and iPad app, sign-in opens Apple's sign-in sheet and
      // comes back to the page (NativeApp); the dialog stays until it's done.
      if (typeof NativeApp !== 'undefined' && NativeApp.isApp()) {
        if (await NativeApp.signIn(c, 'google')) close();
        return;
      }
      // In the desktop app, sign-in happens in the user's own browser and
      // comes back through a laforge:// link (DesktopLinks).
      if (typeof DesktopLinks !== 'undefined' && DesktopLinks.isDesktop()) {
        if (errEl) { errEl.style.color = 'var(--accent)'; errEl.textContent = 'Finish signing in in your browser.'; }
        if (await DesktopLinks.signIn(c, 'google')) close();
        return;
      }
      const { error } = await c.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: RETURN_URL },
      });
      if (error) throw error;
      close();
    } catch (err) {
      if (errEl) { errEl.style.color = ''; errEl.textContent = err.message || 'Google sign-in failed'; }
    }
  }

  async function _handleGitHubSignIn(fromSignup) {
    const errEl = document.getElementById(fromSignup ? 'am-su-error' : 'am-si-error');
    if (fromSignup && !_termsAccepted(errEl)) return;
    if (errEl) errEl.textContent = '';
    try {
      const c = SB.client;
      if (!c) throw new Error('Service unavailable');
      if (typeof window._authStashReturn === 'function') window._authStashReturn();
      // In the iPhone and iPad app, sign-in opens Apple's sign-in sheet and
      // comes back to the page (NativeApp); the dialog stays until it's done.
      if (typeof NativeApp !== 'undefined' && NativeApp.isApp()) {
        if (await NativeApp.signIn(c, 'github')) close();
        return;
      }
      // In the desktop app, sign-in happens in the user's own browser and
      // comes back through a laforge:// link (DesktopLinks).
      if (typeof DesktopLinks !== 'undefined' && DesktopLinks.isDesktop()) {
        if (errEl) { errEl.style.color = 'var(--accent)'; errEl.textContent = 'Finish signing in in your browser.'; }
        if (await DesktopLinks.signIn(c, 'github')) close();
        return;
      }
      const { error } = await c.auth.signInWithOAuth({
        provider: 'github',
        options: { redirectTo: RETURN_URL },
      });
      if (error) throw error;
      close();
    } catch (err) {
      if (errEl) { errEl.style.color = ''; errEl.textContent = err.message || 'GitHub sign-in failed'; }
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
      say(err.message || 'Failed to send reset email');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Forgot password?';
    }
  }

  function openPasswordReset() {
    // Tear down any existing sign-in overlay first.
    close();
    _overlay = document.createElement('div');
    _overlay.className = 'auth-modal-overlay open';
    _overlay.innerHTML = `
      <div class="auth-modal" role="dialog" aria-modal="true" aria-labelledby="am-heading">
        <button type="button" class="auth-modal-close" aria-label="Close">&times;</button>
        <h2 id="am-heading">Set a new password</h2>
        <p class="auth-sub">Enter a new password for your account.</p>
        <form class="auth-form" id="am-form-reset">
          <div class="auth-field">
            <label for="am-rs-pass">New password</label>
            <input type="password" id="am-rs-pass" required minlength="${MIN_PASSWORD}" autocomplete="new-password" placeholder="At least ${MIN_PASSWORD} characters" />
          </div>
          <div class="auth-field">
            <label for="am-rs-pass2">Confirm password</label>
            <input type="password" id="am-rs-pass2" required minlength="${MIN_PASSWORD}" autocomplete="new-password" placeholder="Re-enter password" />
          </div>
          <div class="auth-error" id="am-rs-error"></div>
          <button type="submit" class="auth-submit" id="am-rs-btn">Update password</button>
        </form>
      </div>
    `;
    document.body.appendChild(_overlay);
    _overlay.querySelector('.auth-modal-close').addEventListener('click', close);
    _overlay.addEventListener('click', e => { if (e.target === _overlay) close(); });
    document.getElementById('am-form-reset').addEventListener('submit', _handlePasswordUpdate);
    _hold('#am-rs-pass');
  }

  async function _handlePasswordUpdate(e) {
    e.preventDefault();
    const pass  = document.getElementById('am-rs-pass').value;
    const pass2 = document.getElementById('am-rs-pass2').value;
    const errEl = document.getElementById('am-rs-error');
    const btn   = document.getElementById('am-rs-btn');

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
      const { error } = await c.auth.updateUser({ password: pass });
      if (error) throw error;
      errEl.style.color = 'var(--accent)';
      errEl.textContent = 'Password updated. You are now signed in.';
      setTimeout(() => {
        close();
        // Re-render the current view now that the recovery session is live.
        if (typeof Router !== 'undefined') {
          const h = location.hash || '#/';
          location.hash = '';
          setTimeout(() => { location.hash = h; }, 0);
        }
      }, 1200);
    } catch (err) {
      errEl.textContent = err.message || 'Failed to update password';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Update password';
    }
  }

  const _esc = Utils.esc;

  return { open, close, openPasswordReset, sendReset, MIN_PASSWORD };
})();
