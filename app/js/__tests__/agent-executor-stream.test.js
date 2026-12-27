/**
 * AgentExecutor streams a plain reply (no tools, no web search) to a caller
 * that passes onDelta: it reads nice-ai's Server-Sent Events, hands the text
 * over as it comes, and reports what the reply cost from the last `cost` event.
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
const END = ev('message_stop', { type: 'message_stop' });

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
const COST = { micros: 1600, tokens_in: 12, tokens_out: 40, cached: 0, thinking: 0, searches: 0 };

describe('AgentExecutor streaming', () => {
  it('streams a plain reply, hands the text over as it comes, and reports its cost', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
      return sse([
        ev('meta', { effort: { level: 'max' } }),
        ': keepalive\n\n',
        ev('message_start', { type: 'message_start', message: { usage: { input_tokens: 12, output_tokens: 1 } } }),
        delta('Hel'), delta('lo'),
        ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 40 } }),
        ev('message_stop', { type: 'message_stop' }),
        ev('cost', { type: 'cost', cost: COST }),
      ]);
    });
    const turn = await chat().send('Hi');
    expect(requests[0].url).toBe('https://x.supabase.co/functions/v1/nice-ai');
    expect(requests[0].body).toMatchObject({ stream: true, effort: 'max', model: 'claude-4-7-opus' });
    expect(requests[0].body.billing_step_id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(requests[0].body.max_charge).toBeUndefined();
    expect(requests[0].auth).toBe('Bearer jwt');
    expect(SB.functions.invoke).not.toHaveBeenCalled();
    expect(seen).toEqual(['Hel', 'Hello']);
    expect(turn.text).toBe('Hello');
    // The tokens the provider counted go with the call: the input for the
    // chat's context meter, and both for what a free reply says it used.
    expect(turn.calls).toEqual([{ model: 'claude-4-7-opus', downgraded: false, cost: COST, inputTokens: 12, outputTokens: 40 }]);
  });

  it('reads the normalized stream other providers send', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async () => sse([delta('A'), delta('B'), ev('usage', { type: 'usage', usage: { input_tokens: 3, output_tokens: 2 } }), END]));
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

  it('has the sign-in checked when the server no longer takes it, renewed or not, and says so', async () => {
    seen = [];
    SB.client.auth.refreshSession = vi.fn(async () => ({ data: {}, error: null }));
    SB.auth = { ...SB.auth, checkUser: vi.fn(async () => ({ user: null, reachable: true })) };
    globalThis.fetch = vi.fn(async () => sse([], { status: 401, json: { error: 'Unauthorized' } }));
    const turn = await chat().send('Hi');
    expect(SB.auth.checkUser).toHaveBeenCalledTimes(1);
    expect(turn).toMatchObject({ error: true, text: 'Error: Your sign-in had ended. Sign in and try again.' });
    delete SB.auth.checkUser;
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

  it.each(['billing_step_pending', 'billing_step_charged'])('ends a stream retry on %s without trying another model', async reason => {
    seen = [];
    const error = 'This step has already been received.';
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(sse([], { status: 503 }))
      .mockResolvedValueOnce(sse([], { status: 409, json: { reason, error } }));
    expect(await chat().send('Hi')).toMatchObject({ error: true, text: 'Error: ' + error });
    expect(fetch).toHaveBeenCalledTimes(2);
    const ids = fetch.mock.calls.map(([, init]) => JSON.parse(init.body).billing_step_id);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
    expect(SB.functions.invoke).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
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

  it('hands back what a reply that broke down before its first word was charged', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async () => sse([
      ev('meta', { hold: 'h-0' }),
      ev('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }),
      ev('cost', { type: 'cost', cost: COST }),
    ]));
    const turn = await chat().send('Hi');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(turn.error).toBeTruthy();
    expect(turn.calls).toEqual([{ model: 'claude-4-7-opus', downgraded: false, cost: COST }]);
  });

  // The provider broke off: the words and the cost come, and no word that
  // this was all. Half a sentence passed for the whole answer.
  it('calls a reply that just ends cut off too, and says what it cost', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async () => sse([delta('Half a rep'), ev('cost', { type: 'cost', cost: COST })]));
    const turn = await chat().send('Hi');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(turn.error).toBeTruthy();
    expect(turn.text).toMatch(/cut off/);
    expect(turn.calls).toEqual([{ model: 'claude-4-7-opus', downgraded: false, cost: COST }]);
  });

  // Claude answers a request it declines with no words and this reason. The
  // chat said "empty reply" and offered to pay for the same thing again.
  it('says that a model declined, whole or streamed, and what that cost', async () => {
    seen = [];
    const calls = [{ model: 'claude-4-7-opus', downgraded: false, cost: COST }];
    globalThis.fetch = vi.fn(async () => sse([
      ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 1 } }), END, ev('cost', { type: 'cost', cost: COST }),
    ]));
    const said = 'Error: The model declined to answer this. Try other words or another model.';
    expect(await chat().send('Hi')).toMatchObject({ error: true, text: said, calls });
    SB.functions.invoke = vi.fn(async () => ({ data: { content: [], stop_reason: 'refusal', cost: COST }, error: null }));
    const whole = (llm_engine = 'claude-4-7-opus') => AgentExecutor.converse({ id: null, name: 'NICE', config: { llm_engine, system_prompt: 'x' } }, { tools: [], maxSteps: 1 }).send('Hi');
    expect(await whole()).toMatchObject({ error: true, text: said, calls });
    // Half-way through, what it had written is not the whole answer.
    globalThis.fetch = vi.fn(async () => sse([
      delta('Once upon a'), ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'refusal' } }), END, ev('cost', { type: 'cost', cost: COST }),
    ]));
    expect(await chat().send('Hi')).toMatchObject({ error: true, text: said, calls });
    SB.functions.invoke = vi.fn(async () => ({ data: { content: [{ type: 'text', text: 'Once upon a' }], stop_reason: 'refusal', cost: COST }, error: null }));
    expect(await whole()).toMatchObject({ error: true, text: said, calls });
    // GPT says no in words of its own: they are the answer.
    SB.functions.invoke = vi.fn(async () => ({ data: { content: [{ type: 'text', text: "I can't help with that." }], stop_reason: 'refusal' }, error: null }));
    expect(await whole('gpt-5-mini')).toMatchObject({ done: true, text: "I can't help with that." });
  });

  it('reads a stream sent with CRLF line ends', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async () => sse([(delta('ok') + END).replace(/\n/g, '\r\n')]));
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

// nice-ai sends a comment line every 15 seconds while a model thinks, so a
// line with nothing on it is dead. The chat said "Thinking…" for good.
// A page left open, or an app not updated, when the model got dearer.
describe('AgentExecutor streaming, on a model whose price went up', () => {
  it('sends the price it shows, says the new one before it takes any, and shows and sends that from then on', async () => {
    seen = [];
    const old = TokenConfig.rateFor('openai-o3');
    const now = { input: old.input * 2, output: old.output * 2 };
    const said = "This model's price went up.";
    globalThis.fetch = vi.fn(async (url, init) => {
      const { shown_rates: shown } = JSON.parse(init.body);
      requests.push(shown);
      return shown.input < now.input ? sse([], { status: 409, json: { error: said, code: 'price_changed', rates: now } }) : sse([delta('Hello'), END]);
    });
    try {
      expect(await chat('openai-o3').send('Hi')).toMatchObject({ error: true, text: 'Error: ' + said });
      expect(TokenConfig.rateFor('openai-o3')).toEqual(now);
      expect((await chat('openai-o3').send('Hi')).text).toBe('Hello');
      expect(requests).toEqual([old, now]);
    } finally { TokenConfig.raiseRate('openai-o3', old); }
  });

  it('sends none for a free model', async () => {
    seen = [];
    globalThis.fetch = vi.fn(async (url, init) => { requests.push(JSON.parse(init.body)); return sse([delta('Hello'), END]); });
    await chat('gemma-4-31b').send('Hi');
    expect(requests).toHaveLength(1);
    expect('shown_rates' in requests[0]).toBe(false);
  });
});

// Two-step sign-in was turned on somewhere else while this chat was open.
describe('AgentExecutor streaming, refused for want of the two-step code', () => {
  const run = async (given) => {
    seen = [];
    const refusal = { error: 'Enter your two-step sign-in code first.', code: 'mfa_required' };
    let n = 0;
    globalThis.fetch = vi.fn(async () => (n++ ? sse([delta('Hello'), END]) : sse([], { status: 403, json: refusal })));
    globalThis.TwoStep = { asked: vi.fn(async (e) => e.context.status === 403 && given) };
    try { return await chat().send('Hi'); } finally { delete globalThis.TwoStep; }
  };
  it('goes on with the reply once the code is given', async () => {
    expect((await run(true)).text).toBe('Hello');
    expect(fetch).toHaveBeenCalledTimes(2);
    const ids = fetch.mock.calls.map(([, init]) => JSON.parse(init.body).billing_step_id);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
  });
  it('says what is wanted, asked once, when it is not', async () => {
    expect(await run(false)).toMatchObject({ error: true, text: 'Error: Enter your two-step sign-in code first.' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('AgentExecutor streaming, gone quiet', () => {
  const held = (first) => {
    const line = { cancelled: false };
    const body = new ReadableStream({
      start(c) { line.say = (t) => c.enqueue(enc.encode(t)); line.end = () => c.close(); line.say(first); },
      cancel() { line.cancelled = true; },
    });
    globalThis.fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    return line;
  };
  let turn;
  const ask = () => { turn = null; chat().send('Hi').then((t) => { turn = t; }); };
  beforeEach(() => { seen = []; vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('ends after a minute of nothing, with what had come', async () => {
    const line = held(delta('Half a rep'));
    ask();
    await vi.advanceTimersByTimeAsync(50000);
    expect(turn).toBeNull();
    await vi.advanceTimersByTimeAsync(15000);
    expect(line.cancelled).toBe(true);
    expect(turn.error).toBeTruthy();
    expect(turn.text).toMatch(/cut off/);
    expect(seen).toEqual(['Half a rep']);
  });

  it('waits on a model that thinks for minutes while the line is alive', async () => {
    const line = held(ev('meta', { effort: { level: 'max' } }));
    ask();
    for (let i = 0; i < 20; i++) { await vi.advanceTimersByTimeAsync(20000); line.say(': keepalive\n\n'); }
    expect(turn).toBeNull();
    line.say(delta('42') + END);
    line.end();
    await vi.advanceTimersByTimeAsync(1000);
    expect(turn.text).toBe('42');
  });

  it('gives up on a call that nobody answers, and does not ask twice', async () => {
    globalThis.fetch = vi.fn((url, { signal }) => new Promise((_, fail) => { if (signal) signal.addEventListener('abort', () => fail(signal.reason)); }));
    ask();
    await vi.advanceTimersByTimeAsync(155000);
    expect(turn).toBeNull();
    await vi.advanceTimersByTimeAsync(20000);
    expect(turn.error).toBeTruthy();
    expect(turn.text).toMatch(/Failed to fetch/);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('AgentExecutor streaming, stopped', () => {
  it('counts a call that was stopped part way (it pays for what it wrote), with no cost before its end', async () => {
    let stop = false;
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(ev('meta', { effort: { level: 'high' } }) + delta('Part')));
      },
    });
    globalThis.fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    const turn = await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, effort: 'high', onDelta: () => { stop = true; }, shouldStop: () => stop },
    ).send('Hi');
    expect(turn.stopped).toBe(true);
    expect(turn.calls).toEqual([{ model: 'claude-4-7-opus', downgraded: false }]);
  });
});

describe('AgentExecutor streaming, stopped: the cost of what it wrote', () => {
  // The cost event comes last and Stop cancels the reader, so a stopped
  // reply in dollars reads what nice-ai charged its hold instead: the
  // charge row in credit_transactions, written when the cut stream settles.
  function ledger(rowsByCall) {
    const calls = [];
    return {
      calls,
      from: (table) => {
        const q = { table, filters: {} };
        const b = {
          select: () => b,
          eq: (k, v) => { q.filters[k] = v; return b; },
          limit: () => { calls.push(q); const rows = rowsByCall[Math.min(calls.length - 1, rowsByCall.length - 1)]; return Promise.resolve({ data: rows, error: null }); },
        };
        return b;
      },
    };
  }
  const stoppedTurn = async (meta) => {
    let stop = false;
    const body = new ReadableStream({
      start(c) { c.enqueue(enc.encode(ev('meta', meta) + delta('Part'))); },
    });
    globalThis.fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
    return AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => { stop = true; }, shouldStop: () => stop },
    ).send('Hi');
  };

  it("reports a stopped reply's real charge, read by its hold once it settles", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    try {
      const book = ledger([[], [{ amount_micros: -1600, tokens_in: 12, tokens_out: 40, tokens_cached: 0, tokens_thinking: 0, searches: 0 }]]);
      Object.assign(globalThis.SB.client, { from: book.from });
      const p = stoppedTurn({ hold: 'h-1' });
      await vi.advanceTimersByTimeAsync(6000);
      const turn = await p;
      expect(turn.stopped).toBe(true);
      expect(turn.calls[0].cost).toEqual(COST);
      expect(book.calls.length).toBe(2); // not settled yet, then the charge
      expect(book.calls[0]).toEqual({ table: 'credit_transactions', filters: { type: 'charge', hold_id: 'h-1' } });
    } finally { vi.useRealTimers(); }
  });

  it('finds a charge that came late, for an answer after a long think', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    try {
      const book = ledger([[], [], [], [], [], [], [{ amount_micros: -1600, tokens_in: 12, tokens_out: 40, tokens_cached: 0, tokens_thinking: 0, searches: 0 }]]);
      Object.assign(globalThis.SB.client, { from: book.from });
      const p = stoppedTurn({ hold: 'h-5' });
      await vi.advanceTimersByTimeAsync(24000);
      expect((await p).calls[0].cost).toEqual(COST);
    } finally { vi.useRealTimers(); }
  });

  it('shows no cost when the charge has not settled in time, and never an estimate', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    try {
      const book = ledger([[]]);
      Object.assign(globalThis.SB.client, { from: book.from });
      const p = stoppedTurn({ hold: 'h-2' });
      await vi.advanceTimersByTimeAsync(24000);
      const turn = await p;
      expect(turn.stopped).toBe(true);
      expect(turn.calls[0].cost).toBeUndefined();
      expect(book.calls.length).toBe(7);
    } finally { vi.useRealTimers(); }
  });

  it('reads the charge of a reply whose connection broke, too', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    try {
      const book = ledger([[{ amount_micros: -1600, tokens_in: 12, tokens_out: 40, tokens_cached: 0, tokens_thinking: 0, searches: 0 }]]);
      Object.assign(globalThis.SB.client, { from: book.from });
      let n = 0;
      const body = new ReadableStream({
        pull(c) { if (n++) c.error(new TypeError('network error')); else c.enqueue(enc.encode(ev('meta', { hold: 'h-4' }) + delta('Part'))); },
      });
      globalThis.fetch = vi.fn(async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }));
      const p = AgentExecutor.converse(
        { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
        { tools: [], maxSteps: 1, onDelta: () => {} },
      ).send('Hi');
      await vi.advanceTimersByTimeAsync(6000);
      const turn = await p;
      expect(turn.error).toBeTruthy();
      expect(turn.text).toMatch(/cut off/);
      expect(turn.calls[0].cost).toEqual(COST);
      expect(book.calls[0].filters).toEqual({ type: 'charge', hold_id: 'h-4' });
    } finally { vi.useRealTimers(); }
  });

  it('reads nothing for a stopped reply moved to the free model', async () => {
    const book = ledger([[]]);
    Object.assign(globalThis.SB.client, { from: book.from });
    const turn = await stoppedTurn({ hold: 'h-3', downgraded: { from: 'claude-4-7-opus', to: 'gemini-2-5-flash' } });
    expect(turn.stopped).toBe(true);
    expect(book.calls.length).toBe(0);
  });

  it('reads nothing for a stopped reply with no hold (token billing, own key)', async () => {
    const book = ledger([[]]);
    Object.assign(globalThis.SB.client, { from: book.from });
    const turn = await stoppedTurn({ effort: { level: 'high' } });
    expect(turn.stopped).toBe(true);
    expect(turn.calls[0].cost).toBeUndefined();
    expect(book.calls.length).toBe(0);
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

describe('AgentExecutor streaming, a reply the balance made shorter', () => {
  it('says the credit ended it, and only when it ended at its limit', async () => {
    seen = [];
    const turn = async (meta, stop) => {
      globalThis.fetch = vi.fn(async () => sse([
        ev('meta', meta), delta('Part'),
        ev('message_delta', { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 40 } }),
        ev('message_stop', { type: 'message_stop' }),
      ]));
      return (await chat().send('Hi')).cutOff;
    };
    expect(await turn({ limited_by_credit: true }, 'max_tokens')).toBe('credit');
    expect(await turn({ limited_by_credit: true }, 'end_turn')).toBeUndefined();
    expect(await turn({ effort: null }, 'max_tokens')).toBe(true);
  });
});

describe('AgentExecutor streaming, meta for the caller', () => {
  it("hands nice-ai's meta to onMeta before the text", async () => {
    const seen = [];
    globalThis.fetch = vi.fn(async () => sse([ev('meta', { effort: { level: 'low' } }), delta('Hi'), END]));
    await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onMeta: (m) => seen.push(['meta', m]), onDelta: (t) => seen.push(['text', t]) },
    ).send('Hi');
    expect(seen[0]).toEqual(['meta', { effort: { level: 'low' } }]);
    expect(seen[1]).toEqual(['text', 'Hi']);
  });
});

describe('AgentExecutor billing by real tokens', () => {
  // Opus at $8 / $40 per 1M tokens (×2): a typical 500-token reply is 2¢,
  // so a step passes 5¢ once its input passes 3,750 tokens (15,000 chars).
  const LONG = 'y'.repeat(20000);
  const opus = () => ({ id: null, name: 'NICE', config: { llm_engine: 'claude-4-7-opus', system_prompt: 'x' } });

  it('sends no cap and reads the cost from a stream\'s last event', async () => {
    let sent;
    globalThis.fetch = vi.fn(async (url, init) => { sent = JSON.parse(init.body); return sse([delta('ok'), END, ev('cost', { type: 'cost', cost: COST })]); });
    const turn = await AgentExecutor.converse(opus(), { tools: [], maxSteps: 1, onDelta: () => {} }).send('Hi');
    expect(sent.max_charge).toBeUndefined();
    expect(turn.calls[0].cost).toEqual(COST);
  });

  it('reads the cost from a whole reply too', async () => {
    SB.functions.invoke = vi.fn(async () => ({ data: { content: [{ type: 'text', text: 'whole' }], cost: COST }, error: null }));
    const turn = await AgentExecutor.converse(opus(), { tools: [], maxSteps: 1 }).send('Hi');
    expect(turn.calls[0].cost).toEqual(COST);
    expect(SB.functions.invoke.mock.calls[0][1].body.max_charge).toBeUndefined();
  });

  it('leaves the cost off a whole reply that names none', async () => {
    const turn = await AgentExecutor.converse(opus(), { tools: [], maxSteps: 1 }).send('Hi');
    expect(turn.calls[0]).not.toHaveProperty('cost');
  });

  it('does not ask under 5¢', async () => {
    const onCostAsk = vi.fn(async () => true);
    globalThis.fetch = vi.fn(async () => sse([delta('ok'), END]));
    const turn = await AgentExecutor.converse(opus(), { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk }).send('Hi');
    expect(onCostAsk).not.toHaveBeenCalled();
    expect(turn.text).toBe('ok');
  });

  it('asks before a step estimated over 5¢, in micros, and Continue sends it', async () => {
    const onCostAsk = vi.fn(async () => true);
    globalThis.fetch = vi.fn(async () => sse([delta('ok'), END]));
    const turn = await AgentExecutor.converse(opus(), { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk }).send(LONG);
    expect(onCostAsk).toHaveBeenCalledTimes(1);
    const asked = onCostAsk.mock.calls[0][0];
    expect(asked).toMatchObject({ model: 'claude-4-7-opus', stepIndex: 0 });
    // The system prompt the step sends counts too, so it is above the
    // conversation's own estimate.
    expect(asked.micros).toBeGreaterThan(TokenConfig.estimateMicros('claude-4-7-opus', [{ role: 'user', content: LONG }]));
    expect(asked.micros).toBeGreaterThan(TokenConfig.ESTIMATE_LINE_MICROS);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(turn.text).toBe('ok');
  });

  it('sends nothing when the long step is stopped', async () => {
    globalThis.fetch = vi.fn();
    const turn = await AgentExecutor.converse(opus(), { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk: async () => false }).send(LONG);
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(turn.stopped).toBe(true);
    expect(turn.costDeclined).toBe(true);
  });

  it('with no one to ask, a long step goes out (the chat shows its estimate itself)', async () => {
    globalThis.fetch = vi.fn(async () => sse([delta('ok'), END]));
    const turn = await AgentExecutor.converse(opus(), { tools: [], maxSteps: 1, onDelta: () => {} }).send(LONG);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(turn.text).toBe('ok');
  });

  it('never asks about a free model', async () => {
    const onCostAsk = vi.fn(async () => true);
    let sent;
    globalThis.fetch = vi.fn(async (url, init) => { sent = JSON.parse(init.body); return sse([delta('ok'), END]); });
    await AgentExecutor.converse(
      { id: null, name: 'NICE', config: { llm_engine: 'gemini-2-5-flash', system_prompt: 'x' } },
      { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk },
    ).send('y'.repeat(100000));
    expect(onCostAsk).not.toHaveBeenCalled();
    expect(sent.max_charge).toBeUndefined();
  });

  it('shows a 409 as an error, with no price to re-ask at', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'Conflict', code: 'price_changed', price: { total: 24 } }), { status: 409, headers: { 'Content-Type': 'application/json' } }));
    const onCostAsk = vi.fn(async () => true);
    const turn = await AgentExecutor.converse(opus(), { tools: [], maxSteps: 1, onDelta: () => {}, onCostAsk }).send('Hi');
    expect(turn.error).toBeTruthy();
    expect(turn.priceChanged).toBeUndefined();
    expect(onCostAsk).not.toHaveBeenCalled();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});
