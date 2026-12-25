// @vitest-environment node
/**
 * Custom endpoints (llm-host.js): servers that speak OpenAI's chat API, on
 * this computer (Ollama, LM Studio, llama.cpp) or anywhere else. Checked by
 * listing their models, kept beside the keys, called with no key when they
 * need none, and never sent a key over plain http across the internet.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { createLlmHost, normalizeBase } = require('../llm-host.js');

const safe = () => ({
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (s) => Buffer.from('enc:' + Buffer.from(s).toString('hex')),
  decryptStringAsync: async (b) => ({ result: Buffer.from(b.toString().slice(4), 'hex').toString(), shouldReEncrypt: false }),
});
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
function sse(events) {
  const text = events.map(e => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join('');
  const body = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(text)); c.close(); } });
  return { ok: true, status: 200, body, text: async () => text };
}

let tmp, file, epFile;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nice-llm-ep-'));
  file = path.join(tmp, 'keys.json');
  epFile = path.join(tmp, 'endpoints.json');
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const OLLAMA_MODELS = { object: 'list', data: [{ id: 'llama3.2:latest', object: 'model' }, { id: 'qwen2.5-coder:7b', object: 'model' }] };
const reply = (text) => ({ model: 'llama3.2:latest', choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } });

function hostWith(responder) {
  const fetch = vi.fn(async (url, init) => responder(url, init));
  return { fetch, host: createLlmHost({ file, safeStorage: safe(), fetch }) };
}

describe('the address', () => {
  it('is cleaned to the base the API sits under', () => {
    expect(normalizeBase('http://localhost:11434')).toBe('http://localhost:11434/v1');
    expect(normalizeBase('localhost:1234/v1/')).toBe('http://localhost:1234/v1');
    expect(normalizeBase(' http://127.0.0.1:8080/v1/chat/completions ')).toBe('http://127.0.0.1:8080/v1');
    expect(normalizeBase('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1');
    expect(normalizeBase('https://gateway.example.com/v1/models?x=1#y')).toBe('https://gateway.example.com/v1');
  });

  it('takes plain http only on this computer and private networks', () => {
    for (const ok of ['http://192.168.1.20:11434', 'http://10.0.0.5/v1', 'http://172.20.1.1/v1', 'http://gpu-box.local:8080', 'http://[::1]:11434', 'http://100.101.2.3/v1']) {
      expect(() => normalizeBase(ok), ok).not.toThrow();
    }
    for (const bad of ['http://api.example.com/v1', 'http://8.8.8.8/v1', 'http://172.32.0.1/v1']) {
      expect(() => normalizeBase(bad), bad).toThrow(/https/);
    }
  });

  it('takes a plain machine name or a .local name over http, as on the user\'s own network', () => {
    expect(normalizeBase('http://gpu-box:11434')).toBe('http://gpu-box:11434/v1');
    expect(normalizeBase('gpu-box:11434')).toBe('http://gpu-box:11434/v1');
    expect(normalizeBase('http://NAS/v1')).toBe('http://nas/v1');
    expect(normalizeBase('http://my_server:8080/v1')).toBe('http://my_server:8080/v1');
    expect(normalizeBase('http://gpu-box.local:11434')).toBe('http://gpu-box.local:11434/v1');
    expect(normalizeBase('http://studio.home.arpa/v1')).toBe('http://studio.home.arpa/v1');
    // With a certificate, any name is fine.
    expect(normalizeBase('https://gpu-box:8443')).toBe('https://gpu-box:8443/v1');
  });

  it('refuses a public name over http, and says what does work', () => {
    for (const bad of ['http://example.com:11434', 'http://api.example.com/v1', 'http://gpu-box.example.com/v1', 'http://gpu-box./v1']) {
      let err = null;
      try { normalizeBase(bad); } catch (e) { err = e; }
      expect(err, bad).toMatchObject({ code: 'EINVAL' });
      expect(err.message, bad).toMatch(/Use https:\/\/ for a server outside this computer/);
      expect(err.message, bad).toMatch(/machine name/);
      expect(err.message, bad).toMatch(/\.local/);
    }
  });

  it('refuses what is not an address to call, and a key in the address', () => {
    expect(() => normalizeBase('')).toThrow(/address/);
    expect(() => normalizeBase('ftp://localhost/v1')).toThrow(/http/);
    expect(() => normalizeBase('https://user:secret@api.example.com/v1')).toThrow(/key field/);
  });
});

describe('a server on this computer, with no key', () => {
  it('is checked by its model list, saved, and called with no key', async () => {
    const { fetch, host } = hostWith((url) => (url.endsWith('/models') ? json(200, OLLAMA_MODELS) : json(200, reply('Hi there'))));
    const out = await host.addEndpoint({ label: 'Ollama', base: 'http://localhost:11434' });
    expect(out).toMatchObject({ label: 'Ollama', base: 'http://localhost:11434/v1' });
    expect(out.id).toMatch(/^c[a-z0-9]{8}$/);
    expect(out.models.map(m => m.id)).toEqual(['llama3.2:latest', 'qwen2.5-coder:7b']);
    expect(fetch.mock.calls[0][0]).toBe('http://localhost:11434/v1/models');
    expect(fetch.mock.calls[0][1].headers).toEqual({});

    if (process.platform !== 'win32') expect((fs.statSync(epFile).mode & 0o777).toString(8)).toBe('600'); // no Unix permission bits on Windows
    expect(fs.existsSync(file)).toBe(false);
    const listed = host.providers().find(p => p.custom);
    expect(listed).toEqual({ id: out.id, label: 'Ollama', hasKey: true, custom: true, base: 'http://localhost:11434/v1', keyed: false });
    expect((await host.models(out.id)).length).toBe(2);

    const r = await host.chat({ model: 'byo:' + out.id + ':llama3.2:latest', messages: [{ role: 'user', content: 'Hi' }], temperature: 0.3 });
    expect(r).toMatchObject({ content: [{ type: 'text', text: 'Hi there' }], stop_reason: 'end_turn', usage: { input_tokens: 5, output_tokens: 2 } });
    const [url, init] = fetch.mock.calls.at(-1);
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect(init.headers.authorization).toBeUndefined();
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ model: 'llama3.2:latest', temperature: 0.3 });
    expect(sent.max_tokens).toBeUndefined();
    expect(sent.reasoning_effort).toBeUndefined();
  });

  it('streams its replies', async () => {
    const { fetch, host } = hostWith((url, init) => {
      if (url.endsWith('/models')) return json(200, OLLAMA_MODELS);
      expect(JSON.parse(init.body)).toMatchObject({ stream: true, stream_options: { include_usage: true } });
      return sse([
        { model: 'llama3.2:latest', choices: [{ delta: { content: 'Hel' } }] },
        { model: 'llama3.2:latest', choices: [{ delta: { content: 'lo' }, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 4, completion_tokens: 2 } },
        '[DONE]',
      ]);
    });
    const { id } = await host.addEndpoint({ label: 'Ollama', base: 'http://localhost:11434/v1' });
    const pieces = [];
    const r = await host.chatStream({ model: 'byo:' + id + ':llama3.2:latest', messages: [{ role: 'user', content: 'Hi' }] }, { onText: (t) => pieces.push(t) });
    expect(pieces).toEqual(['Hel', 'lo']);
    expect(r).toMatchObject({ content: [{ type: 'text', text: 'Hello' }], stop_reason: 'end_turn', usage: { input_tokens: 4, output_tokens: 2 } });
    expect(fetch.mock.calls.at(-1)[1].headers.authorization).toBeUndefined();
  });

  it('runs tool calls, as Code needs', async () => {
    const { fetch, host } = hostWith((url) => (url.endsWith('/models') ? json(200, OLLAMA_MODELS) : json(200, {
      choices: [{ message: { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.js"}' } }] }, finish_reason: 'tool_calls' }],
    })));
    const { id } = await host.addEndpoint({ base: 'http://localhost:11434/v1' });
    const r = await host.chatStream({
      model: 'byo:' + id + ':qwen2.5-coder:7b', messages: [{ role: 'user', content: 'read a.js' }],
      tools: [{ name: 'read_file', description: 'Read', parameters: { type: 'object', properties: { path: { type: 'string' } } } }],
    });
    expect(r.stop_reason).toBe('tool_use');
    expect(r.content).toEqual([{ type: 'tool_use', id: 'c1', name: 'read_file', input: { path: 'a.js' } }]);
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body).tools[0].function.name).toBe('read_file');
  });

  it('names itself by its address when it has no name, and says so when it is not running', async () => {
    const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    const { host } = hostWith(() => { throw refused; });
    await expect(host.addEndpoint({ base: 'http://localhost:1234/v1' })).rejects.toMatchObject({ code: 'ENETWORK', message: 'Could not reach localhost:1234: ECONNREFUSED. Is it running?' });
    expect(fs.existsSync(epFile)).toBe(false);
  });
});

// Some models write their thinking into the reply, as <think>…</think>
// before the answer, and a server passes it on when it has no parser on.
describe('a model that thinks out loud', () => {
  let port = 11434;
  const said = async (pieces, { tools } = {}) => {
    const { host } = hostWith((url, init) => {
      if (url.endsWith('/models')) return json(200, OLLAMA_MODELS);
      if (!JSON.parse(init.body).stream) return json(200, reply(pieces.join('')));
      return sse([...pieces.map(content => ({ choices: [{ delta: { content } }] })), { choices: [{ delta: {}, finish_reason: 'stop' }] }, '[DONE]']);
    });
    const { id } = await host.addEndpoint({ label: 'Ollama', base: `http://localhost:${port++}/v1` });
    const shown = [];
    const r = await host.chatStream({ model: 'byo:' + id + ':qwen3:8b', messages: [{ role: 'user', content: 'Capital of France?' }], ...(tools ? { tools } : {}) }, { onText: (t) => shown.push(t) });
    return { shown, text: r.content.map(c => c.text).join('') };
  };

  it('gives its answer without the thinking, streamed and whole', async () => {
    const pieces = ['<thi', 'nk>\nThe user wants ', 'a capital.\n</thi', 'nk>', '\n\n', 'Par', 'is.'];
    expect(await said(pieces)).toEqual({ shown: ['Par', 'is.'], text: 'Paris.' });
    expect((await said(pieces, { tools: [{ name: 'read_file', description: 'Read', parameters: {} }] })).text).toBe('Paris.');
  });

  // vLLM without its parser on: the first tag is in what the model was asked.
  it('leaves it out of the finished answer when only the closing tag comes', async () => {
    const pieces = ['The user wants ', 'a capital.\n</thi', 'nk>\n', '\nParis.'];
    expect((await said(pieces)).text).toBe('Paris.');
    expect((await said(pieces, { tools: [{ name: 'read_file', description: 'Read', parameters: {} }] })).text).toBe('Paris.');
    const about = 'End it with `</think>`, like this:\n\n```\n<think>\nHm.\n</think>\nHi\n```';
    expect((await said([about])).text).toBe(about);
  });

  it('leaves an answer as it is: one that speaks of the tag, and one with nothing after it', async () => {
    expect(await said(['Use ', '<think>a</think>', ' for that.'])).toEqual({ shown: ['Use ', '<think>a</think>', ' for that.'], text: 'Use <think>a</think> for that.' });
    // The answer may be in there, and an empty reply would tell nobody anything.
    expect(await said(['<', 'think> is a tag', ' models use.'])).toEqual({ shown: ['<think> is a tag models use.'], text: '<think> is a tag models use.' });
    expect(await said(['<b>Hi</b>'])).toEqual({ shown: ['<b>Hi</b>'], text: '<b>Hi</b>' });
  });
});

describe('a server with a key', () => {
  const KEY = 'sk-or-v1-abcdef1234567890';
  it('keeps the key in the key store, not beside the address, and sends it', async () => {
    const { fetch, host } = hostWith((url) => (url.endsWith('/models') ? json(200, { data: [{ id: 'meta-llama/llama-4-scout' }] }) : json(200, reply('ok'))));
    const { id } = await host.addEndpoint({ label: 'OpenRouter', base: 'https://openrouter.ai/api/v1', key: ' ' + KEY + ' ' });
    expect(fetch.mock.calls[0][1].headers.authorization).toBe('Bearer ' + KEY);
    expect(fs.readFileSync(epFile, 'utf8')).not.toContain(KEY);
    expect(fs.readFileSync(file, 'utf8')).not.toContain(KEY);
    expect(JSON.stringify(host.providers())).not.toContain(KEY);
    expect(host.providers().find(p => p.id === id).keyed).toBe(true);
    await host.chat({ model: 'byo:' + id + ':meta-llama/llama-4-scout', messages: [{ role: 'user', content: 'Hi' }] });
    expect(fetch.mock.calls.at(-1)[1].headers.authorization).toBe('Bearer ' + KEY);
  });

  it('keeps nothing when the server refuses the key', async () => {
    const { host } = hostWith(() => json(401, { error: { message: 'Invalid key ' + KEY } }));
    const err = await host.addEndpoint({ label: 'Gateway', base: 'https://gw.example.com/v1', key: KEY }).catch(e => e);
    expect(err.code).toBe('EKEY');
    expect(err.message).not.toContain(KEY);
    expect(fs.existsSync(epFile)).toBe(false);
    expect(fs.existsSync(file)).toBe(false);
  });
});

describe('the list of servers', () => {
  it('refuses a server with no models, and the same server twice', async () => {
    let models = { data: [] };
    const { host } = hostWith(() => json(200, models));
    await expect(host.addEndpoint({ label: 'LM Studio', base: 'http://localhost:1234/v1' })).rejects.toThrow(/lists no models/);
    models = null;
    await expect(host.addEndpoint({ label: 'LM Studio', base: 'http://localhost:1234/v1' })).rejects.toThrow('LM Studio sent an empty reply.');
    models = OLLAMA_MODELS;
    await host.addEndpoint({ label: 'LM Studio', base: 'http://localhost:1234/v1' });
    await expect(host.addEndpoint({ label: 'Again', base: 'http://localhost:1234/v1/' })).rejects.toThrow(/already added/);
    expect(host.providers().filter(p => p.custom)).toHaveLength(1);
  });

  it('says the address is wrong, not a model, where there is no list', async () => {
    const { host } = hostWith(() => ({ ok: false, status: 404, text: async () => '<html><body>Not found</body></html>' }));
    await expect(host.addEndpoint({ label: 'Web', base: 'http://localhost:3000' })).rejects.toThrow('Web has no list of models at this address. Check the address: it usually ends in /v1.');
  });

  it('lists every model of a router with several hundred, not only the first 300 by name', async () => {
    const makers = ['anthropic', 'google', 'meta-llama', 'mistralai', 'openai', 'perplexity', 'qwen', 'x-ai', 'z-ai'];
    const data = makers.flatMap(m => Array.from({ length: 50 }, (_, i) => ({ id: m + '/model-' + String(i).padStart(2, '0') })));
    const { host } = hostWith((url) => (url.endsWith('/models') ? json(200, { data }) : json(200, reply('ok'))));
    const out = await host.addEndpoint({ label: 'Router', base: 'https://router.example.com/api/v1', key: 'sk-or-abcdefgh12345' });
    expect(out.models).toHaveLength(450);
    expect(out.models.at(-1).id).toBe('z-ai/model-49');
    const listed = await host.models(out.id);
    expect(listed.map(m => m.id)).toContain('qwen/model-00');
    expect(listed.map(m => m.id)).toContain('x-ai/model-49');
  });

  it('still stops at a number of models, so an endless list cannot fill the menus', async () => {
    const data = Array.from({ length: 1500 }, (_, i) => ({ id: 'm-' + String(i).padStart(4, '0') }));
    const { host } = hostWith((url) => (url.endsWith('/models') ? json(200, { data }) : json(200, reply('ok'))));
    const out = await host.addEndpoint({ label: 'Big', base: 'http://localhost:9000/v1' });
    expect(out.models).toHaveLength(1000);
  });

  it('removes a server and its key, after which its models are refused', async () => {
    const { host } = hostWith((url) => (url.endsWith('/models') ? json(200, OLLAMA_MODELS) : json(200, reply('x'))));
    const { id } = await host.addEndpoint({ label: 'Box', base: 'https://box.example.com/v1', key: 'sk-box-12345678' });
    expect(host.clearKey(id)).toBe(true);
    expect(host.providers().some(p => p.custom)).toBe(false);
    expect(fs.readFileSync(file, 'utf8')).not.toContain(id);
    await expect(host.chat({ model: 'byo:' + id + ':llama3.2:latest', messages: [] })).rejects.toMatchObject({ code: 'EINVAL' });
    expect(() => host.clearKey('cnotthere1')).toThrow(/Unknown provider/);
  });

  it('gives a built-in provider\'s key only to that provider', async () => {
    const { host } = hostWith(() => json(200, OLLAMA_MODELS));
    const { id } = await host.addEndpoint({ base: 'http://localhost:11434/v1' });
    await expect(host.setKey(id, 'sk-abcdefgh12345')).rejects.toMatchObject({ code: 'EINVAL' });
  });
});
