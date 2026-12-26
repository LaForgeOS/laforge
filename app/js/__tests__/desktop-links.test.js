/**
 * DesktopLinks: the desktop app's laforge:// links, as the page takes them,
 * and Google, Microsoft and GitHub sign-in in the user's own browser with
 * PKCE: the page keeps the verifier, the browser brings back only a code.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
eval(readFileSync(resolve(here, '../lib/desktop-links.js'), 'utf-8').replace(/^const DesktopLinks\s*=/m, 'globalThis.DesktopLinks ='));

const tick = () => new Promise(r => setTimeout(r, 0));

function desktop(links = []) {
  let listener = null;
  const queue = [...links];
  const d = {
    isDesktop: true,
    appLinks: {
      take: vi.fn(async () => queue.splice(0)),
      onLink: vi.fn((fn) => { listener = fn; return () => {}; }),
    },
    // As main.js does: a link comes in, then the page is told.
    send(link) { queue.push(link); listener && listener(); },
  };
  window.NiceDesktop = d;
  return d;
}

function pkceClient() {
  return {
    auth: {
      signInWithOAuth: vi.fn(async () => ({ data: { url: 'https://x.supabase.co/auth/v1/authorize?provider=google&code_challenge=c' }, error: null })),
      exchangeCodeForSession: vi.fn(async () => ({ data: { session: { access_token: 'a1', refresh_token: 'r1' } }, error: null })),
    },
  };
}

let pk;
beforeEach(() => {
  pk = pkceClient();
  globalThis.SB = { pkceClient: vi.fn(() => pk) };
  globalThis.IntegrationsView = { desktopConnected: vi.fn() };
  window.open = vi.fn();
  DesktopLinks._reset();
});
afterEach(() => { delete window.NiceDesktop; });

describe('DesktopLinks', () => {
  it('does nothing in a browser', async () => {
    expect(DesktopLinks.isDesktop()).toBe(false);
    DesktopLinks.start();
    await expect(DesktopLinks.signIn({}, 'google')).rejects.toThrow();
  });

  it('takes the links that came before the page started, and each new one', async () => {
    const d = desktop([{ kind: 'connected', service: 'stripe' }]);
    DesktopLinks.start();
    await tick();
    expect(IntegrationsView.desktopConnected).toHaveBeenCalledWith('stripe', undefined, false);
    d.send({ kind: 'connected', service: 'github', claim: 'c'.repeat(43) });
    await tick();
    expect(IntegrationsView.desktopConnected).toHaveBeenLastCalledWith('github', 'c'.repeat(43), false);
    expect(IntegrationsView.desktopConnected).toHaveBeenCalledTimes(2);
  });

  it('hands on a sign-in declined at the provider', async () => {
    const d = desktop();
    DesktopLinks.start();
    d.send({ kind: 'connected', service: 'stripe', declined: true });
    await tick();
    expect(IntegrationsView.desktopConnected).toHaveBeenCalledWith('stripe', undefined, true);
  });

  it('claims a held sign-in once, even when its link comes again (the return page\'s button after it opened the app)', async () => {
    const d = desktop();
    DesktopLinks.start();
    const link = { kind: 'connected', service: 'stripe', claim: 'c'.repeat(43) };
    d.send(link);
    await tick();
    d.send({ ...link });
    await tick();
    expect(IntegrationsView.desktopConnected).toHaveBeenCalledTimes(1);
    expect(IntegrationsView.desktopConnected).toHaveBeenCalledWith('stripe', 'c'.repeat(43), false);
  });

  it('signs in in the browser and exchanges the code it brings back with its own verifier', async () => {
    const d = desktop();
    DesktopLinks.start();
    const main = { auth: { setSession: vi.fn(async () => ({ error: null })) } };
    const done = DesktopLinks.signIn(main, 'google');
    await tick();
    expect(pk.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: 'https://laforgeos.com/desktop-return', skipBrowserRedirect: true },
    });
    expect(window.open).toHaveBeenCalledWith('https://x.supabase.co/auth/v1/authorize?provider=google&code_challenge=c', '_blank', 'noopener');
    d.send({ kind: 'auth', code: 'code-1' });
    await expect(done).resolves.toBe(true);
    expect(pk.auth.exchangeCodeForSession).toHaveBeenCalledWith('code-1');
    expect(main.auth.setSession).toHaveBeenCalledWith({ access_token: 'a1', refresh_token: 'r1' });
  });

  it('ignores a sign-in link nobody is waiting for', async () => {
    const d = desktop();
    DesktopLinks.start();
    d.send({ kind: 'auth', code: 'stray' });
    await tick();
    expect(pk.auth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  // Any web page can open the link while a sign-in waits: its words are not LaForge's.
  it('ends a sign-in the provider refused in its own words, not the link\'s', async () => {
    const d = desktop();
    DesktopLinks.start();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const done = DesktopLinks.signIn({ auth: { setSession: vi.fn() } }, 'github');
    await tick();
    d.send({ kind: 'auth', error: 'Your account is locked. Call this number' });
    await expect(done).rejects.toThrow(/^Sign-in didn't finish\. Try again\.$/);
    expect(console.warn.mock.calls.flat().join(' ')).toContain('Your account is locked');
  });

  it('lets a new sign-in take over from one left unfinished', async () => {
    const d = desktop();
    DesktopLinks.start();
    const main = { auth: { setSession: vi.fn(async () => ({ error: null })) } };
    const first = DesktopLinks.signIn(main, 'google');
    await tick();
    const second = DesktopLinks.signIn(main, 'azure');
    expect(pk.auth.signInWithOAuth).toHaveBeenLastCalledWith({
      provider: 'azure',
      options: { scopes: 'email', redirectTo: 'https://laforgeos.com/desktop-return', skipBrowserRedirect: true },
    });
    await expect(first).resolves.toBe(false);
    await tick();
    d.send({ kind: 'auth', code: 'code-2' });
    await expect(second).resolves.toBe(true);
    expect(pk.auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });
});
