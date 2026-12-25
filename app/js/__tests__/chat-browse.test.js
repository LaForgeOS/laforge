/**
 * ChatBrowse (lib/chat-browse.js): reading the pages a user links in a
 * NICE chat (web search itself is the model's own). Pinned here:
 *   - addresses are http or https only, https assumed,
 *   - pages are read through the server only, never the desktop app's
 *     signed-in browser, and only addresses the reply holds,
 *   - every result tells the model the page is data,
 *   - step lines describe each read.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-browse.js');

let fetchPage;
beforeEach(() => {
  ChatBrowse._reset();
  delete window.NiceDesktop;
  fetchPage = vi.fn(async (url) => ({ url, title: 'Server copy', text: 'From the server', links: [] }));
  globalThis.BrowserTools = { fetchPage };
});

describe('ChatBrowse.read', () => {
  it('reads an address the user gave through the server, assuming https', async () => {
    ChatBrowse.allow(ChatBrowse.addressesIn('Look at https://example.com/a, please.'));
    const r = await ChatBrowse.read('example.com/a');
    expect(fetchPage).toHaveBeenCalledWith('https://example.com/a');
    expect(r).toMatchObject({ url: 'https://example.com/a', title: 'Server copy', text: 'From the server', note: ChatBrowse.NOTE });
    expect(ChatBrowse.page('https://example.com/a#top').title).toBe('Server copy');
  });

  it('keeps whether the server says the page may be framed, true only when it says so', async () => {
    ChatBrowse.allow(['https://ok.test/', 'https://no.test/', 'https://quiet.test/']);
    fetchPage.mockImplementation(async (url) => ({ url, title: 'T', text: 'x', links: [], frameable: url.includes('ok') ? true : url.includes('no') ? false : 'yes' }));
    expect((await ChatBrowse.read('https://ok.test/')).frameable).toBe(true);
    expect((await ChatBrowse.read('https://no.test/')).frameable).toBe(false);
    expect((await ChatBrowse.read('https://quiet.test/')).frameable).toBe(false);
    expect(ChatBrowse.page('https://ok.test/').frameable).toBe(true);
  });

  it('reads past the cache only when asked to read fresh', async () => {
    ChatBrowse.allow(['https://example.com/a']);
    await ChatBrowse.read('https://example.com/a');
    expect(fetchPage).toHaveBeenLastCalledWith('https://example.com/a');
    await ChatBrowse.read('https://example.com/a', undefined, { fresh: true });
    expect(fetchPage).toHaveBeenLastCalledWith('https://example.com/a', { noCache: true });
  });

  it('refuses an address nobody gave it, so it can\'t carry the chat off', async () => {
    ChatBrowse.allow(['https://example.com/a']);
    await expect(ChatBrowse.read('https://evil.test/?d=secret')).rejects.toThrow('an address from the user');
    await expect(ChatBrowse.read('https://example.com/a?d=secret')).rejects.toThrow('an address from the user');
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('may read the home page of a site it has seen, and links on pages it read', async () => {
    ChatBrowse.allow(['https://example.com/a']);
    fetchPage.mockResolvedValueOnce({ url: 'https://example.com/', title: 'Home', text: 'Hi', links: ['https://example.com/docs', 'javascript:x'] });
    const r = await ChatBrowse.read('https://example.com');
    expect(r.links).toEqual(['https://example.com/docs']);
    await expect(ChatBrowse.read('https://example.com/docs')).resolves.toMatchObject({ title: 'Server copy' });
  });

  it('refuses addresses that are not http or https', async () => {
    await expect(ChatBrowse.read('file:///etc/passwd')).rejects.toThrow('Only http and https');
    await expect(ChatBrowse.read('javascript:alert(1)')).rejects.toThrow('Only http and https');
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it('never opens the page in the desktop app\'s signed-in browser', async () => {
    const br = { onState: () => () => {}, state: async () => ({}), open: vi.fn(), read: vi.fn() };
    window.NiceDesktop = { browser: br };
    ChatBrowse.allow(['https://example.com/']);
    await ChatBrowse.read('https://example.com/');
    expect(br.open).not.toHaveBeenCalled();
    expect(br.read).not.toHaveBeenCalled();
    expect(fetchPage).toHaveBeenCalled();
  });

  it('cuts a very long page', async () => {
    ChatBrowse.allow(['https://x.test/']);
    fetchPage.mockResolvedValueOnce({ url: 'https://x.test/', title: 'Long', text: 'a'.repeat(20000) });
    const r = await ChatBrowse.read('https://x.test/');
    expect(r.text.length).toBeLessThan(12100);
    expect(r.text).toContain('cut');
  });
});

describe('ChatBrowse.describe', () => {
  it('names each read for the reply\'s step lines', () => {
    expect(ChatBrowse.describe('read_page', { url: 'www.example.com/a' })).toEqual({ kind: 'read', title: 'Read example.com', url: 'https://www.example.com/a' });
    expect(ChatBrowse.describe('read_page', { url: 'javascript:x' }).url).toBe('');
  });
});

describe('ChatBrowse.addressesIn', () => {
  it('keeps the brackets that are part of an address, and drops the ones around it', async () => {
    expect(ChatBrowse.addressesIn('See https://en.wikipedia.org/wiki/Mercury_(planet).')).toEqual(['https://en.wikipedia.org/wiki/Mercury_(planet)']);
    expect(ChatBrowse.addressesIn('https://example.com/a?q=(x)&b=1 and https://learn.test/string.format(v=vs.110)!')).toEqual(['https://example.com/a?q=(x)&b=1', 'https://learn.test/string.format(v=vs.110)']);
    expect(ChatBrowse.addressesIn('(see https://example.com/a)')).toEqual(['https://example.com/a']);
    expect(ChatBrowse.addressesIn('(see https://example.com/a.), then')).toEqual(['https://example.com/a']);
    expect(ChatBrowse.addressesIn('[x](https://example.com/a) [y](https://en.wikipedia.org/wiki/Mercury_(planet)).')).toEqual(['https://example.com/a', 'https://en.wikipedia.org/wiki/Mercury_(planet)']);
    expect(ChatBrowse.addressesIn('[x](https://example.com/a)and more')).toEqual(['https://example.com/a']);
    // An address that follows a bracketed one with nothing between them is found too.
    const both = ['https://a.com/1', 'https://b.com/2'];
    expect(ChatBrowse.addressesIn('Compare (https://a.com/1),(https://b.com/2)')).toEqual(both);
    expect(ChatBrowse.addressesIn('(https://a.com/1)/(https://b.com/2)')).toEqual(both);
    expect(ChatBrowse.addressesIn('Read both:(https://a.com/1);https://b.com/2')).toEqual(both);
    expect(ChatBrowse.addressesIn('https://a.com/1)|https://b.com/2')).toEqual(both);
    expect(ChatBrowse.addressesIn('[a](https://a.com/1)[b](https://b.com/2)')).toEqual(both);
    expect(ChatBrowse.addressesIn('(https://en.wikipedia.org/wiki/Mercury_(planet)),(https://b.com/2)')).toEqual(['https://en.wikipedia.org/wiki/Mercury_(planet)', 'https://b.com/2']);
    // The whole address is what the server is asked for.
    ChatBrowse.allow(ChatBrowse.addressesIn('Summarise https://en.wikipedia.org/wiki/Mercury_(planet) please'));
    await ChatBrowse.read('https://en.wikipedia.org/wiki/Mercury_(planet)');
    expect(fetchPage).toHaveBeenCalledWith('https://en.wikipedia.org/wiki/Mercury_(planet)');
  });
});

describe('ChatBrowse sessions', () => {
  beforeEach(() => {
    ChatBrowse._reset();
    globalThis.BrowserTools = { fetchPage: vi.fn(async (url) => ({ url, title: 'T', text: 'x', links: [{ title: 'no href' }] })) };
  });
  it('keeps each reply\'s addresses apart', async () => {
    const a = ChatBrowse.session(), b = ChatBrowse.session();
    a.allow(['https://a.test/x']);
    await expect(ChatBrowse.read('https://a.test/x', a)).resolves.toMatchObject({ title: 'T' });
    await expect(ChatBrowse.read('https://a.test/x', b)).rejects.toThrow('an address from the user');
    expect(b.allowed.size).toBe(0);
    expect([...a.allowed].some(h => h.endsWith('/undefined'))).toBe(false);
  });
});

describe('BrowserTools.fetchPage', () => {
  let real;
  beforeEach(() => {
    loadModule('lib/browser-tools.js');
    real = globalThis.fetch;
    globalThis.SB = { client: { supabaseUrl: 'https://x.test', auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } } };
  });
  afterEach(() => { globalThis.fetch = real; vi.useRealTimers(); });

  // The question under a linked page waited on it, and was never asked.
  it('gives up on a page that does not come', async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn((url, { signal }) => new Promise((_, fail) => { if (signal) signal.addEventListener('abort', () => fail(signal.reason)); }));
    let said = null;
    window.BrowserTools.fetchPage('https://slow.test/').catch((e) => { said = e.message; });
    await vi.advanceTimersByTimeAsync(25000);
    expect(said).toBeNull();
    await vi.advanceTimersByTimeAsync(10000);
    expect(said).toBe('The page took too long to load.');
  });

  // The panel showed the server's answer as it came: 'Browser proxy error
  // (500): {"error":"Fetch failed"}', or a page of HTML.
  it('says why a page could not be read in words, not in code', async () => {
    const said = async (status, body) => {
      globalThis.fetch = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
      return window.BrowserTools.fetchPage('https://p.test/' + Math.random()).then(() => null, (e) => e.message);
    };
    expect(await said(500, { error: 'error sending request for url (https://p.test/): client error (Connect): dns error' })).toBe('The site did not answer.');
    expect(await said(500, { error: 'The signal has been aborted' })).toBe('The page took too long to load.');
    expect(await said(502, '<html><body>502 Bad Gateway</body></html>')).toBe('The site did not answer.');
    expect(await said(401, { error: 'Unauthorized' })).toBe('Sign in again to read pages.');
    expect(await said(200, { url: 'https://p.test/a.pdf', text: '', error: 'Unsupported content-type: application/pdf; charset=binary' })).toBe('It is a file (application/pdf), not a page.');
    expect(await said(200, '<html>')).toBe('The site did not answer.');
    // What the server says for people stays as it said it.
    expect(await said(400, { error: 'Too many redirects' })).toBe('Too many redirects');
    expect(await said(403, { error: 'Enter your sign-in code to go on.' })).toBe('Enter your sign-in code to go on.');
    globalThis.fetch = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    await expect(window.BrowserTools.fetchPage('https://p.test/')).rejects.toThrow("Couldn't reach La Forge. Check your connection and try again.");
  });
});
