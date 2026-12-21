// @vitest-environment node
/**
 * Effort levels and streamed replies on the user's own key (llm-host.js):
 * each provider's own control for a level, and its Server-Sent Events read
 * into a reply, with a stream that breaks or is stopped never passing for
 * a finished one.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';

const require = createRequire(import.meta.url);
const { createLlmHost, _anthropicBody, _openaiBody, _geminiBody, PROVIDERS } = require('../llm-host.js');

const safe = () => ({
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (s) => Buffer.from('enc:' + Buffer.from(s).toString('hex')),
  decryptStringAsync: async (b) => ({ result: Buffer.from(b.toString().slice(4), 'hex').toString(), shouldReEncrypt: false }),
});
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });

// A streamed response from events, split mid-event so the reader must join chunks.
function sse(events, { status = 200, crlf = false, hang = false } = {}) {
  const enc = new TextEncoder();
  let text = events.map(e => (e.event ? `event: ${e.event}\n` : '') + `data: ${typeof e.data === 'string' ? e.data : JSON.stringify(e.data)}\n\n`).join('');
  if (crlf) text = text.replace(/\n/g, '\r\n');
  const mid = Math.floor(text.length / 2);
  const body = new ReadableStream({
    start(c) { c.enqueue(enc.encode(text.slice(0, mid))); c.enqueue(enc.encode(text.slice(mid))); if (!hang) c.close(); },
  });
  return { ok: status === 200, status, body, text: async () => text };
}

let tmp, file;
beforeEach(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nice-llm-s-')); file = path.join(tmp, 'keys.json'); });
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

async function hostFor(provider) {
  const fetch = vi.fn(async (url) => json(200, url.includes('/models') ? { data: [{ id: 'gpt-6-luna' }], models: [{ name: 'models/gemini-4-carbon' }] } : {}));
  const host = createLlmHost({ file, safeStorage: safe(), fetch });
  await host.setKey(provider, provider === 'google' ? 'AIzaabcdefgh12345' : 'sk-abcdefgh12345');
  return { fetch, host };
}
const msgs = [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Hi' }];

describe('effort, as each provider takes it', () => {
  it('sends Anthropic its own names, with room to think', () => {
    expect(_anthropicBody('claude-opus-5-5', { messages: msgs, effort: 'medium' }).output_config).toEqual({ effort: 'medium' });
    const max = _anthropicBody('claude-opus-5-5', { messages: msgs, effort: 'max' }, { streamed: true });
    expect(max.output_config).toEqual({ effort: 'max' });
    expect(max.max_tokens).toBe(64000);
    expect(max.stream).toBe(true);
  });

  it('runs Max as High on a reply that is not streamed, as nice-ai does', () => {
    expect(_anthropicBody('claude-opus-5-5', { messages: msgs, effort: 'max' }).output_config).toEqual({ effort: 'high' });
    expect(_openaiBody(PROVIDERS.openai, 'gpt-6-luna', { messages: msgs, effort: 'max' }).reasoning_effort).toBe('high');
  });

  it('calls Max xhigh for OpenAI, and turns reasoning off for Luna and Terra tool calls', () => {
    expect(_openaiBody(PROVIDERS.openai, 'gpt-6.2-sol', { messages: msgs, effort: 'max' }, { streamed: true }).reasoning_effort).toBe('xhigh');
    const tools = [{ name: 't', parameters: { type: 'object', properties: {} } }];
    expect(_openaiBody(PROVIDERS.openai, 'gpt-6-luna', { messages: msgs, tools, effort: 'high' }).reasoning_effort).toBe('none');
    expect(_openaiBody(PROVIDERS.openai, 'gpt-6.1-terra', { messages: msgs, tools }).reasoning_effort).toBe('none');
    expect(_openaiBody(PROVIDERS.openai, 'gpt-6.2-sol', { messages: msgs, tools, effort: 'high' }).reasoning_effort).toBe('high');
  });

  it("gives Gemini its capitals and no level above High", () => {
    expect(_geminiBody({ messages: msgs, effort: 'low' }, 'gemini-4-carbon').generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(_geminiBody({ messages: msgs, effort: 'max' }, 'gemini-4-carbon', { streamed: true }).generationConfig.thinkingConfig).toBeUndefined();
  });

  it('sends nothing for no level, a level it doesn\'t know, or another provider', () => {
    expect(_anthropicBody('claude-opus-5-5', { messages: msgs }).output_config).toBeUndefined();
    expect(_anthropicBody('claude-opus-5-5', { messages: msgs, effort: 'huge' }).output_config).toBeUndefined();
    expect(_openaiBody(PROVIDERS.xai, 'grok-4', { messages: msgs, effort: 'high' }).reasoning_effort).toBeUndefined();
  });
});

// The same events as raw text, cut into two chunks at `at`.
function splitAt(text, at) {
  const enc = new TextEncoder();
  const body = new ReadableStream({ start(c) { c.enqueue(enc.encode(text.slice(0, at))); c.enqueue(enc.encode(text.slice(at))); c.close(); } });
  return { ok: true, status: 200, body, text: async () => text };
}

describe('reading a stream, wherever its chunks break', () => {
  const gemini = [
    { candidates: [{ content: { parts: [{ text: 'Hi ' }] } }] },
    { candidates: [{ content: { parts: [{ text: 'there' }] } }] },
    { candidates: [{ content: { parts: [{ text: '!' }] }, finishReason: 'STOP' }] },
  ].map(d => 'data: ' + JSON.stringify(d) + '\r\n\r\n').join('');

  it('reads every event of a CRLF stream split at any offset', async () => {
    const { fetch, host } = await hostFor('google');
    for (let at = 1; at < gemini.length; at++) {
      fetch.mockImplementation(async () => splitAt(gemini, at));
      const out = await host.chatStream({ model: 'byo:google:gemini-4-carbon', messages: msgs }, {});
      expect(out.content[0].text, 'split at ' + at).toBe('Hi there!');
    }
  });

  it('keeps a character whose bytes are split across chunks', async () => {
    const { fetch, host } = await hostFor('openai');
    const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"café 🚀"},"finish_reason":"stop"}]}\n\n');
    for (let at = 1; at < bytes.length; at++) {
      fetch.mockImplementation(async () => ({ ok: true, status: 200, body: new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, at)); c.enqueue(bytes.slice(at)); c.close(); } }) }));
      const out = await host.chatStream({ model: 'byo:openai:gpt-6.2-sol', messages: msgs }, {});
      expect(out.content[0].text, 'split at byte ' + at).toBe('café 🚀');
    }
  });

  it('calls an event it cannot read a cut-off reply, not a shorter one', async () => {
    const { fetch, host } = await hostFor('google');
    fetch.mockImplementation(async () => splitAt('data: {"candidates":[{"content":{"parts":[{"text":"Hi"}]}}]}\n\ndata: {not json\n\ndata: {"candidates":[{"finishReason":"STOP"}]}\n\n', 10));
    await expect(host.chatStream({ model: 'byo:google:gemini-4-carbon', messages: msgs }, {})).rejects.toMatchObject({ code: 'ECUTOFF' });
  });

  it('takes a last event with no blank line after it', async () => {
    const { fetch, host } = await hostFor('openai');
    fetch.mockImplementation(async () => splitAt('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n', 5));
    const out = await host.chatStream({ model: 'byo:openai:gpt-6.2-sol', messages: msgs }, {});
    expect(out.content[0].text).toBe('ok');
  });
});

describe('a reply the provider stops part way', () => {
  it("counts OpenAI's content filter as a refusal, not a finished reply", async () => {
    const { fetch, host } = await hostFor('openai');
    fetch.mockImplementation(async () => sse([
      { data: { choices: [{ delta: { content: 'Part' } }] } },
      { data: { choices: [{ delta: {}, finish_reason: 'content_filter' }] } },
    ]));
    await expect(host.chatStream({ model: 'byo:openai:gpt-6.2-sol', messages: msgs }, {})).rejects.toMatchObject({ code: 'EPROVIDER', message: expect.stringMatching(/content filter/) });
  });

  it("counts Gemini's safety stop and a blocked prompt as refusals", async () => {
    const { fetch, host } = await hostFor('google');
    fetch.mockImplementation(async () => sse([
      { data: { candidates: [{ content: { parts: [{ text: 'Part' }] } }] } },
      { data: { candidates: [{ finishReason: 'SAFETY' }] } },
    ]));
    await expect(host.chatStream({ model: 'byo:google:gemini-4-carbon', messages: msgs }, {})).rejects.toMatchObject({ code: 'EPROVIDER', message: expect.stringMatching(/SAFETY/) });
    fetch.mockImplementation(async () => sse([{ data: { promptFeedback: { blockReason: 'OTHER' } } }]));
    await expect(host.chatStream({ model: 'byo:google:gemini-4-carbon', messages: msgs }, {})).rejects.toMatchObject({ code: 'EPROVIDER', message: expect.stringMatching(/declined/) });
  });
});

describe('a reply that ran into its length limit', () => {
  // The page says "this reply stops part-way" from stop_reason: it must not
  // come back as a finished one, streamed or whole.
  it('says so for Claude, streamed and whole', async () => {
    const { fetch, host } = await hostFor('anthropic');
    fetch.mockImplementation(async () => sse([
      { event: 'message_start', data: { type: 'message_start', message: { model: 'claude-fable-5-2', usage: { input_tokens: 9 } } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Half an ans' } } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 8192 } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ]));
    expect(await host.chatStream({ model: 'byo:anthropic:claude-fable-5-2', messages: msgs }, {})).toMatchObject({ content: [{ type: 'text', text: 'Half an ans' }], stop_reason: 'max_tokens' });
    fetch.mockImplementation(async () => json(200, { model: 'claude-fable-5-2', content: [{ type: 'text', text: 'Half an ans' }], stop_reason: 'max_tokens', usage: { input_tokens: 9, output_tokens: 8192 } }));
    expect(await host.chat({ model: 'byo:anthropic:claude-fable-5-2', messages: msgs })).toMatchObject({ content: [{ type: 'text', text: 'Half an ans' }], stop_reason: 'max_tokens' });
    // All of it spent thinking: nothing written, and still not a finished reply.
    fetch.mockImplementation(async () => json(200, { model: 'claude-fable-5-2', content: [{ type: 'thinking', thinking: '' }], stop_reason: 'max_tokens', usage: { input_tokens: 9, output_tokens: 8192 } }));
    expect(await host.chat({ model: 'byo:anthropic:claude-fable-5-2', messages: msgs })).toMatchObject({ content: [], stop_reason: 'max_tokens' });
  });

  it('says so for OpenAI and Gemini streams', async () => {
    const o = await hostFor('openai');
    o.fetch.mockImplementation(async () => sse([{ data: { choices: [{ delta: { content: 'Half' }, finish_reason: 'length' }] } }, { data: '[DONE]' }]));
    expect((await o.host.chatStream({ model: 'byo:openai:gpt-6.2-sol', messages: msgs }, {})).stop_reason).toBe('max_tokens');
    const g = await hostFor('google');
    g.fetch.mockImplementation(async () => sse([{ data: { candidates: [{ content: { parts: [{ text: 'Half' }] }, finishReason: 'MAX_TOKENS' }] } }]));
    expect((await g.host.chatStream({ model: 'byo:google:gemini-4-carbon', messages: msgs }, {})).stop_reason).toBe('max_tokens');
  });
});

describe('a reply Claude declines', () => {
  const start = { event: 'message_start', data: { type: 'message_start', message: { model: 'claude-fable-5-2', usage: { input_tokens: 9 } } } };
  const stop = { event: 'message_stop', data: { type: 'message_stop' } };

  it('is an error that says so, not an empty finished reply', async () => {
    const { fetch, host } = await hostFor('anthropic');
    fetch.mockImplementation(async () => sse([start,
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } }, usage: { output_tokens: 0 } } }, stop]));
    await expect(host.chatStream({ model: 'byo:anthropic:claude-fable-5-2', messages: msgs }, {})).rejects.toMatchObject({ code: 'EREFUSED', message: 'Anthropic declined this request (cyber).' });
  });

  it('does not leave the text written before it standing as a whole answer', async () => {
    const { fetch, host } = await hostFor('anthropic');
    fetch.mockImplementation(async () => sse([start,
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Here is how' } } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 3 } } }, stop]));
    const pieces = [];
    await expect(host.chatStream({ model: 'byo:anthropic:claude-fable-5-2', messages: msgs }, { onText: (t) => pieces.push(t) }))
      .rejects.toMatchObject({ code: 'EREFUSED', message: 'Anthropic stopped the reply part-way and declined the rest.' });
    expect(pieces).toEqual(['Here is how']);
  });
});

describe('streamed replies', () => {
  it('reads Anthropic\'s stream, text only, with usage', async () => {
    const { fetch, host } = await hostFor('anthropic');
    fetch.mockImplementation(async () => sse([
      { event: 'message_start', data: { type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 9 } } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ]));
    const pieces = [];
    const out = await host.chatStream({ model: 'byo:anthropic:claude-opus-5-5', messages: msgs, effort: 'max' }, { onText: (t) => pieces.push(t) });
    expect(pieces).toEqual(['Hel', 'lo']);
    expect(out).toMatchObject({ content: [{ type: 'text', text: 'Hello' }], stop_reason: 'end_turn', usage: { input_tokens: 9, output_tokens: 4 } });
    const sent = JSON.parse(fetch.mock.calls.at(-1)[1].body);
    expect(sent).toMatchObject({ stream: true, output_config: { effort: 'max' } });
    // The key goes in the request's headers only, never in a piece or the reply.
    expect(JSON.stringify(out) + pieces.join('')).not.toContain('abcdefgh');
  });

  it("reads OpenAI's stream, CRLF and all", async () => {
    const { fetch, host } = await hostFor('openai');
    fetch.mockImplementation(async () => sse([
      { data: { choices: [{ delta: { content: 'A' } }] } },
      { data: { choices: [{ delta: { content: 'B' }, finish_reason: 'stop' }] } },
      { data: { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } } },
      { data: '[DONE]' },
    ], { crlf: true }));
    const out = await host.chatStream({ model: 'byo:openai:gpt-6.2-sol', messages: msgs, effort: 'max' }, {});
    expect(out.content[0].text).toBe('AB');
    expect(out.usage).toEqual({ input_tokens: 3, output_tokens: 2 });
    const sent = JSON.parse(fetch.mock.calls.at(-1)[1].body);
    expect(sent).toMatchObject({ stream: true, stream_options: { include_usage: true }, reasoning_effort: 'xhigh' });
  });

  it("reads Gemini's stream, skipping its thoughts", async () => {
    const { fetch, host } = await hostFor('google');
    fetch.mockImplementation(async () => sse([
      { data: { candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: 'Hi ' }] } }] } },
      { data: { candidates: [{ content: { parts: [{ text: 'there' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3 } } },
    ]));
    const out = await host.chatStream({ model: 'byo:google:gemini-4-carbon', messages: msgs }, {});
    expect(out.content[0].text).toBe('Hi there');
    expect(fetch.mock.calls.at(-1)[0]).toMatch(/:streamGenerateContent\?alt=sse$/);
  });

  it('calls a stream that ends without its finish cut off, not a reply', async () => {
    const { fetch, host } = await hostFor('anthropic');
    fetch.mockImplementation(async () => sse([
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Half a rep' } } },
    ]));
    await expect(host.chatStream({ model: 'byo:anthropic:claude-opus-5-5', messages: msgs }, {})).rejects.toMatchObject({ code: 'ECUTOFF' });
  });

  it('calls an error inside the stream cut off', async () => {
    const { fetch, host } = await hostFor('anthropic');
    fetch.mockImplementation(async () => sse([
      { event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Half' } } },
      { event: 'error', data: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } },
    ]));
    await expect(host.chatStream({ model: 'byo:anthropic:claude-opus-5-5', messages: msgs }, {})).rejects.toMatchObject({ code: 'ECUTOFF', message: expect.stringMatching(/Overloaded/) });
  });

  it('passes a refusal on as the usual error, with the key kept out', async () => {
    const { fetch, host } = await hostFor('openai');
    fetch.mockImplementation(async () => json(401, { error: { message: 'Bad key sk-abcdefgh12345' } }));
    const err = await host.chatStream({ model: 'byo:openai:gpt-6.2-sol', messages: msgs }, {}).catch(e => e);
    expect(err.code).toBe('EKEY');
    expect(err.message).not.toContain('abcdefgh12345');
  });

  it('stops at once when told to, in the provider request too', async () => {
    const { fetch, host } = await hostFor('anthropic');
    let sentSignal = null;
    fetch.mockImplementation(async (url, init) => {
      sentSignal = init.signal;
      return sse([{ event: 'content_block_delta', data: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'one' } } }], { hang: true });
    });
    const ctl = new AbortController();
    const run = host.chatStream({ model: 'byo:anthropic:claude-opus-5-5', messages: msgs }, { signal: ctl.signal, onText: () => ctl.abort() });
    await expect(run).rejects.toMatchObject({ code: 'ESTOPPED' });
    expect(sentSignal.aborted).toBe(true);
  });

  it('answers whole when there are tools or a web search', async () => {
    const { fetch, host } = await hostFor('anthropic');
    fetch.mockImplementation(async () => json(200, { content: [{ type: 'text', text: 'whole' }], stop_reason: 'end_turn', usage: {} }));
    const out = await host.chatStream({ model: 'byo:anthropic:claude-opus-5-5', messages: msgs, tools: [{ name: 't' }] }, {});
    expect(out.content[0].text).toBe('whole');
    expect(JSON.parse(fetch.mock.calls.at(-1)[1].body).stream).toBeUndefined();
  });
});
