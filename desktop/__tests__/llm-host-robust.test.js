// @vitest-environment node
/**
 * What the desktop test round found in llm-host.js: a stop that didn't
 * reach a request with tools, a failed read that could lose every saved
 * key, a stream event with no end, and a server added one too many.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { createLlmHost, KeyStore } = require('../llm-host.js');

const safe = () => ({
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (s) => Buffer.from('enc:' + Buffer.from(s).toString('hex')),
  decryptStringAsync: async (b) => ({ result: Buffer.from(b.toString().slice(4), 'hex').toString(), shouldReEncrypt: false }),
});
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const models = { data: [{ id: 'gpt-6-luna' }] };

let tmp, file, epFile;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nice-llm-r-'));
  file = path.join(tmp, 'keys.json');
  epFile = path.join(tmp, 'endpoints.json');
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(tmp, { recursive: true, force: true }); });

// A provider that takes the request and never answers, until it is aborted.
function hangingFetch() {
  const seen = [];
  const fetch = vi.fn((url, init = {}) => {
    if (String(url).includes('/models')) return Promise.resolve(json(200, models));
    return new Promise((resolve, reject) => {
      seen.push(init.signal);
      init.signal.addEventListener('abort', () => reject(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })), { once: true });
    });
  });
  return { fetch, seen };
}

describe('stopping a reply', () => {
  const tools = [{ name: 'read_file', description: 'Reads a file', input_schema: { type: 'object', properties: {} } }];
  const body = (extra) => ({ model: 'byo:openai:gpt-6-luna', messages: [{ role: 'user', content: 'Hi' }], ...extra });

  it('stops a request that carries tools, in the provider request itself', async () => {
    const { fetch, seen } = hangingFetch();
    const host = createLlmHost({ file, endpointsFile: epFile, safeStorage: safe(), fetch });
    await host.setKey('openai', 'sk-abcdefgh12345');
    const ctl = new AbortController();
    const reply = host.chatStream(body({ tools }), { signal: ctl.signal, onText: () => {} });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    ctl.abort();
    await expect(reply).rejects.toMatchObject({ code: 'ESTOPPED' });
    expect(seen[0].aborted).toBe(true);
  });

  it('stops a web search the same way', async () => {
    const { fetch, seen } = hangingFetch();
    const host = createLlmHost({ file, endpointsFile: epFile, safeStorage: safe(), fetch });
    await host.setKey('openai', 'sk-abcdefgh12345');
    const ctl = new AbortController();
    const reply = host.chatStream(body({ web_search: true }), { signal: ctl.signal, onText: () => {} });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    ctl.abort();
    await expect(reply).rejects.toMatchObject({ code: 'ESTOPPED' });
  });

  it('sends nothing when it was stopped before it began', async () => {
    const { fetch, seen } = hangingFetch();
    const host = createLlmHost({ file, endpointsFile: epFile, safeStorage: safe(), fetch });
    await host.setKey('openai', 'sk-abcdefgh12345');
    const ctl = new AbortController();
    ctl.abort();
    await expect(host.chatStream(body({ tools }), { signal: ctl.signal })).rejects.toMatchObject({ code: 'ESTOPPED' });
    expect(seen).toHaveLength(0);
  });

  it('says a reply that breaks while it is being read could not be reached, with a code', async () => {
    const fetch = vi.fn(async (url) => (String(url).includes('/models') ? json(200, models)
      : { ok: true, status: 200, text: async () => { throw Object.assign(new TypeError('terminated'), { cause: { code: 'ECONNRESET' } }); } }));
    const host = createLlmHost({ file, endpointsFile: epFile, safeStorage: safe(), fetch });
    await host.setKey('openai', 'sk-abcdefgh12345');
    await expect(host.chat(body({ tools }))).rejects.toMatchObject({ code: 'ENETWORK' });
  });
});

describe('saved keys, when their file can\'t be read', () => {
  // The file is there, but this read of it fails (too many open files, a disk error).
  function failReads(target) {
    const real = fs.readFileSync;
    return vi.spyOn(fs, 'readFileSync').mockImplementation((f, ...rest) => {
      if (f === target) throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
      return real.call(fs, f, ...rest);
    });
  }

  it('does not write a new key over the others', async () => {
    const store = new KeyStore(file, safe());
    await store.set('openai', 'sk-one-abcdefgh');
    await store.set('anthropic', 'sk-two-abcdefgh');
    const spy = failReads(file);
    await expect(store.set('xai', 'xai-three-abcdefgh')).rejects.toMatchObject({ code: 'ENOSTORE' });
    spy.mockRestore();
    expect(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))).sort()).toEqual(['anthropic', 'openai']);
    expect(await store.get('openai')).toBe('sk-one-abcdefgh');
  });

  it('says so when a key can\'t be removed, rather than "there was none"', async () => {
    const store = new KeyStore(file, safe());
    await store.set('openai', 'sk-one-abcdefgh');
    const spy = failReads(file);
    expect(() => store.clear('openai')).toThrow(/could not be read/);
    spy.mockRestore();
    expect(store.has('openai')).toBe(true);
  });

  it('still starts empty when there is no file yet', async () => {
    const store = new KeyStore(file, safe());
    expect(store.has('openai')).toBe(false);
    await store.set('openai', 'sk-one-abcdefgh');
    expect(await store.get('openai')).toBe('sk-one-abcdefgh');
  });

  it('does not write a new server over the others either', async () => {
    const fetch = vi.fn(async () => json(200, models));
    const host = createLlmHost({ file, endpointsFile: epFile, safeStorage: safe(), fetch });
    await host.addEndpoint({ label: 'One', base: 'http://localhost:1111/v1' });
    const spy = failReads(epFile);
    await expect(host.addEndpoint({ label: 'Two', base: 'http://localhost:2222/v1' })).rejects.toMatchObject({ code: 'ENOSTORE' });
    spy.mockRestore();
    expect(JSON.parse(fs.readFileSync(epFile, 'utf8')).map(e => e.label)).toEqual(['One']);
  });
});

describe('adding a server', () => {
  it('leaves no key behind when the server is one too many', async () => {
    const fetch = vi.fn(async () => json(200, models));
    const host = createLlmHost({ file, endpointsFile: epFile, safeStorage: safe(), fetch });
    for (let i = 0; i < 20; i++) await host.addEndpoint({ label: 'S' + i, base: 'http://localhost:' + (3000 + i) + '/v1' });
    await expect(host.addEndpoint({ label: 'Extra', base: 'http://localhost:9999/v1', key: 'sk-extra-abcdefgh' })).rejects.toMatchObject({ code: 'EINVAL' });
    expect(fs.existsSync(file) ? Object.keys(JSON.parse(fs.readFileSync(file, 'utf8'))) : []).toEqual([]);
    expect(host.providers().filter(p => p.custom)).toHaveLength(20);
  });

  it('leaves no server behind when its key can\'t be saved', async () => {
    const fetch = vi.fn(async () => json(200, models));
    const s = safe();
    const host = createLlmHost({ file, endpointsFile: epFile, safeStorage: s, fetch });
    s.encryptStringAsync = async () => { throw new Error('keychain locked'); };
    await expect(host.addEndpoint({ label: 'Keyed', base: 'http://localhost:4444/v1', key: 'sk-keyed-abcdefgh' })).rejects.toThrow();
    expect(host.providers().filter(p => p.custom)).toEqual([]);
  });
});

describe('a streamed reply', () => {
  it('gives up on an event that never ends, instead of filling memory', async () => {
    const enc = new TextEncoder();
    const chunk = enc.encode('data: {"choices":[{"delta":{"content":"' + 'x'.repeat(1024 * 1024));
    let sent = 0;
    const stream = new ReadableStream({ pull(c) { sent++; c.enqueue(chunk); } });
    const fetch = vi.fn(async (url) => (String(url).includes('/models') ? json(200, models) : { ok: true, status: 200, body: stream, text: async () => '' }));
    const host = createLlmHost({ file, endpointsFile: epFile, safeStorage: safe(), fetch });
    await host.setKey('openai', 'sk-abcdefgh12345');
    await expect(host.chatStream({ model: 'byo:openai:gpt-6-luna', messages: [{ role: 'user', content: 'Hi' }] }, { onText: () => {} })).rejects.toMatchObject({ code: 'ECUTOFF' });
    // It stopped reading soon after the limit, not after the whole flood.
    expect(sent).toBeLessThan(20);
  });
});
