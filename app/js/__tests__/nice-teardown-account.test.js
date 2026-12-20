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
    Notify: { teardownRealtime: vi.fn() },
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
    expect(t.Notify.teardownRealtime).toHaveBeenCalled();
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
