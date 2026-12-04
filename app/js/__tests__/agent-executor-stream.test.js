/**
 * AgentExecutor streams a plain reply (no tools, no web search) to a caller
 * that passes onDelta: it reads nice-ai's Server-Sent Events, hands the text
 * over as it comes, and reports what the level cost from the `meta` event.
 * A refusal goes through the same error handling as a whole reply.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const enc = new TextEncoder();
function sse(events, { status = 200, json = null } = {}) {
  if (status !== 200) {
    return new Response(JSON.stringify(json || { error: 'nope' }), { status, headers: { 'Content-Type': 'application/json' } });
  }
  const body = new ReadableStream({
    start(c) {
      // Split mid-event on purpose: the reader must join chunks.
      const all = events.join('');
      const mid = Math.floor(all.length / 2);
      c.enqueue(enc.encode(all.slice(0, mid)));
      c.enqueue(enc.encode(all.slice(mid)));
      c.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}
const ev = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const delta = (text) => ev('content_block_delta', { type: 'content_block_delta', delta: { type: 'text_delta', text } });

let savedSB, savedFetch, requests;
beforeEach(() => {
  savedSB = globalThis.SB;
  savedFetch = globalThis.fetch;
  requests = [];
  globalThis.SB = {
    functions: { invoke: vi.fn(async () => ({ data: { content: [{ type: 'text', text: 'whole' }] }, error: null })) },
    client: {
      supabaseKey: 'anon',
      functionsUrl: new URL('https://x.supabase.co/functions/v1'),
      auth: { getSession: async () => ({ data: { session: { access_token: 'jwt' } } }) },
    },
  };
});
afterEach(() => { globalThis.SB = savedSB; globalThis.fetch = savedFetch; });

const chat = (model = 'claude-4-7-opus') => AgentExecutor.converse(
  { id: null, name: 'NICE', config: { llm_engine: model, system_prompt: 'Be brief.' } },
  { tools: [], maxSteps: 1, effort: 'max', onDelta: (t) => seen.push(t) },
);
let seen;

describe('AgentExecutor streaming', () => {
  it('streams a plain reply, hands the text over as it comes, and reports the price', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
      return sse([
        ev('meta', { effort: { level: 'max', price: 16 } }),
        ': keepalive\n\n',
        ev('message_start', { type: 'message_start', message: { usage: { input_tokens: 12, output_tokens: 1 } } }),
        delta('Hel'), delta('lo'),
        ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 40 } }),
        ev('message_stop', { type: 'message_stop' }),
      ]);
    });
    const turn = await chat().send('Hi');
    expect(requests[0].url).toBe('https://x.supabase.co/functions/v1/nice-ai');
    expect(requests[0].body).toMatchObject({ stream: true, effort: 'max', model: 'claude-4-7-opus' });
    expect(requests[0].auth).toBe('Bearer jwt');
    expect(SB.functions.invoke).not.toHaveBeenCalled();
    expect(seen).toEqual(['Hel', 'Hello']);
    expect(turn.text).toBe('Hello');
    // The input the provider counted goes with the call (the chat's context meter).
    expect(turn.calls).toEqual([{ model: 'claude-4-7-opus', downgraded: false, price: 16, inputTokens: 12 }]);
  });

  it('reads the normalized stream other providers send', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async () => sse([delta('A'), delta('B'), ev('usage', { type: 'usage', usage: { input_tokens: 3, output_tokens: 2 } })]));
    const turn = await chat('grok-4-3').send('Hi');
    expect(turn.text).toBe('AB');
  });

  it('turns a refusal into the usual error, through the billing handler', async () => {
    seen = [];
    const handleBillingError = vi.fn();
    globalThis.Subscription = { handleBillingError };
    globalThis.fetch = vi.fn(async () => sse([], { status: 402, json: { error: 'Out of tokens', code: 'insufficient_tokens' } }));
    const turn = await chat().send('Hi');
    expect(turn.error).toBeTruthy();
    expect(handleBillingError).toHaveBeenCalledWith(expect.objectContaining({ code: 'insufficient_tokens' }));
    delete globalThis.Subscription;
  });

  it('asks for a whole reply when there is no onDelta, tools, or a web search', async () => {
    globalThis.fetch = vi.fn();
    const plain = AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, webSearch: true, onDelta: () => {} },
    );
    await plain.send('Hi');
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(SB.functions.invoke).toHaveBeenCalled();
    expect(SB.functions.invoke.mock.calls[0][1].body.stream).toBeUndefined();
  });

  it('never retries an error inside a stream (each attempt would be charged)', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async () => sse([ev('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })]));
    const turn = await chat().send('Hi');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(turn.error).toBeTruthy();
    expect(turn.text).toMatch(/Overloaded/);
  });

  it('calls a reply cut off part way an error, not a finished reply', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async () => sse([delta('Half a rep'), ev('error', { type: 'error', error: { message: 'Overloaded' } })]));
    const turn = await chat().send('Hi');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(turn.error).toBeTruthy();
    expect(turn.text).toMatch(/cut off/);
  });

  it('reads a stream sent with CRLF line ends', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async () => sse([delta('ok').replace(/\n/g, '\r\n')]));
    const turn = await chat('grok-4-3').send('Hi');
    expect(turn.text).toBe('ok');
  });

  it('stops reading at once when told to, even while the stream is quiet', async () => {
    let stop = false, cancelled = false;
    const body = new ReadableStream({
      start(c) { c.enqueue(enc.encode(delta('one'))); }, // then silence
      cancel() { cancelled = true; },
    });
    globalThis.fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    const c = AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => { setTimeout(() => { stop = true; }, 10); }, shouldStop: () => stop },
    );
    await c.send('Hi');
    expect(cancelled).toBe(true);
  });
});

describe('AgentExecutor streaming, stopped', () => {
  it('reports the price of a call that was stopped part way (nice-ai charged it)', async () => {
    let stop = false;
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(ev('meta', { effort: { level: 'high', price: 8 } }) + delta('Part')));
      },
    });
    globalThis.fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, effort: 'high', onDelta: () => { stop = true; }, shouldStop: () => stop },
    ).send('Hi');
    expect(turn.stopped).toBe(true);
    expect(turn.calls).toEqual([{ model: 'claude-4-7-opus', downgraded: false, price: 8 }]);
  });
});

describe('AgentExecutor streaming, stopped before the first chunk', () => {
  it("still reads nice-ai's meta, so a downgraded reply is priced free", async () => {
    // Stop is pressed while the request waits for its first bytes.
    let stop = false;
    const body = new ReadableStream({
      start(c) { c.enqueue(new TextEncoder().encode(ev('meta', { downgraded: { from: 'claude-4-7-opus', to: 'gemini-2-5-flash' } }))); },
    });
    globalThis.fetch = vi.fn(async () => { stop = true; return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }); });
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, shouldStop: () => stop },
    ).send('Hi');
    expect(turn.stopped).toBe(true);
    expect(turn.calls).toHaveLength(1);
    expect(turn.calls[0].downgraded).toBeTruthy();
  });

  it('gives up waiting for a first chunk that does not come, so Stop still works', async () => {
    let stop = false;
    let cancelled = false;
    const body = new ReadableStream({ start() {}, cancel() { cancelled = true; } }); // silent
    globalThis.fetch = vi.fn(async () => { stop = true; return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }); });
    const t = Date.now();
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, shouldStop: () => stop },
    ).send('Hi');
    expect(turn.stopped).toBe(true);
    expect(cancelled).toBe(true);
    expect(Date.now() - t).toBeLessThan(2500);
  });
});

describe('AgentExecutor streaming, meta in pieces', () => {
  it('keeps reading an early Stop until the first event is whole', async () => {
    let stop = false;
    const text = ev('meta', { downgraded: { from: 'claude-4-7-opus', to: 'gemini-2-5-flash' } });
    const mid = Math.floor(text.length / 2);
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(text.slice(0, mid)));
        setTimeout(() => c.enqueue(new TextEncoder().encode(text.slice(mid))), 50);
      },
    });
    globalThis.fetch = vi.fn(async () => { stop = true; return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }); });
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, shouldStop: () => stop },
    ).send('Hi');
    expect(turn.stopped).toBe(true);
    expect(turn.calls[0].downgraded).toBeTruthy();
  });
});

describe('AgentExecutor streaming, meta for the caller', () => {
  it("hands nice-ai's meta to onMeta before the text", async () => {
    const seen = [];
    globalThis.fetch = vi.fn(async () => sse([ev('meta', { effort: { level: 'low', price: 4 } }), delta('Hi')]));
    await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onMeta: (m) => seen.push(['meta', m]), onDelta: (t) => seen.push(['text', t]) },
    ).send('Hi');
    expect(seen[0]).toEqual(['meta', { effort: { level: 'low', price: 4 } }]);
    expect(seen[1]).toEqual(['text', 'Hi']);
  });
});

describe('AgentExecutor price by size', () => {
  it('caps the charge at what the caller showed, and reads the total nice-ai charged', async () => {
    let sent;
    globalThis.fetch = vi.fn(async (url, init) => { sent = JSON.parse(init.body); return sse([ev('meta', { price: { base: 8, blocks: 3, total: 24 } }), delta('ok')]); });
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, maxCharge: 24 },
    ).send('y'.repeat(8000 * 4 * 2 + 10));
    expect(sent.max_charge).toBe(24);
    expect(sent.blocks).toBeUndefined();
    expect(turn.calls[0].price).toBe(24);
  });

  it('caps a short step at two blocks without asking', async () => {
    let sent;
    const onCostAsk = vi.fn(async () => true);
    globalThis.fetch = vi.fn(async (url, init) => { sent = JSON.parse(init.body); return sse([delta('ok')]); });
    await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk },
    ).send('Hi');
    expect(sent.max_charge).toBe(16);
    expect(onCostAsk).not.toHaveBeenCalled();
  });

  it('asks before a step longer than two blocks and caps it at the total shown', async () => {
    let sent;
    const onCostAsk = vi.fn(async () => true);
    globalThis.fetch = vi.fn(async (url, init) => { sent = JSON.parse(init.body); return sse([delta('ok')]); });
    await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk },
    ).send('y'.repeat(8000 * 4 * 2 + 10));
    expect(onCostAsk).toHaveBeenCalledWith(expect.objectContaining({ model: 'claude-4-7-opus', base: 8, blocks: 3, total: 24 }));
    expect(sent.max_charge).toBe(24);
  });

  it('sends nothing when the long step is stopped', async () => {
    globalThis.fetch = vi.fn();
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk: async () => false },
    ).send('y'.repeat(8000 * 4 * 2 + 10));
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(turn.stopped).toBe(true);
    expect(turn.costDeclined).toBe(true);
  });

  it('with no one to ask, a long step goes out capped at two blocks (nice-ai refuses it)', async () => {
    let sent;
    globalThis.fetch = vi.fn(async (url, init) => { sent = JSON.parse(init.body); return sse([delta('ok')]); });
    await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {} },
    ).send('y'.repeat(8000 * 4 * 2 + 10));
    expect(sent.max_charge).toBe(16);
  });

  it("asks again at nice-ai's count when it counts the step higher, and sends it at that price", async () => {
    const bodies = [];
    const onCostAsk = vi.fn(async () => true);
    globalThis.fetch = vi.fn(async (url, init) => {
      bodies.push(JSON.parse(init.body));
      if (bodies.length === 1) return new Response(JSON.stringify({ error: 'more than shown', code: 'price_changed', price: { base: 8, blocks: 4, total: 32 } }), { status: 409, headers: { 'Content-Type': 'application/json' } });
      return sse([delta('ok')]);
    });
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk },
    ).send('Hi');
    expect(onCostAsk).toHaveBeenCalledWith(expect.objectContaining({ base: 8, blocks: 4, total: 32 }));
    expect(bodies.map(b => b.max_charge)).toEqual([16, 32]);
    expect(turn.text).toBe('ok');
  });

  it('puts no cap on a free model', async () => {
    let sent;
    globalThis.fetch = vi.fn(async (url, init) => { sent = JSON.parse(init.body); return sse([delta('ok')]); });
    await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'gemini-2-5-flash', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {} },
    ).send('y'.repeat(100000));
    expect(sent.max_charge).toBeUndefined();
  });

  it("hands back nice-ai's price on a refusal over the price shown, with no out-of-tokens toast", async () => {
    const handleBillingError = vi.fn();
    globalThis.Subscription = { handleBillingError };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'This message costs 24 tokens (3 × 8), more than the 8 shown.', code: 'price_changed', price: { base: 8, blocks: 3, total: 24 } }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, maxCharge: 8 },
    ).send('Hi');
    expect(turn.error).toBeTruthy();
    expect(turn.priceChanged).toEqual({ base: 8, blocks: 3, total: 24 });
    expect(handleBillingError).not.toHaveBeenCalled();
    delete globalThis.Subscription;
  });

  it("shows nice-ai's refusal of a message over the price shown", async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'This message costs 24 tokens (3 × 8), more than the 8 shown. Send it again to pay that.', code: 'price_changed' }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, maxCharge: 8 },
    ).send('Hi');
    expect(turn.error).toBeTruthy();
    expect(String(turn.text)).toMatch(/more than the 8 shown/);
    expect(turn.priceChanged).toBeUndefined(); // (this 409 carried no price)
  });

  it('reads the total from a whole reply too', async () => {
    SB.functions.invoke = vi.fn(async () => ({ data: { content: [{ type: 'text', text: 'whole' }], price: { base: 8, blocks: 2, total: 16 } }, error: null }));
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1 },
    ).send('Hi');
    expect(turn.calls[0].price).toBe(16);
  });
});
