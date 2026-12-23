/**
 * OAuth signup terms gate. #884 made the terms checkbox required on both
 * email signup forms, but the OAuth buttons are type="button" and never
 * trigger the form's native validation — a Google/Microsoft/GitHub signup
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
  client: { auth: { signInWithOAuth, resetPasswordForEmail: vi.fn(), updateUser: vi.fn() } },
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
    await ProfileView._handleOAuth('github', true);
    expect(signInWithOAuth).toHaveBeenCalledWith(
      expect.objectContaining({ provider: 'github' })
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

  it('blocks GitHub signup when terms are unchecked', async () => {
    document.getElementById('am-github-btn-su').click();
    await Promise.resolve();
    expect(signInWithOAuth).not.toHaveBeenCalled();
    expect(document.getElementById('am-su-error').textContent).toMatch(/Terms of Service/);
  });

  it('signs in and up with Microsoft, as the sign-in page does', async () => {
    document.getElementById('am-microsoft-btn-su').click();
    await Promise.resolve();
    expect(signInWithOAuth).not.toHaveBeenCalled();
    document.getElementById('am-microsoft-btn').click();
    await vi.waitFor(() => expect(signInWithOAuth).toHaveBeenCalled());
    expect(signInWithOAuth.mock.calls[0][0]).toMatchObject({ provider: 'azure' });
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
  it.each(['am-google-btn', 'am-microsoft-btn', 'am-github-btn'])('%s returns to an address without a #', async (id) => {
    document.getElementById(id).click();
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
    expect(foot.firstElementChild.textContent).toBe('La Forge open source · Apache 2.0');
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
    expect(heading()).toBe('Sign in to La Forge');
    expect(on()).toEqual(['signin']);
    tab('signup');
    expect(heading()).toBe('Create your La Forge account');
    expect(on()).toEqual(['signup']);
    tab('signin');
    expect(heading()).toBe('Sign in to La Forge');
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
    document.body.innerHTML = '<h2 id="profile-auth-title">Sign in to La Forge</h2><form id="form-signin"></form><form id="form-signup"></form>';
    ProfileView._switchTab('signup');
    expect(document.getElementById('profile-auth-title').textContent).toBe('Create your La Forge account');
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
    document.getElementById('am-github-btn').click();
    await vi.waitFor(() => expect(NativeApp.signIn).toHaveBeenCalledWith(SB.client, 'github'));
    document.body.innerHTML = '<div class="auth-error" id="si-error"></div>';
    await ProfileView._handleOAuth('google');
    expect(NativeApp.signIn).toHaveBeenLastCalledWith(SB.client, 'google');
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });
});

describe('Google, Microsoft and GitHub sign-in in the desktop app', () => {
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
    document.getElementById('am-github-btn').click();
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledWith(SB.client, 'github'));
    expect(signInWithOAuth).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.getElementById('am-github-btn')).toBeNull());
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
  });

  it('signs in in the browser from the profile page too, Microsoft included', async () => {
    document.body.innerHTML = '<div class="auth-error" id="si-error"></div>';
    await ProfileView._handleOAuth('azure');
    expect(signIn).toHaveBeenCalledWith(SB.client, 'azure');
    expect(signInWithOAuth).not.toHaveBeenCalled();
  });
});
