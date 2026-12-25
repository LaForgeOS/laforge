/**
 * NativeApp: the iPhone and iPad app's Google and GitHub sign-in. The page
 * gets the provider's address from Supabase without leaving, Apple's
 * sign-in sheet (the WebAuth plugin) opens it, and the address it comes
 * back to signs the page in.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
eval(readFileSync(resolve(here, '../lib/native-app.js'), 'utf-8').replace(/^const NativeApp\s*=/m, 'globalThis.NativeApp ='));

function fakeClient() {
  return {
    auth: {
      signInWithOAuth: vi.fn(async () => ({ data: { url: 'https://auth.example/authorize?provider=google' }, error: null })),
      setSession: vi.fn(async () => ({ error: null })),
      exchangeCodeForSession: vi.fn(async () => ({ error: null })),
    },
  };
}

function inApp(back) {
  const nativePromise = vi.fn(async () => (typeof back === 'function' ? back() : { url: back }));
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', nativePromise };
  return nativePromise;
}

describe('NativeApp', () => {
  afterEach(() => { delete window.Capacitor; });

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

  it('asks for the sign-in address without leaving the page, and opens it in the sign-in sheet', async () => {
    const c = fakeClient();
    const open = inApp('com.laforgeos.app://auth#access_token=a1&refresh_token=r1&token_type=bearer');
    await expect(NativeApp.signIn(c, 'google')).resolves.toBe(true);
    expect(c.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: 'com.laforgeos.app://auth', skipBrowserRedirect: true },
    });
    expect(open).toHaveBeenCalledWith('WebAuth', 'start', { url: 'https://auth.example/authorize?provider=google', callbackScheme: 'com.laforgeos.app' });
    expect(c.auth.setSession).toHaveBeenCalledWith({ access_token: 'a1', refresh_token: 'r1' });
  });

  it('exchanges a code when the sign-in comes back with one', async () => {
    const c = fakeClient();
    inApp('com.laforgeos.app://auth?code=xyz');
    await expect(NativeApp.signIn(c, 'github')).resolves.toBe(true);
    expect(c.auth.exchangeCodeForSession).toHaveBeenCalledWith('xyz');
    expect(c.auth.setSession).not.toHaveBeenCalled();
  });

  it('resolves false, quietly, when the person closes the sheet', async () => {
    const c = fakeClient();
    inApp(() => { throw Object.assign(new Error('Sign-in was canceled.'), { code: 'CANCELED' }); });
    await expect(NativeApp.signIn(c, 'google')).resolves.toBe(false);
    expect(c.auth.setSession).not.toHaveBeenCalled();
  });

  it("says what the provider said when it refuses", async () => {
    inApp('com.laforgeos.app://auth#error=access_denied&error_description=The+user+denied+access');
    await expect(NativeApp.signIn(fakeClient(), 'github')).rejects.toThrow('The user denied access');
  });

  it("doesn't sign in on an address with no session in it", async () => {
    const c = fakeClient();
    inApp('com.laforgeos.app://auth#access_token=only');
    await expect(NativeApp.signIn(c, 'google')).rejects.toThrow("Sign-in didn't finish");
    expect(c.auth.setSession).not.toHaveBeenCalled();
  });

  it('passes on any other failure to open the sheet', async () => {
    inApp(() => { throw Object.assign(new Error("Couldn't open the sign-in sheet."), { code: 'FAILED' }); });
    await expect(NativeApp.signIn(fakeClient(), 'google')).rejects.toThrow("Couldn't open the sign-in sheet.");
  });

  it('refuses outside the app', async () => {
    await expect(NativeApp.signIn(fakeClient(), 'google')).rejects.toThrow('Not in the app.');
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
