// @vitest-environment node
/**
 * Model lists and the servers they come from (llm-host.js): how long a
 * list is waited for, the id a server is kept under, and what a request
 * says when its server is gone or not running.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { createLlmHost } = require('../llm-host.js');

const safe = () => ({
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (s) => Buffer.from('enc:' + Buffer.from(s).toString('hex')),
  decryptStringAsync: async (b) => ({ result: Buffer.from(b.toString().slice(4), 'hex').toString(), shouldReEncrypt: false }),
});
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const MODELS = { object: 'list', data: [{ id: 'llama3.2:latest', object: 'model' }] };

let tmp, file, epFile;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nice-llm-lists-'));
  file = path.join(tmp, 'keys.json');
  epFile = path.join(tmp, 'endpoints.json');
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(tmp, { recursive: true, force: true }); });

function hostWith(responder) {
  const fetch = vi.fn(async (url, init) => responder(url, init));
  return { fetch, host: createLlmHost({ file, safeStorage: safe(), fetch }) };
}

describe('how long a model list is waited for', () => {
  // The time limits each request was given, in the order they were made.
  const limits = () => vi.spyOn(AbortSignal, 'timeout');

  it('is half a minute when a key is first checked, for a maker as for a server', async () => {
    const { host } = hostWith(() => json(200, { data: [{ id: 'gpt-x' }] }));
    const asked = limits();
    await host.setKey('openai', 'sk-abcdefgh12345');
    expect(asked.mock.calls).toEqual([[30000]]);
    asked.mockClear();
    await host.addEndpoint({ label: 'Ollama', base: 'http://localhost:11434/v1' });
    expect(asked.mock.calls).toEqual([[30000]]);
  });

  it('is shorter when a saved list is read again, so a server that is away is given up on sooner', async () => {
    const { host } = hostWith(() => json(200, { data: [{ id: 'gpt-x' }] }));
    await host.setKey('openai', 'sk-abcdefgh12345');
    const { id } = await host.addEndpoint({ label: 'Home box', base: 'http://192.168.1.50:8000/v1' });
    const asked = limits();
    await host.models('openai');
    await host.models(id);
    expect(asked.mock.calls).toEqual([[15000], [15000]]);
  });

  it('says the server did not answer in time', async () => {
    const { fetch, host } = hostWith(() => json(200, MODELS));
    const { id } = await host.addEndpoint({ label: 'Home box', base: 'http://192.168.1.50:8000/v1' });
    fetch.mockImplementationOnce(async () => { throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }); });
    await expect(host.models(id)).rejects.toMatchObject({ code: 'ETIMEDOUT', message: 'Home box did not answer in time.' });
  });

  it('leaves a reply its own, longer limit', async () => {
    const { host } = hostWith((url) => (url.endsWith('/models') ? json(200, MODELS) : json(200, { choices: [{ message: { content: 'Hi' }, finish_reason: 'stop' }] })));
    const { id } = await host.addEndpoint({ label: 'Ollama', base: 'http://localhost:11434/v1' });
    const asked = limits();
    await host.chat({ model: 'byo:' + id + ':llama3.2:latest', messages: [{ role: 'user', content: 'Hi' }] });
    expect(asked.mock.calls).toEqual([[5 * 60 * 1000]]);
  });
});

describe('the id a server is kept under', () => {
  it('is the same when the same address is added again, so its chats and switches find it', async () => {
    const { host } = hostWith(() => json(200, MODELS));
    const first = await host.addEndpoint({ label: 'Ollama', base: 'http://localhost:11434' });
    expect(first.id).toMatch(/^c[0-9a-f]{8}$/);
    expect(host.clearKey(first.id)).toBe(true);
    expect(host.providers().some(p => p.custom)).toBe(false);
    // However the address is typed, and whatever it is named this time.
    const second = await host.addEndpoint({ label: 'My Ollama', base: ' http://localhost:11434/v1/ ' });
    expect(second.id).toBe(first.id);
    const r = await host.models(first.id);
    expect(r.map(m => m.id)).toEqual(['llama3.2:latest']);
  });

  it('differs for another address', async () => {
    const { host } = hostWith(() => json(200, MODELS));
    const a = await host.addEndpoint({ base: 'http://localhost:11434/v1' });
    const b = await host.addEndpoint({ base: 'http://localhost:1234/v1' });
    expect(b.id).not.toBe(a.id);
    expect(b.id).toMatch(/^c[0-9a-f]{8}$/);
  });

  it('is a fresh one when another server already holds it', async () => {
    const base = 'http://localhost:11434/v1';
    const taken = 'c' + crypto.createHash('sha256').update(base).digest('hex').slice(0, 8);
    fs.writeFileSync(epFile, JSON.stringify([{ id: taken, label: 'Older', base: 'http://localhost:9999/v1' }]));
    const { host } = hostWith(() => json(200, MODELS));
    const out = await host.addEndpoint({ label: 'Ollama', base });
    expect(out.id).not.toBe(taken);
    expect(out.id).toMatch(/^c[0-9a-f]{8}$/);
    expect(host.providers().filter(p => p.custom).map(p => p.id)).toEqual([taken, out.id]);
  });

  it('does not pick up a key left under it when the server is added again with none', async () => {
    const base = 'https://box.example.com/v1';
    const { fetch, host } = hostWith((url) => (url.endsWith('/models') ? json(200, MODELS) : json(200, { choices: [{ message: { content: 'Hi' }, finish_reason: 'stop' }] })));
    const first = await host.addEndpoint({ label: 'Box', base, key: 'sk-box-12345678' });
    expect(host.providers().find(p => p.custom).keyed).toBe(true);
    // The list of servers is lost; its key is still in the key store.
    fs.rmSync(epFile);
    expect(host.providers().some(p => p.custom)).toBe(false);
    const again = await host.addEndpoint({ label: 'Box', base });
    expect(again.id).toBe(first.id);
    expect(host.providers().find(p => p.custom).keyed).toBe(false);
    await host.chat({ model: 'byo:' + again.id + ':llama3.2:latest', messages: [{ role: 'user', content: 'Hi' }] });
    expect(fetch.mock.calls.at(-1)[1].headers.authorization).toBeUndefined();
  });
});

describe('a request on a model whose server is gone or not running', () => {
  it('says the server or key is not saved here, without the internal id', async () => {
    const { host } = hostWith(() => json(200, MODELS));
    const { id } = await host.addEndpoint({ label: 'Mock', base: 'http://localhost:11434/v1' });
    host.clearKey(id);
    for (const ask of [(b) => host.chat(b), (b) => host.chatStream(b, {})]) {
      let err = null;
      try { await ask({ model: 'byo:' + id + ':mock-1', messages: [{ role: 'user', content: 'Hi' }] }); } catch (e) { err = e; }
      expect(err).toMatchObject({ code: 'EINVAL' });
      expect(err.message).toBe('The server or key this model runs on is not saved on this computer. Pick another model, or add it on the Models page, under Keys.');
      expect(err.message).not.toContain('byo:');
    }
  });

  it('still calls an id of the wrong shape what it is', async () => {
    const { host } = hostWith(() => json(200, MODELS));
    await expect(host.chat({ model: 'gpt-5-mini', messages: [] })).rejects.toMatchObject({ code: 'EINVAL', message: 'Not a model on your own key: gpt-5-mini' });
    await expect(host.chat({ model: 'byo:openai', messages: [] })).rejects.toMatchObject({ code: 'EINVAL' });
  });

  it('asks whether the server is running when a streamed reply is refused a connection, as the model list does', async () => {
    const { fetch, host } = hostWith(() => json(200, MODELS));
    const { id } = await host.addEndpoint({ label: 'Mock', base: 'http://localhost:11434/v1' });
    const down = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), { code: 'ECONNREFUSED' }) }); };
    fetch.mockImplementation(down);
    const body = { model: 'byo:' + id + ':llama3.2:latest', messages: [{ role: 'user', content: 'Hi' }] };
    await expect(host.chatStream(body, {})).rejects.toMatchObject({ code: 'ENETWORK', message: 'Could not reach Mock: ECONNREFUSED. Is it running?' });
    await expect(host.models(id)).rejects.toMatchObject({ code: 'ENETWORK', message: 'Could not reach Mock: ECONNREFUSED. Is it running?' });
    // Another failure keeps its own reason.
    fetch.mockImplementation(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
    await expect(host.chatStream(body, {})).rejects.toMatchObject({ code: 'ENETWORK', message: 'Could not reach Mock: ENOTFOUND' });
  });

  it('keeps a key out of the reason a streamed reply could not start', async () => {
    const { fetch, host } = hostWith(() => json(200, MODELS));
    const { id } = await host.addEndpoint({ label: 'Gateway', base: 'https://gateway.example.com/v1', key: 'sk-gateway-secret-123' });
    fetch.mockImplementation(async () => { throw new Error('bad header sk-gateway-secret-123'); });
    let err = null;
    try { await host.chatStream({ model: 'byo:' + id + ':llama3.2:latest', messages: [{ role: 'user', content: 'Hi' }] }, {}); } catch (e) { err = e; }
    expect(err).toMatchObject({ code: 'ENETWORK' });
    expect(err.message).not.toContain('sk-gateway-secret-123');
  });
});

// A server may list more models than are kept (1,000): asked for it, the
// list says how many there were, so Models can say the rest are left out.
describe('a list longer than is kept', () => {
  it('says how many the server listed, when asked', async () => {
    const many = { data: Array.from({ length: 1234 }, (_, i) => ({ id: 'm' + String(i).padStart(4, '0') })) };
    const { host } = hostWith(() => json(200, many));
    const ep = await host.addEndpoint({ base: 'http://localhost:11434/v1' });
    expect(ep.models).toHaveLength(1000);
    expect(ep.total).toBe(1234);
    const plain = await host.models(ep.id);
    expect(Array.isArray(plain)).toBe(true);
    expect(plain).toHaveLength(1000);
    const r = await host.models(ep.id, { withTotal: true });
    expect(r.models).toHaveLength(1000);
    expect(r.total).toBe(1234);
  });

  it('gives the same count as the list when nothing was left out', async () => {
    const { host } = hostWith(() => json(200, MODELS));
    const ep = await host.addEndpoint({ base: 'http://localhost:11434/v1' });
    expect(ep.total).toBe(1);
    expect(await host.models(ep.id, { withTotal: true })).toEqual({ models: [{ id: 'llama3.2:latest', label: 'llama3.2:latest' }], total: 1 });
  });
});
