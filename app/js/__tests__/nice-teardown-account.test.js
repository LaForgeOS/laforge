/**
 * nice.js _teardownAccount(): what runs when an account is out (signed out,
 * deleted, or held back for its two-step code). The service worker keeps
 * API answers for reading offline, filed under the account they were for;
 * it drops them on { type: 'FORGET_ACCOUNT_DATA' }, and this is where the
 * page says so.
 *
 * The function is private to nice.js, so it is run here as written: its
 * text is cut from the file and given stand-ins for what it reaches.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const src = readFileSync(resolve(__dirname, '..', 'nice.js'), 'utf-8');
const m = src.match(/\n  function _teardownAccount\(\) \{\n[\s\S]*?\n  \}\n/);

function teardownWith({ serviceWorker } = {}) {
  const had = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
  if (serviceWorker === undefined) delete navigator.serviceWorker;
  else Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: serviceWorker });
  const env = {
    Notify: { forget: vi.fn() },
    SB: { client: { removeChannel: vi.fn() } },
    State: { set: vi.fn() },
  };
  const run = new Function('Notify', 'SB', 'State', `
    let _tokenBalanceSub = { topic: 'balance' }, _usageTimer = 0, _usageSeq = 0;
    ${m[0]}
    _teardownAccount();
    return { sub: _tokenBalanceSub, seq: _usageSeq };
  `);
  try { return { ...env, after: run(env.Notify, env.SB, env.State) }; }
  finally {
    if (had) Object.defineProperty(navigator, 'serviceWorker', had); else delete navigator.serviceWorker;
  }
}

describe('when an account is out', () => {
  afterEach(() => vi.restoreAllMocks());

  it('finds the function in nice.js', () => {
    expect(m).toBeTruthy();
  });

  it('tells the service worker to forget the answers it kept', () => {
    const postMessage = vi.fn();
    teardownWith({ serviceWorker: { controller: { postMessage } } });
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ type: 'FORGET_ACCOUNT_DATA' });
  });

  it('still stops what streamed for the account', () => {
    const t = teardownWith({ serviceWorker: { controller: { postMessage: vi.fn() } } });
    expect(t.Notify.forget).toHaveBeenCalled();
    expect(t.SB.client.removeChannel).toHaveBeenCalledWith({ topic: 'balance' });
    expect(t.State.set).toHaveBeenCalledWith('token_balance', null);
    expect(t.State.set).toHaveBeenCalledWith('credit_usage', null);
    expect(t.after).toEqual({ sub: null, seq: 1 });
  });

  it('does the rest all the same with no service worker, none in charge, or one that throws', () => {
    for (const serviceWorker of [undefined, { controller: null }, { controller: { postMessage() { throw new Error('gone'); } } }]) {
      const t = teardownWith({ serviceWorker });
      expect(t.State.set).toHaveBeenCalledWith('token_balance', null);
      expect(t.after).toEqual({ sub: null, seq: 1 });
    }
  });
});

describe('when another account takes its place in this tab', () => {
  it('shows no balance of the one before, also when the new one never bought credit', async () => {
    const load = src.match(/\n  async function _loadTokenBalance\(user\) \{\n[\s\S]*?\n  \}\n/)[0];
    const kept = { user: { id: 'bob' }, token_balance: { balance_micros: 777_770_000 }, credit_usage: { rows: 3 } };
    const State = { get: (k) => kept[k], set: (k, v) => { kept[k] = v; } };
    const none = { select: () => none, eq: () => none, maybeSingle: async () => ({ data: null }) };
    const channel = { on: () => channel, subscribe: () => channel };
    const SB = { isReady: () => true, client: { from: () => none, removeChannel: vi.fn(), channel: () => channel } };
    const run = new Function('State', 'SB', `
      let _tokenBalanceSub = null, _usageTimer = 0, _usageUser = 'anna';
      const _loadCreditUsage = () => {}, _reloadCreditUsageSoon = () => {};
      ${load}
      return _loadTokenBalance({ id: 'bob' });
    `);
    await run(State, SB);
    expect(kept.token_balance).toBeNull();
    expect(kept.credit_usage).toBeNull();
  });
});

describe('reading the balance', () => {
  it('knows none ever bought from one that could not be read', async () => {
    const load = src.match(/\n  async function _loadTokenBalance\(user\) \{\n[\s\S]*?\n  \}\n/)[0];
    const kept = { user: { id: 'u1' } };
    const State = { get: (k) => kept[k], set: (k, v) => { kept[k] = v; } };
    const channel = { on: () => channel, subscribe: () => channel };
    let answer;
    const q = { select: () => q, eq: () => q, maybeSingle: async () => answer };
    const SB = { isReady: () => true, client: { from: () => q, removeChannel: vi.fn(), channel: () => channel } };
    const read = async (a) => {
      answer = a;
      await new Function('State', 'SB', 'console', `
        let _tokenBalanceSub = null, _usageTimer = 0, _usageUser = 'u1';
        const _loadCreditUsage = () => {}, _reloadCreditUsageSoon = () => {};
        ${load}
        return _loadTokenBalance({ id: 'u1' });
      `)(State, SB, { warn: vi.fn() });
      return [kept.balance_read, kept.token_balance];
    };
    expect(await read({ data: null, error: { message: 'down' } })).toEqual([false, undefined]);
    expect(await read({ data: null, error: null })).toEqual([true, undefined]);
    const row = { balance_micros: 5, held_micros: 0 };
    expect(await read({ data: row, error: null })).toEqual([true, row]);
    expect(await read({ data: null, error: { message: 'down' } })).toEqual([true, row]); // the one it has stays
  });
});
