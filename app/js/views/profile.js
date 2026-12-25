/* ═══════════════════════════════════════════════════════════════════
   NICE — Profile View
   Auth (login/signup), account info, sign out.
═══════════════════════════════════════════════════════════════════ */

const ProfileView = (() => {
  const title = 'Profile';

  function render(el) {
    const user = State.get('user');
    if (!user) {
      _renderAuth(el);
    } else {
      _renderProfile(el, user);
    }

    // Re-render when auth state changes
    State.onScoped('user', u => {
      if (el.isConnected) {
        if (!u) _renderAuth(el);
        else _renderProfile(el, u);
      }
    });
    // The balance is read after a page opened by its address is drawn.
    ['token_balance', 'balance_read'].forEach(k => State.onScoped(k, () => {
      const left = el.querySelector('#profile-credit');
      if (left) left.textContent = _credit();
    }));
  }
  const _credit = () => (typeof WalletView !== 'undefined' ? WalletView.creditLeft() : '…');

  // The page's header row (its name, "Profile"), off while the sign-in card
  // is up: its tabs say what it is.
  function _showHead(on) {
    const head = document.getElementById('app-page-head');
    if (head) head.hidden = !on;
  }

  function _renderAuth(el) {
    _showHead(false);
    el.innerHTML = `
      <div class="auth-wrap">
        <div class="auth-card">
          <h1 class="sr-only" id="profile-auth-title">Sign in to La Forge</h1>
          <div class="auth-core" aria-hidden="true"></div>

          <div class="auth-tabs">
            <button type="button" class="auth-tab active" data-tab="signin" aria-pressed="true">Sign in</button>
            <button type="button" class="auth-tab" data-tab="signup" aria-pressed="false">Sign up</button>
          </div>

          <!-- Sign In Form -->
          <form class="auth-form" id="form-signin">
            <div class="auth-field">
              <label for="si-email">Email</label>
              <input type="email" id="si-email" required autocomplete="email" placeholder="you@example.com" />
            </div>
            <div class="auth-field">
              <label for="si-pass">Password</label>
              <input type="password" id="si-pass" required autocomplete="current-password" placeholder="Enter password" />
            </div>
            <div class="auth-row">
              <label class="auth-remember">
                <input type="checkbox" id="si-remember" checked />
                <span>Keep me signed in</span>
              </label>
              <button type="button" class="auth-link" id="si-forgot-btn">Forgot password?</button>
            </div>
            <div class="auth-error" id="si-error" role="status"></div>
            <button type="submit" class="auth-submit" id="si-btn">Sign in</button>
            <div class="auth-divider"><span>or</span></div>
            <div class="auth-providers">
              <button type="button" class="auth-google-btn" data-oauth="google" title="Google">
                <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#4285F4" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#34A853" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#EA4335" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
                <span class="sr-only">Continue with Google</span>
              </button>
              <button type="button" class="auth-github-btn" data-oauth="github" title="GitHub">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
                <span class="sr-only">Continue with GitHub</span>
              </button>
            </div>
          </form>

          <!-- Sign Up Form -->
          <form class="auth-form" id="form-signup" style="display:none">
            <div class="auth-field">
              <label for="su-name">Display name</label>
              <input type="text" id="su-name" required maxlength="300" autocomplete="name" placeholder="Your name" />
            </div>
            <div class="auth-field">
              <label for="su-email">Email</label>
              <input type="email" id="su-email" required autocomplete="email" placeholder="you@example.com" />
            </div>
            <div class="auth-field">
              <label for="su-pass">Password</label>
              <input type="password" id="su-pass" required minlength="${_minPass()}" autocomplete="new-password" placeholder="At least ${_minPass()} characters" />
            </div>
            <label class="auth-accept">
              <input type="checkbox" id="su-accept" required />
              <span>I agree to the <a href="https://laforgeos.com/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a> and <a href="https://laforgeos.com/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</span>
            </label>
            <div class="auth-error" id="su-error" role="status"></div>
            <button type="submit" class="auth-submit" id="su-btn">Create account</button>
            <div class="auth-divider"><span>or</span></div>
            <div class="auth-providers">
              <button type="button" class="auth-google-btn" data-oauth="google" data-oauth-signup="1" title="Google">
                <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#4285F4" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#34A853" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#EA4335" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
                <span class="sr-only">Continue with Google</span>
              </button>
              <button type="button" class="auth-github-btn" data-oauth="github" data-oauth-signup="1" title="GitHub">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
                <span class="sr-only">Continue with GitHub</span>
              </button>
            </div>
          </form>
        </div>${typeof AuthModal !== 'undefined' ? AuthModal.FOOT : ''}
      </div>
    `;
    if (typeof CoreReactor !== 'undefined') CoreReactor.showIn(el.querySelector('.auth-core'));
    el.querySelectorAll('.auth-tab[data-tab]').forEach(b => b.addEventListener('click', () => _switchTab(b.dataset.tab)));
    el.querySelector('#form-signin')?.addEventListener('submit', _handleSignIn);
    el.querySelector('#form-signup')?.addEventListener('submit', _handleSignUp);
    el.querySelector('#si-forgot-btn')?.addEventListener('click', (e) => AuthModal.sendReset(el.querySelector('#si-email'), el.querySelector('#si-error'), e.currentTarget));
    el.querySelectorAll('[data-oauth]').forEach(b => b.addEventListener('click', () => _handleOAuth(b.dataset.oauth, b.dataset.oauthSignup === '1')));
  }

  function _renderProfile(el, user) {
    _showHead(true);
    const meta = user.user_metadata || {};
    const name = meta.display_name || user.email?.split('@')[0] || Terminology.label('guest');
    const initials = name.slice(0, 2).toUpperCase();
    const avatarUrl = meta.avatar_url || localStorage.getItem(Utils.KEYS.avatarUrl(user.id)) || '';

    el.innerHTML = `
      <div class="profile-wrap">
        <div class="profile-card">
          <button type="button" class="profile-avatar-wrap" id="profile-avatar-wrap" title="Change photo" aria-label="Change profile photo">
            ${avatarUrl
              ? `<img class="profile-avatar-img" src="${Utils.escAttr(avatarUrl)}" alt="" />`
              : `<span class="profile-avatar">${_esc(initials)}</span>`
            }
            <span class="profile-avatar-overlay" aria-hidden="true"></span>
            <span class="profile-avatar-badge" aria-hidden="true">
              <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z"/><path stroke-linecap="round" stroke-linejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0z"/></svg>
            </span>
          </button>
          <input type="file" id="profile-avatar-input" accept="image/*" hidden />
          <h2 class="profile-name">${_esc(name)}</h2>
          <p class="profile-email">${_esc(user.email || '')}</p>
          <div class="profile-badge">${_esc(Terminology.label('member'))}</div>
        </div>

        <div class="profile-section">
          <h3 class="profile-section-title">Account</h3>
          <form class="profile-row profile-name-form" id="profile-name-form">
            <label class="profile-row-label" for="profile-name-input">Name</label>
            <input type="text" class="memory-input" id="profile-name-input" maxlength="300" autocomplete="name" value="${Utils.escAttr(name)}" />
            <button type="submit" class="btn btn-sm" disabled>Save</button>
          </form>
          <div class="profile-row">
            <span class="profile-row-label">Credit</span>
            <span class="profile-row-val" id="profile-credit">${_credit()}</span>
          </div>
          <div class="profile-row">
            <span class="profile-row-label">Member since</span>
            <span class="profile-row-val">${new Date(user.created_at).toLocaleDateString()}</span>
          </div>
          <div class="profile-row">
            <span class="profile-row-label">User ID</span>
            <span class="profile-row-val mono">${user.id.slice(0, 8)}…</span>
          </div>
        </div>

        <div class="profile-section">
          <h3 class="profile-section-title">Referral program</h3>
          <p style="font-size:.82rem;color:var(--text-muted);margin-bottom:12px;">Share your referral link to invite a friend to La Forge.</p>
          <div class="profile-row">
            <span class="profile-row-label">Referral code</span>
            <span class="profile-row-val profile-callsign mono">${user.id.slice(0, 8).toUpperCase()}</span>
          </div>
          <div class="profile-row">
            <span class="profile-row-label">Referrals</span>
            <span class="profile-row-val" id="profile-referral-count">Loading…</span>
          </div>
          <button class="profile-action-btn" id="btn-copy-referral" style="margin-top:8px;">
            <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-share"/></svg>
            Copy referral link
          </button>
        </div>

        <div class="profile-section">
          <h3 class="profile-section-title">Actions</h3>
          <a href="#/" class="profile-action-btn" style="text-decoration:none;">
            <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><use href="#icon-orchestrate"/></svg>
            Your chats
          </a>
          <button class="profile-action-btn" id="profile-sign-out">
            <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-logout"/></svg>
            Sign out
          </button>
        </div>
      </div>
    `;

    document.getElementById('profile-sign-out')?.addEventListener('click', _signOut);
    const nameForm = document.getElementById('profile-name-form');
    nameForm.addEventListener('input', () => { nameForm.lastElementChild.disabled = !_newName(nameForm, name); });
    nameForm.addEventListener('submit', (e) => { e.preventDefault(); if (_newName(nameForm, name)) _saveName(nameForm); });

    // Load referral count
    _loadReferralData(user);

    // Avatar upload
    const avatarWrap = document.getElementById('profile-avatar-wrap');
    const avatarInput = document.getElementById('profile-avatar-input');
    if (avatarWrap && avatarInput) {
      avatarWrap.addEventListener('click', () => avatarInput.click());
      avatarInput.addEventListener('change', (e) => _handleAvatarUpload(e, user));
    }

    // Copy referral link button
    document.getElementById('btn-copy-referral')?.addEventListener('click', async () => {
      const link = Utils.publicOrigin() + '/app/#/?ref=' + user.id.slice(0, 8);
      try {
        await navigator.clipboard.writeText(link);
        const btn = document.getElementById('btn-copy-referral');
        if (btn) { btn.textContent = 'Copied'; setTimeout(() => { btn.innerHTML = '<svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-share"/></svg> Copy referral link'; }, 2000); }
      } catch { _say('The link could not be copied', link); }
    });
  }

  // What the box says, when that is a name and not the one they have.
  function _newName(form, now) {
    const name = form.querySelector('input').value.trim();
    return name && name !== now ? name : '';
  }
  // Saved, the page is drawn again with it (nice.js, on the account's change).
  async function _saveName(form) {
    const btn = form.lastElementChild;
    btn.disabled = true;
    try {
      const { error } = await SB.client.auth.updateUser({ data: { display_name: form.querySelector('input').value.trim() } });
      if (error) throw error;
      _say('Name saved');
      if (document.activeElement === document.body) document.getElementById('profile-name-input')?.focus();
    } catch (err) {
      btn.disabled = false;
      _say('Your name could not be saved', Utils.plainError(err));
    }
  }

  async function _loadReferralData(user) {
    const countEl = document.getElementById('profile-referral-count');
    if (!countEl) return;

    try {
      if (typeof SB !== 'undefined' && SB.isReady()) {
        const referrals = await SB.db('referrals').list({ referrer_id: user.id });
        if (Array.isArray(referrals)) {
          countEl.textContent = referrals.length + ' referral' + (referrals.length !== 1 ? 's' : '');
          return;
        }
      }
    } catch (err) {
      console.warn('[Profile] Failed to load referrals:', err.message);
      // Not "0 referrals": the count is unknown, not nought.
      if (countEl.isConnected) countEl.textContent = 'Could not load';
      return;
    }

    countEl.textContent = '0 referrals';
  }

  // AuthModal holds the rule; it loads after this view, and before any render.
  const _minPass = () => (typeof AuthModal !== 'undefined' && AuthModal.MIN_PASSWORD) || 8;

  function _switchTab(tab) {
    const title = document.getElementById('profile-auth-title');
    if (title) title.textContent = tab === 'signup' ? 'Create your La Forge account' : 'Sign in to La Forge';
    document.querySelectorAll('.auth-tab').forEach(t => { t.classList.toggle('active', t.dataset.tab === tab); t.setAttribute('aria-pressed', String(t.dataset.tab === tab)); });
    document.getElementById('form-signin').style.display = tab === 'signin' ? '' : 'none';
    document.getElementById('form-signup').style.display = tab === 'signup' ? '' : 'none';
  }

  async function _handleSignIn(e) {
    e.preventDefault();
    const email = document.getElementById('si-email').value;
    const pass  = document.getElementById('si-pass').value;
    const errEl = document.getElementById('si-error');
    const btn   = document.getElementById('si-btn');
    const remember = document.getElementById('si-remember')?.checked !== false;

    errEl.style.color = '';
    errEl.textContent = '';
    btn.disabled = true;
    btn.textContent = 'Signing in…';

    try {
      await SB.auth.signIn(email, pass);
      AuthModal.keep(remember);
      // Restore the user's pre-sign-in route in this priority:
      //   1. ?redirect=... query param (explicit deep-link contract)
      //   2. sessionStorage stash set as signing in began
      //   3. stay on #/profile (now re-renders as the logged-in view)
      // Popping the stash here is racy with the SIGNED_IN handler in
      // nice.js — whichever pops first navigates, the other gets null
      // and skips. Both code paths are idempotent.
      const hq = Router.hashQuery();
      const stashed = (typeof window._authPopReturn === 'function') ? window._authPopReturn() : null;
      const target = hq.redirect ? '#' + hq.redirect : stashed;
      if (target) Router.navigate(target);
    } catch (err) {
      AuthModal.sayRefused(err, email, errEl);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  }

  async function _handleSignUp(e) {
    e.preventDefault();
    const name  = document.getElementById('su-name').value;
    const email = document.getElementById('su-email').value;
    const pass  = document.getElementById('su-pass').value;
    const errEl = document.getElementById('su-error');
    const btn   = document.getElementById('su-btn');

    errEl.style.color = '';
    errEl.textContent = '';
    if (pass.length < _minPass()) { errEl.textContent = `Use at least ${_minPass()} characters.`; return; }
    btn.disabled = true;
    btn.textContent = 'Creating account…';

    try {
      await SB.auth.signUp(email, pass, name);
      errEl.style.color = 'var(--accent)';
      errEl.textContent = AuthModal.SIGNED_UP;
    } catch (err) {
      errEl.textContent = Utils.plainError(err, 'Could not make your account. Try again.');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Create account';
    }
  }

  async function _handleOAuth(provider, fromSignup) {
    const errEl = document.getElementById(fromSignup ? 'su-error' : 'si-error');
    // OAuth buttons are type="button", so the signup form's required terms
    // checkbox never fires on its own — gate the redirect here instead.
    if (fromSignup) {
      const accept = document.getElementById('su-accept');
      if (!accept?.checked) {
        accept?.reportValidity();
        if (errEl) errEl.textContent = 'Please accept the Terms of Service and Privacy Policy to continue.';
        return;
      }
    }
    if (errEl) errEl.textContent = '';
    try {
      const c = SB.client;
      if (!c) throw new Error('Service unavailable');
      // Stash before the OAuth redirect leaves the page so onAuthChange
      // can restore on the way back. Skipped if the user is already at
      // home/profile (handled inside the helper).
      if (typeof window._authStashReturn === 'function') window._authStashReturn();
      AuthModal.keep(fromSignup || document.getElementById('si-remember')?.checked !== false);
      // In the iPhone and iPad app, sign-in opens Apple's sign-in sheet and
      // comes back to this page (NativeApp).
      if (typeof NativeApp !== 'undefined' && NativeApp.isApp()) {
        await NativeApp.signIn(c, provider);
        return;
      }
      // In the desktop app, sign-in happens in the user's own browser and
      // comes back through a laforge:// link (DesktopLinks).
      if (typeof DesktopLinks !== 'undefined' && DesktopLinks.isDesktop()) {
        if (errEl) { errEl.style.color = 'var(--accent)'; errEl.textContent = 'Finish signing in in your browser.'; }
        if (await DesktopLinks.signIn(c, provider) && errEl) errEl.textContent = '';
        return;
      }
      // No '#' in the return address: Supabase appends '#access_token=…', and a
      // second '#' hides the tokens from the client (see AuthModal's RETURN_URL).
      const { error } = await c.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + '/app/' } });
      if (error) throw error;
    } catch (err) {
      if (errEl) { errEl.style.color = ''; errEl.textContent = Utils.plainError(err, "Sign-in didn't finish. Try again."); }
    }
  }

  async function _signOut() {
    try {
      await NICE.signOut(); // the account menu's: it knows the sign-out was asked for
    } catch (err) {
      console.error('Sign out error:', err);
    }
  }


  const _esc = Utils.esc;

  /* ── Avatar upload ── */
  // These three called Notify.show, which Notify never had: picking a file
  // that was not an image, or too large, said nothing at all.
  function _say(title, message) {
    if (typeof Notify !== 'undefined' && Notify.toast) Notify.toast(title, message);
  }

  async function _handleAvatarUpload(e, user) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = ''; // so the same file can be chosen again

    // Validate
    if (!file.type.startsWith('image/')) {
      _say('Choose an image file', 'A photo needs to be a picture: PNG, JPEG or the like.');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      _say('That image is too large', 'Choose one under 20 MB.');
      return;
    }
    // A damaged file, or a kind this browser has no reader for (an iPhone's
    // HEIC in Chrome).
    const unread = () => _say('That picture could not be read', 'Choose a JPEG or PNG.');

    // Convert to base64 data URL for local storage
    const reader = new FileReader();
    reader.onerror = unread;
    reader.onload = async (ev) => {
      const dataUrl = ev.target.result;

      // Small: 128x128 at most
      const img = new Image();
      img.onerror = unread;
      img.onload = async () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        // Center crop
        const size = Math.min(img.width, img.height);
        const sx = (img.width - size) / 2;
        const sy = (img.height - size) / 2;
        // The account's sign-in token carries it, and goes with every request:
        // the sharpest one that stays under 3,000 characters.
        let resized = '';
        for (const [px, q] of [[128, 0.85], [128, 0.7], [128, 0.55], [96, 0.7], [96, 0.55], [96, 0.4]]) {
          canvas.width = canvas.height = px;
          ctx.drawImage(img, sx, sy, size, size, 0, 0, px, px);
          resized = canvas.toDataURL('image/jpeg', q);
          if (resized.length <= 3000) break;
        }

        // Save locally, when there is room; the account has it all the same
        let kept = true, here = true;
        try { localStorage.setItem(Utils.KEYS.avatarUrl(user.id), resized); } catch { here = false; }

        // Try to update Supabase user metadata
        if (typeof SB !== 'undefined' && SB.client) {
          try {
            const { error } = await SB.client.auth.updateUser({ data: { avatar_url: resized } });
            if (error) throw error;
          } catch (err) {
            kept = false;
            console.warn('[Profile] Failed to save avatar to Supabase:', err);
          }
        }
        if (!kept && !here) { _say('Photo not saved', 'Try again when you are online.'); return; }

        // Update profile avatar
        const wrap = document.getElementById('profile-avatar-wrap');
        if (wrap) {
          const existing = wrap.querySelector('.profile-avatar, .profile-avatar-img');
          if (existing) {
            const newImg = document.createElement('img');
            newImg.className = 'profile-avatar-img';
            newImg.src = resized;
            newImg.alt = '';
            existing.replaceWith(newImg);
          }
        }

        // Update sidebar avatar
        _updateSidebarAvatar(resized);

        _say('Photo updated', kept ? '' : 'It is saved on this device, but could not be saved to your account. Try again when you are online.');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  }

  function _updateSidebarAvatar(url) {
    const userCard = document.getElementById('hdr-user');
    if (!userCard) return;
    if (!url || !State.get('user')) return;
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    userCard.textContent = '';
    userCard.appendChild(img);
  }

  return {
    title, render, _switchTab, _handleSignIn, _handleSignUp, _handleOAuth, _signOut,
  };
})();
