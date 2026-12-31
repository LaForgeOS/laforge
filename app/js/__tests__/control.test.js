import { it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

const source = readFileSync(resolve(__dirname, '../lib/control.js'), 'utf8');
const grok = { id:'grok-1', title:'Design', provider:'grok' };

function fixture() {
  let owner = 'first', change;
  const state = { get: () => ({ id:owner }), on: (_, fn) => { change = fn; } };
  const invoke = vi.fn();
  const relay = new Function('State', 'SB', 'window', source + '\nreturn Control;')(
    state, { functions:{ invoke } }, new EventTarget());
  return { relay, invoke, switchAccount() { owner = 'second'; change(); } };
}

it('Relay shows only supported inboxes from the server and keeps Codex local', async () => {
  const { relay, invoke } = fixture();
  const local = relay.linkLocal({ id:'thread', title:'Local draft' });
  invoke.mockResolvedValue({ data:{ links:[grok, { provider:'codex' }, { provider:'unknown' }] } });
  await relay.refresh();
  expect(invoke).toHaveBeenCalledWith('control', { body:{ action:'list', owner:'first' } });
  expect(relay.links()).toEqual([grok, local]);
  expect(relay.names[grok.provider]).toBe('Grok');
});

it('a late Grok inbox list cannot replace the next account’s connections', async () => {
  const { relay, invoke, switchAccount } = fixture();
  const first = Promise.withResolvers();
  invoke.mockReturnValueOnce(first.promise);
  const pending = relay.refresh();
  switchAccount();
  const other = { provider:'chatgpt', id:'second-1', title:'Review' };
  invoke.mockResolvedValueOnce({ data:{ links:[other] } });
  await relay.refresh();
  first.resolve({ data:{ links:[grok] } });
  await pending;
  expect(relay.links()).toEqual([other]);
});
