/**
 * OAuth signup terms gate. #884 made the terms checkbox required on both
 * email signup forms, but the OAuth buttons are type="button" and never
 * trigger the form's native validation — a Google or Microsoft signup
 * used to sail past the checkbox on both surfaces. These tests pin the
 * handler-level guard: OAuth from the signup tab requires the checkbox,
 * OAuth from the sign-in tab is untouched.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname_local = dirname(fileURLToPath(import.meta.url));

const signInWithOAuth = vi.fn(async () => ({ error: null }));

globalThis.Utils = {
  icon: () => '',
  esc: (s) => String(s ?? ''),
  timeAgo: () => 'just now',
  KEYS: { voiceSample: 'nice-voice-sample', avatarUrl: 'nice-avatar-url', ephemeralSession: 'nice-ephem' },
};
globalThis.State = { get: () => null, set: () => {}, on: () => {}, off: () => {}, onScoped: () => {}, _reset: () => {} };
globalThis.SB = {
  client: { auth: { signInWithOAuth, resetPasswordForEmail: vi.fn(), updateUser: vi.fn(), resend: vi.fn() } },
  isReady: () => true,
  auth: { signIn: vi.fn(), signUp: vi.fn(), signOut: vi.fn(), getUser: vi.fn() },
  db: () => ({ list: async () => [], create: async () => ({}), update: async () => ({}), get: async () => null }),
};
globalThis.Router = { navigate: vi.fn(), on: () => {}, path: () => '/', hashQuery: () => ({}) };
globalThis.Notify = { send: vi.fn(), show: vi.fn() };
globalThis.Subscription = { getCurrentPlan: () => 'free', getPlanTier: () => ({ label: 'Free' }) };
globalThis.AuditLog = { log: () => {} };

function loadScriptGlobal(rel) {
  let code = readFileSync(resolve(__dirname_local, '..', rel), 'utf-8');
  code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
  eval(code);
}

// The real words for a failure.
const stub = globalThis.Utils;
loadScriptGlobal('lib/utils.js');
globalThis.Utils = { ...globalThis.Utils, ...stub };
loadScriptGlobal('views/profile.js');
loadScriptGlobal('lib/auth-modal.js');

describe('ProfileView._handleOAuth — signup terms gate', () => {
  beforeEach(() => {
    signInWithOAuth.mockClear();
    document.body.innerHTML = `
      <div class="auth-error" id="si-error"></div>
      <input type="checkbox" id="su-accept" required />
      <div class="auth-error" id="su-error"></div>
    `;
  });

  it('blocks OAuth from the signup tab when terms are unchecked', async () => {
    await ProfileView._handleOAuth('google', true);
    expect(signInWithOAuth).not.toHaveBeenCalled();
    expect(document.getElementById('su-error').textContent).toMatch(/Terms of Service/);
  });

  it('shows the block on the signup error element, not the sign-in one', async () => {
    await ProfileView._handleOAuth('azure', true);
    expect(document.getElementById('si-error').textContent).toBe('');
    expect(document.getElementById('su-error').textContent).not.toBe('');
  });

  it('proceeds from the signup tab once terms are checked', async () => {
    document.getElementById('su-accept').checked = true;
    await ProfileView._handleOAuth('azure', true);
    expect(signInWithOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'azure' })
    );
    expect(document.getElementById('su-error').textContent).toBe('');
  });

  it('blocks when the checkbox is missing from the DOM (fail closed)', async () => {
    document.getElementById('su-accept').remove();
    await ProfileView._handleOAuth('google', true);
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });

  it('leaves the sign-in tab untouched — no checkbox required', async () => {
    document.getElementById('su-accept').checked = false;
    await ProfileView._handleOAuth('google');
    expect(signInWithOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'google' })
    );
  });
});

describe('AuthModal — signup terms gate', () => {
  beforeEach(() => {
    signInWithOAuth.mockClear();
    document.body.innerHTML = '';
    AuthModal.close();
    AuthModal.open();
  });

  it('blocks Google signup when terms are unchecked', async () => {
    document.getElementById('am-google-btn-su').click();
    await Promise.resolve();
    expect(signInWithOAuth).not.toHaveBeenCalled();
    expect(document.getElementById('am-su-error').textContent).toMatch(/Terms of Service/);
    expect(document.getElementById('am-si-error').textContent).toBe('');
  });

  // A button for one that is off at the server led to a page of raw words.
  it('offers only the ways in that are switched on, in the window and on Profile', () => {
    const el = document.createElement('div');
    ProfileView.render(el);
    for (const at of [document, el]) expect([...at.querySelectorAll('.auth-providers button')].map(b => b.title)).toEqual(['Google', 'Google']);
  });

  it('proceeds with Google signup once terms are checked', async () => {
    document.getElementById('am-su-accept').checked = true;
    document.getElementById('am-google-btn-su').click();
    await vi.waitFor(() => expect(signInWithOAuth).toHaveBeenCalled());
    expect(signInWithOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'google' })
    );
  });

  it('sign-in tab OAuth needs no checkbox', async () => {
    document.getElementById('am-google-btn').click();
    await vi.waitFor(() => expect(signInWithOAuth).toHaveBeenCalled());
  });

  // Sign-in runs on a Google app published for everyone, which can't grant
  // Gmail, Calendar or Drive; asking for them would fail every sign-in.
  it('asks Google only who you are, from both sign-in surfaces', async () => {
    document.getElementById('am-google-btn').click();
    await vi.waitFor(() => expect(signInWithOAuth).toHaveBeenCalled());
    await ProfileView._handleOAuth('google');
    for (const [{ options }] of signInWithOAuth.mock.calls) {
      expect(options.scopes).toBeUndefined();
      expect(options.queryParams).toBeUndefined();
    }
    expect(signInWithOAuth).toHaveBeenCalledTimes(2);
  });

  // Supabase appends '#access_token=…' to the return address. A '#' already in
  // it (the old '/app/#/') hid the tokens from the client and sign-in failed.
  it('Google returns to an address without a #', async () => {
    document.getElementById('am-google-btn').click();
    await vi.waitFor(() => expect(signInWithOAuth).toHaveBeenCalled());
    expect(signInWithOAuth.mock.calls.at(-1)[0].options.redirectTo).toBe(`${location.origin}/app/`);
  });
});

describe('the foot of the sign-in page and of the window', () => {
  it.each([
    ['page', () => { const el = document.createElement('div'); ProfileView.render(el); return el; }],
    ['window', () => { AuthModal.close(); AuthModal.open(); return document.querySelector('.auth-modal'); }],
  ])('has the open-source line, then Privacy and Terms, on the %s', (_, open) => {
    const foot = open().querySelector('.auth-wrap > .auth-card + .auth-foot');
    expect([...foot.querySelectorAll('a')].map(a => [a.textContent, a.href])).toEqual([
      ['Privacy', 'https://laforgeos.com/privacy'], ['Terms', 'https://laforgeos.com/terms'],
    ]);
    expect(foot.firstElementChild.textContent).toBe('LaForge open source · Apache 2.0');
    AuthModal.close();
  });
});

describe('AuthModal — the heading and the password minimum', () => {
  beforeEach(() => {
    AuthModal.close();
    document.body.innerHTML = '';
    AuthModal.open();
    SB.auth.signUp.mockClear();
  });
  const tab = (t) => document.querySelector(`.auth-tab[data-tab="${t}"]`).click();
  const heading = () => document.getElementById('am-heading').textContent;

  it('names what each tab does, and says which is on', () => {
    const on = () => [...document.querySelectorAll('.auth-tab[aria-pressed="true"]')].map(t => t.dataset.tab);
    expect(heading()).toBe('Sign in to LaForge');
    expect(on()).toEqual(['signin']);
    tab('signup');
    expect(heading()).toBe('Create your LaForge account');
    expect(on()).toEqual(['signup']);
    tab('signin');
    expect(heading()).toBe('Sign in to LaForge');
  });

  it('asks for at least 8 characters, and says so before asking the server', async () => {
    expect(AuthModal.MIN_PASSWORD).toBe(8);
    const pass = document.getElementById('am-su-pass');
    expect(pass.getAttribute('minlength')).toBe('8');
    expect(pass.getAttribute('placeholder')).toBe('At least 8 characters');
    tab('signup');
    pass.value = 'short12';
    document.getElementById('am-form-signup').dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    expect(SB.auth.signUp).not.toHaveBeenCalled();
    expect(document.getElementById('am-su-error').textContent).toBe('Use at least 8 characters.');
  });
});

describe('AuthModal — the sign-in page, as a window', () => {
  beforeEach(() => { AuthModal.close(); document.body.innerHTML = ''; });
  afterEach(() => { AuthModal.close(); delete globalThis.CoreReactor; });
  const why = () => document.getElementById('am-why');

  it('is the page\'s own layout, with a heading only a screen reader meets', () => {
    AuthModal.open();
    const box = document.querySelector('.auth-modal');
    expect(box.querySelector('.auth-wrap > .auth-card > .auth-core')).toBeTruthy();
    expect(box.getAttribute('aria-labelledby')).toBe('am-heading');
    expect(document.getElementById('am-heading').className).toBe('sr-only');
  });

  it('says what needs an account to a screen reader, and on screen only when asked to', () => {
    AuthModal.open('Sign in to open <b>Settings</b>');
    expect(document.querySelector('.auth-modal').getAttribute('aria-describedby')).toBe('am-why');
    expect([why().textContent, why().className]).toEqual(['Sign in to open <b>Settings</b>', 'sr-only']);
    // It is up already when the session ends: the reason still shows.
    AuthModal.open('Your session expired. Please sign in again.', { show: true });
    expect(document.querySelectorAll('.auth-modal')).toHaveLength(1);
    expect([why().textContent, why().className]).toEqual(['Your session expired. Please sign in again.', 'auth-sub']);
    expect(why().nextElementSibling.className).toBe('auth-tabs');
  });

  it('leaves the new-password form its own words', () => {
    AuthModal.openPasswordReset();
    AuthModal.open('You are signed out.', { show: true });
    expect(document.getElementById('am-heading').textContent).toBe('Set a new password');
    expect(why().textContent).toBe('Enter a new password for your account.');
  });

  it('borrows the centerpiece while it is open, and gives it back once', () => {
    const back = vi.fn();
    globalThis.CoreReactor = { borrow: vi.fn(() => back) };
    AuthModal.open();
    expect(CoreReactor.borrow).toHaveBeenCalledWith(document.querySelector('.auth-modal .auth-core'));
    expect(back).not.toHaveBeenCalled();
    AuthModal.close();
    AuthModal.close();
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe('Forgot password?, on the sign-in page and in the pop-up', () => {
  const reset = SB.client.auth.resetPasswordForEmail;
  const surfaces = {
    page: () => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      ProfileView.render(el);
      return ['si-email', 'si-error', 'si-forgot-btn'];
    },
    'pop-up': () => { AuthModal.open(); return ['am-si-email', 'am-si-error', 'am-forgot-btn']; },
  };
  for (const [name, show] of Object.entries(surfaces)) {
    describe(name, () => {
      let email, msg, btn;
      const press = async () => { btn.click(); await new Promise(r => setTimeout(r)); };
      beforeEach(() => {
        AuthModal.close();
        document.body.innerHTML = '';
        reset.mockReset();
        reset.mockResolvedValue({ data: {}, error: null });
        [email, msg, btn] = show().map(id => document.getElementById(id));
      });
      afterEach(() => { AuthModal.close(); delete globalThis.NativeApp; });

      it('asks for the email first, and a whole one', async () => {
        await press();
        expect(msg.textContent).toBe('Enter your email above first.');
        email.value = 'someone';
        await press();
        expect(msg.textContent).toBe('Check your email address first.');
        expect(document.activeElement).toBe(email);
        expect(reset).not.toHaveBeenCalled();
      });

      it('sends a link that comes back to the app', async () => {
        email.value = 'someone@example.com';
        await press();
        expect(reset).toHaveBeenCalledTimes(1);
        expect(reset).toHaveBeenCalledWith('someone@example.com', { redirectTo: location.origin + '/app/' });
        expect(msg.textContent).toBe('If that email has an account, a reset link is on its way.');
        expect(btn.disabled).toBe(false);
        expect(btn.textContent).toBe('Forgot password?');
      });

      it('sends the phone app\'s link to the website, which a mail app can open', async () => {
        globalThis.NativeApp = { isApp: () => true };
        email.value = 'someone@example.com';
        await press();
        expect(reset.mock.calls[0][1]).toEqual({ redirectTo: 'https://laforgeos.com/app/' });
      });

      it('says so when the email was not sent', async () => {
        reset.mockResolvedValue({ data: null, error: new Error('Email rate limit exceeded') });
        email.value = 'someone@example.com';
        await press();
        expect(msg.textContent).toBe('Email rate limit exceeded');
        expect(msg.style.color).toBe('');
        expect(btn.disabled).toBe(false);
      });
    });
  }
});

describe('AuthModal — the new-password form', () => {
  it('asks for 8 characters before it checks the two match, and never calls the server', async () => {
    AuthModal.close();
    document.body.innerHTML = '';
    SB.client.auth.updateUser.mockClear();
    AuthModal.openPasswordReset();
    document.getElementById('am-rs-pass').value = 'short12';
    document.getElementById('am-rs-pass2').value = 'other12';
    document.getElementById('am-form-reset').dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    expect(document.getElementById('am-rs-error').textContent).toBe('Use at least 8 characters.');
    expect(SB.client.auth.updateUser).not.toHaveBeenCalled();
    AuthModal.close();
  });

  describe('changing it, signed in', () => {
    const own = { signInWithPassword: vi.fn(), signOut: vi.fn(async () => ({})) };
    const said = () => document.getElementById('am-rs-error').textContent;
    const change = async (now, next = 'new-password') => {
      for (const [id, v] of [['now', now], ['pass', next], ['pass2', next]]) document.getElementById('am-rs-' + id).value = v;
      document.getElementById('am-form-reset').dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.waitFor(() => expect(said()).not.toBe(''));
    };
    let done;
    beforeEach(() => {
      document.body.innerHTML = '';
      done = vi.fn();
      SB.pkceClient = () => ({ auth: own });
      SB.client.auth.updateUser.mockReset().mockResolvedValue({ error: null });
      own.signInWithPassword.mockReset().mockResolvedValue({ error: null });
      own.signOut.mockClear();
      AuthModal.openPasswordChange('a@example.com', done);
    });
    afterEach(() => { AuthModal.close(); vi.useRealTimers(); delete SB.pkceClient; });

    it('takes the password they have first, on a session of its own', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout'] });
      await change('old-password');
      expect(own.signInWithPassword).toHaveBeenCalledWith({ email: 'a@example.com', password: 'old-password' });
      expect(own.signOut).toHaveBeenCalledWith({ scope: 'local' });
      expect(SB.client.auth.updateUser).toHaveBeenCalledWith({ password: 'new-password' });
      expect(said()).toBe('Password updated.');
      vi.runAllTimers();
      expect(document.querySelector('.auth-modal')).toBeNull();
      expect(done).toHaveBeenCalledTimes(1);
    });

    it('changes nothing without it', async () => {
      own.signInWithPassword.mockResolvedValue({ error: Object.assign(new Error('Invalid login credentials'), { code: 'invalid_credentials' }) });
      await change('a guess');
      expect(said()).toBe('That is not your current password.');
      expect(SB.client.auth.updateUser).not.toHaveBeenCalled();
      expect(done).not.toHaveBeenCalled();
    });

    it('sends a link to someone who forgot it', async () => {
      SB.client.auth.resetPasswordForEmail.mockReset().mockResolvedValue({ error: null });
      document.getElementById('am-rs-forgot').click();
      await vi.waitFor(() => expect(said()).toBe('If that email has an account, a reset link is on its way.'));
      expect(SB.client.auth.resetPasswordForEmail.mock.calls[0][0]).toBe('a@example.com');
    });
  });
});

describe('ProfileView — the heading and the password minimum', () => {
  it('stops a short sign-up password before the server', async () => {
    document.body.innerHTML = `<form id="form-signup"><input id="su-name" value="A"><input id="su-email" value="a@b.co"><input id="su-pass" value="short12"><div id="su-error"></div><button id="su-btn"></button></form>`;
    SB.auth.signUp.mockClear();
    await ProfileView._handleSignUp({ preventDefault() {} });
    expect(document.getElementById('su-error').textContent).toBe('Use at least 8 characters.');
    expect(SB.auth.signUp).not.toHaveBeenCalled();
  });

  it('switches its heading with the tab', () => {
    document.body.innerHTML = '<h2 id="profile-auth-title">Sign in to LaForge</h2><form id="form-signin"></form><form id="form-signup"></form>';
    ProfileView._switchTab('signup');
    expect(document.getElementById('profile-auth-title').textContent).toBe('Create your LaForge account');
  });
});

describe('OAuth in the iPhone and iPad app', () => {
  beforeEach(() => {
    signInWithOAuth.mockClear();
    globalThis.NativeApp = { isApp: () => true, signIn: vi.fn(async () => true) };
    document.body.innerHTML = '';
    AuthModal.close();
  });
  afterEach(() => { delete globalThis.NativeApp; });

  it('signs in through the app sheet from both sign-in surfaces, with no page redirect', async () => {
    AuthModal.open();
    document.getElementById('am-google-btn').click();
    await vi.waitFor(() => expect(NativeApp.signIn).toHaveBeenCalledWith(SB.client, 'google'));
    document.body.innerHTML = '<div class="auth-error" id="si-error"></div>';
    await ProfileView._handleOAuth('azure');
    expect(NativeApp.signIn).toHaveBeenLastCalledWith(SB.client, 'azure');
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });
});

describe('Google and Microsoft sign-in in the desktop app', () => {
  const signIn = vi.fn(async () => true);
  beforeEach(() => {
    signIn.mockClear();
    signInWithOAuth.mockClear();
    globalThis.DesktopLinks = { isDesktop: () => true, signIn };
  });
  afterEach(() => { delete globalThis.DesktopLinks; });

  it('signs in in the browser from the sign-in dialog, and closes it once signed in', async () => {
    document.body.innerHTML = '';
    AuthModal.close();
    AuthModal.open();
    document.getElementById('am-google-btn').click();
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledWith(SB.client, 'google'));
    expect(signInWithOAuth).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.getElementById('am-google-btn')).toBeNull());
  });

  it('says where to finish while it waits', async () => {
    let finish;
    signIn.mockImplementationOnce(() => new Promise(r => { finish = r; }));
    document.body.innerHTML = '';
    AuthModal.close();
    AuthModal.open();
    document.getElementById('am-google-btn').click();
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledWith(SB.client, 'google'));
    expect(document.getElementById('am-si-error').textContent).toBe('Finish signing in in your browser.');
    finish(false);
    await vi.waitFor(() => expect(document.getElementById('am-si-error').textContent).toBe(''));
  });

  it('keeps the first sign-in prompt on both surfaces when Google is already open', async () => {
    document.body.innerHTML = '<div id="si-error">Waiting</div>';
    AuthModal.close();
    AuthModal.open();
    document.getElementById('am-si-error').textContent = 'Waiting';
    DesktopLinks.pending = true;
    document.getElementById('am-google-btn').click();
    await ProfileView._handleOAuth('google');
    expect(signIn).not.toHaveBeenCalled();
    expect(document.getElementById('am-si-error').textContent).toBe('Waiting');
    expect(document.getElementById('si-error').textContent).toBe('Waiting');
    AuthModal.close();
  });

  it('clears the browser prompt on the profile when the user cancels', async () => {
    signIn.mockResolvedValueOnce(false);
    document.body.innerHTML = '<div class="auth-error" id="si-error"></div>';
    await ProfileView._handleOAuth('google');
    expect(document.getElementById('si-error').textContent).toBe('');
  });

  it('signs in in the browser from the profile page too, Microsoft included', async () => {
    document.body.innerHTML = '<div class="auth-error" id="si-error"></div>';
    await ProfileView._handleOAuth('azure');
    expect(signIn).toHaveBeenCalledWith(SB.client, 'azure');
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });
});

describe('"Keep me signed in"', () => {
  const FLAG = 'nice-ephem';
  const marked = () => [localStorage.getItem(FLAG), sessionStorage.getItem(FLAG), document.cookie.includes(FLAG + '=1')];
  beforeEach(() => { AuthModal.keep(true); });
  afterEach(() => { AuthModal.keep(true); });

  it('off, marks a sign-in with Google or Microsoft as an email one', async () => {
    document.body.innerHTML = '<input type="checkbox" id="si-remember"><div id="si-error"></div>';
    await ProfileView._handleOAuth('google', false);
    expect(marked()).toEqual(['1', '1', true]);
    // Left on, it takes the mark of an earlier sign-in away.
    document.getElementById('si-remember').checked = true;
    await ProfileView._handleOAuth('google', false);
    expect(marked()).toEqual([null, null, false]);
  });

  it('off, does the same in the sign-in window', async () => {
    AuthModal.close();
    AuthModal.open();
    document.getElementById('am-si-remember').checked = false;
    document.getElementById('am-google-btn').click();
    await new Promise(r => setTimeout(r));
    expect(marked()).toEqual(['1', '1', true]);
  });
});

describe('a sign-in that fails', () => {
  const lost = "Couldn't reach LaForge. Check your connection and try again.";
  const submit = async (id) => { document.getElementById(id).dispatchEvent(new Event('submit', { cancelable: true })); await new Promise(r => setTimeout(r)); };
  beforeEach(() => { AuthModal.close(); AuthModal.open(); });

  it('says so in plain words, and lets the server\'s own reach the page', async () => {
    const said = () => document.getElementById('am-si-error').textContent;
    SB.auth.signIn.mockRejectedValueOnce(new Error('Failed to fetch'));
    await submit('am-form-signin');
    expect(said()).toBe(lost);
    SB.auth.signIn.mockRejectedValueOnce(new Error('HTTP 504'));
    await submit('am-form-signin');
    expect(said()).toBe('Could not sign you in. Try again.');
    SB.auth.signIn.mockRejectedValueOnce(new Error('Invalid login credentials'));
    await submit('am-form-signin');
    expect(said()).toBe('Invalid login credentials');
  });

  it('offers the confirming link once more to an address not confirmed yet, in the window and on the page', async () => {
    const refused = Object.assign(new Error('Email not confirmed'), { code: 'email_not_confirmed' });
    SB.auth.signIn.mockRejectedValue(refused);
    document.getElementById('am-si-email').value = 'new@example.com';
    await submit('am-form-signin');
    const said = document.getElementById('am-si-error');
    expect(said.textContent).toBe('Confirm your email first. Send the link again');
    SB.client.auth.resend.mockResolvedValueOnce({ error: null });
    said.querySelector('button').click();
    await new Promise(r => setTimeout(r));
    expect(SB.client.auth.resend).toHaveBeenCalledWith({ type: 'signup', email: 'new@example.com' });
    expect(said.textContent).toBe('The link is on its way. Check your email.');

    document.body.innerHTML = '<form id="page"><input id="si-email" value="new@example.com"><input id="si-pass"><button id="si-btn"></button><div id="si-error"></div></form>';
    await ProfileView._handleSignIn({ preventDefault() {} });
    expect(document.querySelector('#si-error button').textContent).toBe('Send the link again');
    SB.auth.signIn.mockReset();
  });

  it('does so for a sign-up and a reset link too', async () => {
    document.getElementById('am-su-pass').value = 'long enough';
    SB.auth.signUp.mockRejectedValueOnce(new Error('Failed to fetch'));
    await submit('am-form-signup');
    expect(document.getElementById('am-su-error').textContent).toBe(lost);
    document.getElementById('am-si-email').value = 'a@example.com';
    SB.client.auth.resetPasswordForEmail.mockResolvedValueOnce({ error: new Error('Failed to fetch') });
    document.getElementById('am-forgot-btn').click();
    await new Promise(r => setTimeout(r));
    expect(document.getElementById('am-si-error').textContent).toBe(lost);
  });
});

describe('the sign-up and new-password forms', () => {
  beforeEach(() => { AuthModal.close(); AuthModal.open(); });

  it('tell someone who has an account already what to do, as no email comes for them', async () => {
    document.getElementById('am-su-pass').value = 'long enough';
    SB.auth.signUp.mockResolvedValueOnce({});
    document.getElementById('am-form-signup').dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise(r => setTimeout(r));
    expect(document.getElementById('am-su-error').textContent).toBe('Check your email to confirm your account. Already have one? Sign in instead.');
  });

  it('read their messages out, and say whose name and password they take', () => {
    expect(document.getElementById('am-su-error').getAttribute('role')).toBe('status');
    expect(document.getElementById('am-su-name').autocomplete).toBe('name');
    expect(document.getElementById('am-su-name').maxLength).toBe(300); // all the account takes
    AuthModal.openPasswordReset('a@example.com');
    expect(document.getElementById('am-rs-error').getAttribute('role')).toBe('status');
    const who = document.querySelector('#am-form-reset [autocomplete="username"]');
    expect([who.value, who.hidden]).toEqual(['a@example.com', true]);

    const page = document.createElement('div');
    ProfileView.render(page);
    expect(page.querySelector('#su-error').getAttribute('role')).toBe('status');
    expect(page.querySelector('#su-name').autocomplete).toBe('name');
    expect(page.querySelector('#su-name').maxLength).toBe(300);
  });
});

describe('Microsoft on the sign-in page and in the dialog', () => {
  const settings = vi.fn();
  beforeEach(() => {
    AuthModal.close();
    document.body.innerHTML = '<main></main>';
    SB._url = 'https://auth.example';
    SB._key = 'public-test';
    vi.spyOn(Utils, 'fetchWithin').mockImplementation(settings);
    signInWithOAuth.mockClear();
  });
  afterEach(() => {
    AuthModal.close();
    delete SB._url;
    delete SB._key;
    vi.restoreAllMocks();
    settings.mockReset();
  });
  const show = () => {
    ProfileView.render(document.querySelector('main'));
    AuthModal.open();
  };
  const enabled = { ok: true, json: async () => ({ external: { azure: true } }) };
  it('offers only Google then Microsoft on both tabs in both forms', async () => {
    settings.mockResolvedValue(enabled);
    show();
    await vi.waitFor(() => expect(document.querySelectorAll('.auth-microsoft-btn')).toHaveLength(4));
    for (const row of document.querySelectorAll('.auth-providers')) {
      expect([...row.querySelectorAll('button')].map(b => b.title)).toEqual(['Google', 'Microsoft']);
    }
  });
  it('shares an in-flight check across a Profile redraw and the dialog, then checks anew', async () => {
    let finish;
    settings.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    // State.onScoped immediately calls its listener for an already known signed-out user.
    vi.spyOn(State, 'onScoped').mockImplementation((key, fn) => { if (key === 'user') fn(null); });
    show();
    finish(enabled);
    await new Promise(resolve => setTimeout(resolve));
    expect(settings).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.auth-microsoft-btn')).toHaveLength(4);
    AuthModal.close();
    settings.mockResolvedValueOnce({ ok: true, json: async () => ({ external: { azure: false } }) });
    AuthModal.open();
    await new Promise(resolve => setTimeout(resolve));
    expect(settings).toHaveBeenCalledTimes(2);
    expect(document.querySelector('.auth-modal .auth-microsoft-btn')).toBeNull();
  });
  it('offers Microsoft after reconnecting without replacing the open forms or starting sign-in', async () => {
    settings.mockRejectedValue(new Error('offline'));
    show();
    const email = document.querySelector('#am-si-email');
    email.value = 'reader@example.test';
    await new Promise(resolve => setTimeout(resolve));
    expect(document.querySelectorAll('.auth-microsoft-btn')).toHaveLength(0);
    settings.mockResolvedValue(enabled);
    window.dispatchEvent(new Event('online'));
    await new Promise(resolve => setTimeout(resolve));
    expect(document.querySelectorAll('.auth-microsoft-btn')).toHaveLength(4);
    expect(document.querySelector('#am-si-email').value).toBe('reader@example.test');
    window.dispatchEvent(new Event('online'));
    expect(settings).toHaveBeenCalledTimes(2);
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });
  it('does not retry settings for a closed dialog', async () => {
    settings.mockRejectedValue(new Error('offline'));
    AuthModal.open();
    await new Promise(resolve => setTimeout(resolve));
    AuthModal.close();
    window.dispatchEvent(new Event('online'));
    expect(settings).toHaveBeenCalledTimes(1);
  });
  it.each([false, 'false', null, 'error', 'offline'])('omits Microsoft for settings %s', async value => {
    settings.mockImplementation(async () => {
      if (value === 'offline') throw new Error('offline');
      return { ok: value !== 'error', json: async () => ({ external: { azure: value === 'error' ? true : value } }) };
    });
    show();
    await new Promise(resolve => setTimeout(resolve));
    expect(settings).toHaveBeenCalled();
    expect(document.querySelectorAll('.auth-microsoft-btn')).toHaveLength(0);
    expect(document.querySelectorAll('.auth-providers button')).toHaveLength(4);
  });
  it.each(['am-', ''])('uses only email and keeps the signup gate for %s', async prefix => {
    settings.mockResolvedValue({ ok: true, json: async () => ({ external: { azure: true } }) });
    show();
    await vi.waitFor(() => expect(document.querySelectorAll('.auth-microsoft-btn')).toHaveLength(4));
    expect(settings).toHaveBeenCalledWith('https://auth.example/auth/v1/settings', {
      headers: { apikey: 'public-test' }, cache: 'no-store',
    }, 5000);
    const button = tab => document.querySelector('#' + prefix + 'form-' + tab + ' .auth-microsoft-btn');
    expect(button('signin').getAttribute('aria-label')).toBe('Sign in with Microsoft');
    button('signup').click();
    expect(signInWithOAuth).not.toHaveBeenCalled();
    expect(document.getElementById(prefix + 'su-error').textContent).toMatch(/Terms/);
    document.getElementById(prefix + 'su-accept').checked = true;
    button('signup').click();
    button('signin').click();
    expect(signInWithOAuth).toHaveBeenCalledTimes(2);
    for (const [opts] of signInWithOAuth.mock.calls) {
      expect(opts).toEqual({ provider: 'azure', options: { scopes: 'email', redirectTo: location.origin + '/app/' } });
    }
    await Promise.resolve();
  });
});
