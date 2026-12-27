/**
 * NativeApp: the phone and tablet app's Google and Microsoft sign-in. The page
 * gets the provider's address from Supabase without leaving, a browser opens
 * it (Apple's sign-in sheet, or a tab on Android: the WebAuth plugin), and
 * the address it comes back to brings a code. Only the secret kept in the
 * app turns that code into a session.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
eval(readFileSync(resolve(here, '../lib/native-app.js'), 'utf-8').replace(/^const NativeApp\s*=/m, 'globalThis.NativeApp ='));

const VERIFIER = 'nice-auth-phone-code-verifier';

// The app's own client, which only takes the session, and the one that signs in.
const mainClient = () => ({ auth: {
  getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
  setSession: vi.fn(async () => ({ error: null })),
} });
const emailSession = { data: { session: { user: { id: 'email-account' } } }, error: null };
let pk;
function signInClient() {
  return {
    auth: {
      signInWithOAuth: vi.fn(async () => { localStorage.setItem(VERIFIER, '"v1"'); return { data: { url: 'https://auth.example/authorize?provider=google&code_challenge=c' }, error: null }; }),
      exchangeCodeForSession: vi.fn(async () => { localStorage.removeItem(VERIFIER); return { data: { session: { access_token: 'a1', refresh_token: 'r1' } }, error: null }; }),
    },
  };
}
beforeEach(() => { localStorage.clear(); pk = signInClient(); globalThis.SB = { pkceClient: vi.fn(() => pk) }; });
afterEach(() => { delete globalThis.SB; });

function inApp(back) {
  const nativePromise = vi.fn(async () => (typeof back === 'function' ? back() : { url: back }));
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', nativePromise };
  return nativePromise;
}

describe('NativeApp', () => {
  afterEach(() => { delete window.Capacitor; });

  it.each(['ios', 'android'])('requests just email for Microsoft with the app callback on %s', async os => {
    inApp('com.laforgeos.app://auth?code=test');
    window.Capacitor.getPlatform = () => os;
    await expect(NativeApp.signIn(mainClient(), 'azure')).resolves.toBe(true);
    expect(pk.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'azure',
      options: { scopes: 'email', redirectTo: 'com.laforgeos.app://auth', skipBrowserRedirect: true },
    });
    expect(pk.auth.exchangeCodeForSession).toHaveBeenCalledWith('test');
  });

  it('is off in a browser and the desktop app', () => {
    expect(NativeApp.isApp()).toBe(false);
    expect(NativeApp.platform()).toBe('');
    window.Capacitor = { isNativePlatform: () => false, getPlatform: () => 'web' };
    expect(NativeApp.isApp()).toBe(false);
  });

  it('knows it is in the iPhone and iPad app', () => {
    inApp('com.laforgeos.app://auth');
    expect(NativeApp.isApp()).toBe(true);
    expect(NativeApp.platform()).toBe('ios');
  });

  it('asks for the sign-in address without leaving the page, opens it in a browser, and signs in with the code it brings', async () => {
    const c = mainClient();
    const open = inApp('com.laforgeos.app://auth?code=xyz');
    await expect(NativeApp.signIn(c, 'google')).resolves.toBe(true);
    expect(pk.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: 'com.laforgeos.app://auth', skipBrowserRedirect: true },
    });
    expect(open).toHaveBeenCalledWith('WebAuth', 'start', { url: 'https://auth.example/authorize?provider=google&code_challenge=c', callbackScheme: 'com.laforgeos.app' });
    expect(pk.auth.exchangeCodeForSession).toHaveBeenCalledWith('xyz');
    expect(c.auth.setSession).toHaveBeenCalledWith({ access_token: 'a1', refresh_token: 'r1' });
  });

  it("keeps the code's secret where the app finds it after a restart, and nothing else", async () => {
    inApp('com.laforgeos.app://auth?code=xyz');
    await NativeApp.signIn(mainClient(), 'google');
    const { storage, storageKey } = SB.pkceClient.mock.lastCall[0];
    localStorage.clear();
    storage.setItem(storageKey + '-code-verifier', '"v2"');
    storage.setItem(storageKey, '{"access_token":"a1"}');
    const kept = () => [VERIFIER, storageKey].map(k => localStorage.getItem(k));
    expect(kept()).toEqual(['"v2"', null]);
    expect([storage.getItem(VERIFIER), storage.getItem(storageKey)]).toEqual(['"v2"', null]);
    storage.removeItem(VERIFIER);
    expect(kept()).toEqual([null, null]);
  });

  it('resolves false, quietly, when the person closes the browser', async () => {
    const c = mainClient();
    inApp(() => { throw Object.assign(new Error('Sign-in was canceled.'), { code: 'CANCELED' }); });
    await expect(NativeApp.signIn(c, 'google')).resolves.toBe(false);
    expect(c.auth.setSession).not.toHaveBeenCalled();
  });

  it('keeps one Android verifier and browser on a double tap, then allows another sign-in', async () => {
    const c = mainClient();
    const open = inApp('com.laforgeos.app://auth?code=original');
    window.Capacitor.getPlatform = () => 'android';
    const first = NativeApp.signIn(c, 'google');
    const second = NativeApp.signIn(c, 'google');
    expect(await Promise.all([first, second])).toEqual([true, false]);
    expect(SB.pkceClient).toHaveBeenCalledTimes(1);
    expect(pk.auth.signInWithOAuth).toHaveBeenCalledExactlyOnceWith({
      provider: 'google', options: { redirectTo: 'com.laforgeos.app://auth', skipBrowserRedirect: true },
    });
    expect(open).toHaveBeenCalledTimes(1);
    expect(pk.auth.exchangeCodeForSession.mock.calls).toEqual([['original']]);
    expect(c.auth.setSession).toHaveBeenCalledTimes(1);
    open.mockResolvedValueOnce({ url: 'com.laforgeos.app://auth?code=retry' });
    await expect(NativeApp.signIn(c, 'google')).resolves.toBe(true);
  });

  it('leaves an email session established while the Android browser was open alone', async () => {
    const c = mainClient();
    inApp(() => {
      c.auth.getSession.mockResolvedValue(emailSession);
      return { url: 'com.laforgeos.app://auth?code=browser-late' };
    });
    window.Capacitor.getPlatform = () => 'android';
    await expect(NativeApp.signIn(c, 'google')).resolves.toBe(false);
    expect(pk.auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(c.auth.setSession).not.toHaveBeenCalled();
    expect(localStorage.getItem(VERIFIER)).toBeNull();
  });

  // Another app can open the same address while a sign-in waits.
  it.each([
    ['an error in its own words', 'com.laforgeos.app://auth#error=access_denied&error_description=Call+this+number'],
    ['a session someone made', 'com.laforgeos.app://auth#access_token=a9&refresh_token=r9'],
    ['nothing', 'com.laforgeos.app://auth'],
  ])('takes only a code from the link: not %s', async (_, link) => {
    const c = mainClient();
    inApp(link);
    await expect(NativeApp.signIn(c, 'github')).rejects.toThrow(/^Sign-in didn't finish\. Try again\.$/);
    expect(c.auth.setSession).not.toHaveBeenCalled();
  });

  it('passes on any other failure to open the browser', async () => {
    inApp(() => { throw Object.assign(new Error("Couldn't open the sign-in sheet."), { code: 'FAILED' }); });
    await expect(NativeApp.signIn(mainClient(), 'google')).rejects.toThrow("Couldn't open the sign-in sheet.");
  });

  it('refuses outside the app', async () => {
    await expect(NativeApp.signIn(mainClient(), 'google')).rejects.toThrow('Not in the app.');
  });
});

// Android may end the app while the browser is in front. The link then starts
// it anew, or comes after the wait was given up, and no one took it.
describe('NativeApp.finishSignIn', () => {
  const LINK = 'com.laforgeos.app://auth?code=late';
  const settle = () => new Promise(r => setTimeout(r, 0));
  let app, launch;
  beforeEach(() => {
    launch = null;
    app = { open: null, addListener: vi.fn((name, fn) => { if (name === 'appUrlOpen') app.open = (url) => fn({ url }); }), getLaunchUrl: vi.fn(async () => (launch ? { url: launch } : undefined)) };
    inApp(() => new Promise(() => {}));
    window.Capacitor.Plugins = { App: app };
    SB.client = mainClient();
    globalThis.AuthModal = { close: vi.fn() };
    globalThis.Notify = { send: vi.fn() };
  });
  afterEach(() => { delete window.Capacitor; delete globalThis.AuthModal; delete globalThis.Notify; });

  it('signs in with the link that started the app, once', async () => {
    localStorage.setItem(VERIFIER, '"v1"');
    launch = LINK;
    NativeApp.finishSignIn();
    await settle();
    app.open(LINK);   // the same link, told a second time
    await settle();
    expect(pk.auth.exchangeCodeForSession.mock.calls).toEqual([['late']]);
    expect(SB.client.auth.setSession).toHaveBeenCalledWith({ access_token: 'a1', refresh_token: 'r1' });
    expect(AuthModal.close).toHaveBeenCalled();
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('keeps Android cold-start recovery in charge until the exchange finishes', async () => {
    window.Capacitor.getPlatform = () => 'android';
    localStorage.setItem(VERIFIER, '"pending"');
    launch = LINK + '-restart';
    let finish;
    pk.auth.exchangeCodeForSession.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    window.Capacitor.nativePromise = vi.fn(async () => ({ url: LINK + '-new' }));
    NativeApp.finishSignIn();
    await settle();
    const duplicate = await NativeApp.signIn(SB.client, 'google');
    const kept = localStorage.getItem(VERIFIER);
    finish({ data: { session: { access_token: 'a1', refresh_token: 'r1' } }, error: null });
    await settle();
    expect(duplicate).toBe(false);
    expect(kept).toBe('"pending"');
    expect(window.Capacitor.nativePromise).not.toHaveBeenCalled();
    expect(pk.auth.exchangeCodeForSession.mock.calls).toEqual([['late-restart']]);
    expect(SB.client.auth.setSession).toHaveBeenCalledTimes(1);
    expect(AuthModal.close).toHaveBeenCalledTimes(1);
  });

  it('explains a missing Android return, but still accepts a delayed Google link exactly once', async () => {
    window.Capacitor.getPlatform = () => 'android';
    window.Capacitor.nativePromise = vi.fn().mockRejectedValue({ code: 'NO_CALLBACK', message: 'untrusted' });
    NativeApp.finishSignIn();
    await expect(NativeApp.signIn(SB.client, 'google')).rejects.toThrow('If Google is still open, finish signing in there. Otherwise, tap Google again.');
    expect(pk.auth.signInWithOAuth).toHaveBeenCalledTimes(1);
    expect(pk.auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(SB.client.auth.setSession).not.toHaveBeenCalled();
    expect(localStorage.getItem(VERIFIER)).toBe('"v1"');
    await app.open(LINK + '-after-return');
    await app.open(LINK + '-after-return');
    expect(pk.auth.exchangeCodeForSession.mock.calls).toEqual([['late-after-return']]);
    expect(SB.client.auth.setSession).toHaveBeenCalledTimes(1);
    expect(AuthModal.close).toHaveBeenCalledTimes(1);
  });

  it('discards a delayed Google callback after Android browser cancellation and email sign-in', async () => {
    window.Capacitor.getPlatform = () => 'android';
    window.Capacitor.nativePromise = vi.fn(async () => { throw Object.assign(new Error('closed'), { code: 'CANCELED' }); });
    NativeApp.finishSignIn();
    await expect(NativeApp.signIn(SB.client, 'google')).resolves.toBe(false);
    expect(localStorage.getItem(VERIFIER)).toBeTruthy();
    SB.client.auth.getSession.mockResolvedValueOnce(emailSession);
    await app.open(LINK + '-cancelled');
    expect(localStorage.getItem(VERIFIER)).toBeNull();
    await app.open(LINK + '-cancelled'); // Even if the email account has since signed out.
    expect(pk.auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(SB.client.auth.setSession).not.toHaveBeenCalled();
    expect(AuthModal.close).not.toHaveBeenCalled();
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('retains an email session established during the Android code exchange', async () => {
    window.Capacitor.getPlatform = () => 'android';
    localStorage.setItem(VERIFIER, '"pending"');
    pk.auth.exchangeCodeForSession.mockImplementationOnce(async () => {
      SB.client.auth.getSession.mockResolvedValue(emailSession);
      return { data: { session: { access_token: 'a1', refresh_token: 'r1' } }, error: null };
    });
    NativeApp.finishSignIn();
    await app.open(LINK + '-during');
    expect(pk.auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(SB.client.auth.setSession).not.toHaveBeenCalled();
    expect(localStorage.getItem(VERIFIER)).toBeNull();
    expect(AuthModal.close).not.toHaveBeenCalled();
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('does not assume Android is signed out when session lookup failed', async () => {
    window.Capacitor.getPlatform = () => 'android';
    localStorage.setItem(VERIFIER, '"pending"');
    SB.client.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('unavailable') });
    NativeApp.finishSignIn();
    await app.open(LINK + '-lookup');
    expect(pk.auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(SB.client.auth.setSession).not.toHaveBeenCalled();
    expect(Notify.send).toHaveBeenCalledExactlyOnceWith({ title: "Sign-in didn't finish", message: 'Try again.', type: 'error' });
  });

  it.each(['?error=access_denied', '#error=server_error'])('shows one generic Android error for a late %s and still lets a valid link finish', async error => {
    window.Capacitor.getPlatform = () => 'android';
    window.Capacitor.nativePromise = vi.fn(async () => { throw Object.assign(new Error('closed'), { code: 'CANCELED' }); });
    const failed = 'com.laforgeos.app://auth' + error + '&error_description=Untrusted';
    NativeApp.finishSignIn();
    await app.open(failed); // No sign-in pending.
    await expect(NativeApp.signIn(SB.client, 'google')).resolves.toBe(false);
    await app.open(failed.replace('://auth', '://auth-extra'));
    await app.open(failed.replace('://auth', '://pair'));
    await app.open('com.laforgeos.app://auth-extra?code=other');
    expect(Notify.send).not.toHaveBeenCalled();
    await app.open(failed);
    await app.open(failed);
    expect(Notify.send).toHaveBeenCalledExactlyOnceWith({ title: "Sign-in didn't finish", message: 'Try again.', type: 'error' });
    expect(pk.auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(AuthModal.close).not.toHaveBeenCalled();
    const success = LINK + (error[0] === '?' ? '-query' : '-hash');
    await app.open(success);
    await app.open(success);
    expect(SB.client.auth.setSession).toHaveBeenCalledTimes(1);
    expect(AuthModal.close).toHaveBeenCalledTimes(1);
  });

  it('takes no code when no sign-in was begun here, and no other link', async () => {
    launch = LINK;
    NativeApp.finishSignIn();
    await settle();
    localStorage.setItem(VERIFIER, '"v1"');
    app.open('com.laforgeos.app://pair?code=1');
    app.open('com.laforgeos.app://auth#access_token=a9&refresh_token=r9');
    await settle();
    expect(pk.auth.exchangeCodeForSession).not.toHaveBeenCalled();
    expect(SB.client.auth.setSession).not.toHaveBeenCalled();
  });

  it('leaves a link to the sign-in that waits for it, also after a second press', async () => {
    const ends = [];
    window.Capacitor.nativePromise = () => new Promise((_, no) => { ends.push(() => no(Object.assign(new Error('closed'), { code: 'CANCELED' }))); });
    NativeApp.finishSignIn();
    const first = NativeApp.signIn(SB.client, 'google'), second = NativeApp.signIn(SB.client, 'google');
    await settle();
    ends[0]();
    await expect(first).resolves.toBe(false);
    app.open(LINK + '-3');
    await settle();
    expect(pk.auth.exchangeCodeForSession).not.toHaveBeenCalled();
    // Closed too soon, the browser still brings the link: now it is taken.
    ends[1]();
    await expect(second).resolves.toBe(false);
    app.open(LINK + '-3');
    await settle();
    expect(pk.auth.exchangeCodeForSession.mock.calls).toEqual([['late-3']]);
  });

  it('says so when the code no longer works', async () => {
    localStorage.setItem(VERIFIER, '"v1"');
    pk.auth.exchangeCodeForSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('flow state expired') });
    launch = LINK + '-2';
    NativeApp.finishSignIn();
    await settle();
    expect(Notify.send).toHaveBeenCalledWith({ title: "Sign-in didn't finish", message: 'Try again.', type: 'error' });
    expect(AuthModal.close).not.toHaveBeenCalled();
  });
});

// A web view has no downloads: Export said it had worked and saved nothing.
describe('NativeApp.save', () => {
  const file = () => new Blob(['{"a":1}'], { type: 'application/json' });
  const share = (fn) => { Object.defineProperty(navigator, 'share', { value: fn, configurable: true }); return fn; };
  afterEach(() => { delete window.Capacitor; delete navigator.share; });

  it('hands the file to the share sheet on iPhone and iPad', async () => {
    inApp('');
    const sheet = share(vi.fn(async () => {}));
    await expect(NativeApp.save('backup.json', file())).resolves.toBe(true);
    const [f] = sheet.mock.lastCall[0].files;
    expect([f.name, f.type, f.size]).toEqual(['backup.json', 'application/json', 7]);
  });

  it('says so when the sheet is closed without saving, and throws when it fails', async () => {
    inApp('');
    share(async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }); });
    await expect(NativeApp.save('backup.json', file())).resolves.toBe(false);
    share(async () => { throw new Error('no'); });
    await expect(NativeApp.save('backup.json', file())).rejects.toThrow('no');
  });

  it('asks Android where to save it', async () => {
    const nativePromise = vi.fn(async () => ({}));
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', nativePromise };
    await expect(NativeApp.save('page.html', new Blob(['hi'], { type: 'text/html;charset=utf-8' }))).resolves.toBe(true);
    expect(nativePromise).toHaveBeenCalledWith('SaveFile', 'save', { name: 'page.html', type: 'text/html', data: btoa('hi') });
    nativePromise.mockRejectedValueOnce(Object.assign(new Error('not saved'), { code: 'CANCELED' }));
    await expect(NativeApp.save('page.html', file())).resolves.toBe(false);
    nativePromise.mockRejectedValueOnce(Object.assign(new Error('full'), { code: 'FAILED' }));
    await expect(NativeApp.save('page.html', file())).rejects.toThrow('full');
  });

  it('refuses outside the app', async () => {
    await expect(NativeApp.save('a.txt', file())).rejects.toThrow('Not in the app.');
  });
});

// With the phone in dark mode and a light theme, the system's white status
// bar icons vanished on the page's white: they follow the page instead.
describe('NativeApp.matchBars', () => {
  let setStyle;
  beforeEach(() => {
    setStyle = vi.fn(async () => {});
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', nativePromise: vi.fn(), Plugins: { SystemBars: { setStyle } } };
  });
  afterEach(() => { delete window.Capacitor; document.documentElement.style.removeProperty('--bg'); });

  it('asks for dark icons on a light page', () => {
    document.documentElement.style.setProperty('--bg', '#ffffff');
    NativeApp.matchBars();
    expect(setStyle).toHaveBeenCalledWith({ style: 'LIGHT' });
  });

  it('asks for light icons on a dark page', () => {
    document.documentElement.style.setProperty('--bg', '#080808');
    NativeApp.matchBars();
    expect(setStyle).toHaveBeenCalledWith({ style: 'DARK' });
  });

  it('reads #rgb, #rrggbb and rgb(), and splits at the contrast crossover', () => {
    expect(NativeApp._isDark('#000')).toBe(true);
    expect(NativeApp._isDark('#fff')).toBe(false);
    expect(NativeApp._isDark('rgb(10, 10, 10)')).toBe(true);
    expect(NativeApp._isDark('rgba(250, 250, 250, 1)')).toBe(false);
    // Either side of luminance 0.179: #757575 (0.178) and #767676 (0.181).
    expect(NativeApp._isDark('#757575')).toBe(true);
    expect(NativeApp._isDark('#767676')).toBe(false);
    // Unreadable or transparent: treated as light, the default theme.
    expect(NativeApp._isDark('oklch(0.5 0 0)')).toBe(false);
    expect(NativeApp._isDark('rgba(0, 0, 0, 0)')).toBe(false);
  });

  it('does nothing in a browser, or without the plugin', () => {
    delete window.Capacitor;
    expect(() => NativeApp.matchBars()).not.toThrow();
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: {} };
    expect(() => NativeApp.matchBars()).not.toThrow();
  });

  it('runs at start and on every change of theme, in the app', () => {
    const nice = readFileSync(resolve(here, '../nice.js'), 'utf-8');
    const block = nice.slice(nice.indexOf("classList.add('native-app'"), nice.indexOf('_bannerStack();', nice.indexOf("classList.add('native-app'")));
    expect(block).toContain('NativeApp.matchBars();');
    expect(block).toContain("document.addEventListener('nice:theme-change', NativeApp.matchBars);");
  });
});

// Android's Back, which the web view alone takes as "one page back".
describe('NativeApp.followBack', () => {
  let press, app, back;
  beforeEach(() => {
    app = { addListener: vi.fn((name, fn) => { if (name === 'backButton') press = fn; }), minimizeApp: vi.fn(async () => {}) };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { App: app } };
    back = vi.spyOn(history, 'back').mockImplementation(() => {});
    press = null;
    NativeApp.followBack();
  });
  afterEach(() => { delete window.Capacitor; document.body.innerHTML = ''; back.mockRestore(); });
  const shown = (node) => { node.getClientRects = () => [{}]; return node; };

  it('goes a page back, and leaves the app from the first page', () => {
    press({ canGoBack: true });
    expect(back).toHaveBeenCalledTimes(1);
    expect(app.minimizeApp).not.toHaveBeenCalled();
    press({ canGoBack: false });
    expect(back).toHaveBeenCalledTimes(1);
    expect(app.minimizeApp).toHaveBeenCalledTimes(1);
  });

  it('closes what is open first, and goes nowhere', () => {
    let open = true;
    const shut = (e) => { if (e.key === 'Escape' && open) { e.preventDefault(); open = false; } };
    document.addEventListener('keydown', shut);
    press({ canGoBack: true });
    expect(open).toBe(false);
    expect(back).not.toHaveBeenCalled();
    press({ canGoBack: true });
    expect(back).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', shut);
  });

  it('asks a menu that only listens to itself, the last opened first', () => {
    document.body.innerHTML = '<div role="menu" id="under"></div><div role="menu" id="hidden"></div><div role="menu" id="over"></div>';
    const seen = [];
    for (const id of ['under', 'hidden', 'over']) document.getElementById(id).addEventListener('keydown', (e) => { seen.push(id); e.preventDefault(); });
    shown(document.getElementById('under')); shown(document.getElementById('over'));
    press({ canGoBack: true });
    expect(seen).toEqual(['over']);
    expect(back).not.toHaveBeenCalled();
  });

  it('closes the browser\'s own window as the browser would, and leaves one that says no', () => {
    document.body.innerHTML = '<dialog id="under" open></dialog><dialog id="over" open></dialog>';
    const [under, over] = document.querySelectorAll('dialog');
    under.close = vi.fn(); over.close = vi.fn(() => over.removeAttribute('open'));
    press({ canGoBack: true });
    expect(over.close).toHaveBeenCalledTimes(1);
    expect(under.close).not.toHaveBeenCalled();
    under.addEventListener('cancel', (e) => e.preventDefault());   // it is busy
    press({ canGoBack: true });
    expect(under.close).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });

  it('closes the panel that covers a chat on a phone, and leaves one beside it', () => {
    document.body.innerHTML = '<aside class="nc-side" style="position:absolute"><button data-act="artifact-close"></button></aside>';
    const click = vi.fn();
    document.querySelector('button').addEventListener('click', click);
    press({ canGoBack: true });
    expect(click).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    document.querySelector('.nc-side').style.position = 'relative';
    press({ canGoBack: true });
    expect(click).toHaveBeenCalledTimes(1);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('listens in the Android app only, from the start', () => {
    app.addListener.mockClear();
    window.Capacitor.getPlatform = () => 'ios';
    NativeApp.followBack();
    delete window.Capacitor;
    NativeApp.followBack();
    expect(app.addListener).not.toHaveBeenCalled();
    const nice = readFileSync(resolve(here, '../nice.js'), 'utf-8');
    const block = nice.slice(nice.indexOf("classList.add('native-app'"), nice.indexOf('_bannerStack();', nice.indexOf("classList.add('native-app'")));
    expect(block).toContain('NativeApp.followBack();');
  });
});
