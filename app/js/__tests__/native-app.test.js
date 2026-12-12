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
