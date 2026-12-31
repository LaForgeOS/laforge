// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';

const { createCodexHost } = createRequire(import.meta.url)('../codex-host');
const id = '12345678-0000-7777-8000-123456789001', other = '12345678-0000-7777-8000-123456789002';
const secret = 'fake-token-never-sent-to-renderer';
const thread = { id, name: 'Sample', preview: secret, cwd: '/private', modelProvider: 'openai', status: { type: 'idle' } };

function fixture({ confirm = async () => true, timeout } = {}) {
  const calls = [], dialogs = [], children = [];
  const state = { account: { type: 'chatgpt', email: secret }, sandbox: { type: 'readOnly', networkAccess: false } };
  const start = vi.fn(disabled => {
    const proc = new EventEmitter();
    proc.stdout = new PassThrough();
    proc.stdin = new PassThrough();
    proc.kill = vi.fn();
    children.push(proc);
    const push = o => proc.stdout.write(JSON.stringify(o) + '\n');
    proc.stdin.on('data', line => {
      const { method, id: serial, params } = JSON.parse(line);
      calls.push({ method, params });
      const reply = result => push({ id: serial, result });
      const current = { ...thread, status: state.status || thread.status };
      switch (method) {
        case 'initialize': return reply({ userAgent: 'laforge' });
        case 'account/read': return reply({ account: state.account });
        case 'thread/list':
          if (state.stall) return;
          if (state.bad) return proc.stdout.write('bad json ' + secret + '\n');
          if (state.error) return push({ id: serial, error: { message: secret } });
          return reply({ data: [thread, { id: other, name: 'Other' }, { id: 'not-a-uuid' }], nextCursor: 'cursor' });
        case 'thread/turns/list':
          return reply({ data: [
            { items: [{ type: 'reasoning', text: secret }, { type: 'agentMessage', text: secret, phase: 'commentary' },
              { type: 'agentMessage', text: 'Latest' }] },
            { items: [{ type: 'userMessage', content: [{ type: 'image', url: secret }, { type: 'text', text: 'First' }] }] },
          ] });
        case 'thread/read': return reply({ thread: current });
        case 'config/read': return reply({ config: { web_search: 'disabled',
          features: Object.fromEntries(['shell_tool','unified_exec','plugins','apps','browser_use','computer_use','hooks','multi_agent',
            'goals','code_mode','view_image','image_generation','skill_mcp_dependency_install'].map(k => [k, false])),
          mcp_servers: { sample: { enabled: !!state.keepTools || !disabled.includes('sample') } } } });
        case 'thread/resume': return reply({ thread: current, cwd: thread.cwd, modelProvider: 'openai', approvalsReviewer: 'user',
          sandbox: state.sandbox, approvalPolicy: 'on-request' });
        case 'turn/start': {
          reply({ turn: { id: 'turn1' } });
          if (state.wait) return;
          if (state.tool) return push({ method: 'item/started', params: { threadId: id, turnId: 'turn1', item: { type: state.tool } } });
          if (state.approval) return push({ id: 81, method: 'item/commandExecution/requestApproval', params: { command: secret } });
          const item = (tid, turnId, text, phase) => push({ method: 'item/completed',
            params: { threadId: tid, turnId, item: { type: 'agentMessage', text, phase } } });
          item(id, 'turn1', 'Answer', 'final_answer');
          item(other, 'turn1', secret);
          item(id, 'turn2', secret);
          item(id, 'turn1', secret, 'commentary');
          return push({ method: 'turn/completed', params: { threadId: id, turn: { id: 'turn1', status: 'completed' } } });
        }
      }
    });
    return proc;
  });
  const revoked = vi.fn();
  const host = createCodexHost({ start, timeout, revoked, confirm: d => { dialogs.push(d.button); return confirm(d); } });
  const link = async () => { await host.list(); await host.read(id); };
  return { calls, children, host, dialogs, start, state, link, revoked };
}

it('lists only IDs and titles, restricts cursors, and reads only recent user and final assistant text', async () => {
  const { host, dialogs, calls } = fixture();
  await expect(host.list()).resolves.toEqual({ threads: [{ id, title: 'Sample' }, { id: other, title: 'Other' }], nextCursor: 'cursor' });
  await expect(host.list('injected')).rejects.toMatchObject({ code: 'ESELECT' });
  await host.list('cursor');
  await expect(host.read('stranger')).rejects.toMatchObject({ code: 'ESELECT' });
  await expect(host.read(id)).resolves.toEqual([{ role: 'user', text: 'First' }, { role: 'assistant', text: 'Latest' }]);
  await host.read(id);
  await host.read(other);
  expect(dialogs).toEqual(['List threads', 'Read thread', 'Read thread']);
  expect(calls.some(c => c.method === 'thread/resume')).toBe(false);
});

it('requires a native confirmation for each send and for each separate thread', async () => {
  const { host, link, dialogs, calls, start } = fixture();
  await link();
  await expect(host.send(other, 'No')).rejects.toMatchObject({ code: 'ESELECT' });
  for (const value of ['', ' ', 'x'.repeat(8001), '\0', { text: 'x' }]) {
    await expect(host.send(id, value)).rejects.toMatchObject({ code: 'EINVAL' });
  }
  for (const msg of ['Hello', 'Again']) await expect(host.send(id, msg)).resolves.toEqual({ text: 'Answer' });
  expect(dialogs).toEqual(['List threads', 'Read thread', 'Send', 'Send']);
  expect(start).toHaveBeenCalledWith(['sample']);
  expect(calls.filter(c => c.method === 'turn/start').map(c => c.params)).toEqual(['Hello', 'Again'].map(text => ({
    threadId: id, approvalPolicy: 'on-request', approvalsReviewer: 'user', sandboxPolicy: { type: 'readOnly', networkAccess: false },
    input: [{ type: 'text', text, text_elements: [] }],
  })));
});

it.each(['List threads', 'Read thread', 'Send'])('refuses %s when native consent is declined', async blocked => {
  const { host, link, calls } = fixture({ confirm: d => d.button !== blocked });
  await expect(link().then(() => host.send(id, 'No'))).rejects.toMatchObject({ code: 'ECANCELLED' });
  expect(calls.some(c => c.method === 'thread/resume')).toBe(false);
  if (blocked === 'List threads') expect(calls).toHaveLength(0);
});

it('unlinks just the chosen thread and revokes all permissions on disconnect', async () => {
  const { host, link, dialogs } = fixture();
  await link();
  await host.read(other);
  host.close(id);
  await expect(host.read(id)).rejects.toMatchObject({ code: 'ESELECT' });
  await host.read(other);
  host.close();
  await expect(host.read(other)).rejects.toMatchObject({ code: 'ESELECT' });
  await link();
  expect(dialogs).toEqual(['List threads', 'Read thread', 'Read thread', 'List threads', 'Read thread']);
});

it('stops while a native prompt is open, even before the dialog resolves', async () => {
  const { host, link, calls } = fixture({ confirm: d => d.button === 'Send' ? new Promise(() => {}) : true });
  await link();
  const sending = host.send(id, 'No');
  expect(host.stop(id)).toBe(true);
  await expect(sending).rejects.toMatchObject({ code: 'ESTOPPED' });
  expect(calls.some(c => c.method === 'thread/resume')).toBe(false);
});

it('interrupts only its own active turn and refuses concurrent work', async () => {
  const { host, link, state, calls } = fixture();
  await link();
  state.wait = true;
  const sending = host.send(id, 'Wait');
  await vi.waitFor(() => expect(calls.at(-1)?.method).toBe('turn/start'));
  await expect(host.read(other)).rejects.toMatchObject({ code: 'EBUSY' });
  expect(host.stop(other)).toBe(false);
  expect(host.stop(id)).toBe(true);
  await expect(sending).rejects.toMatchObject({ code: 'ESTOPPED' });
  expect(calls.at(-1)).toEqual({ method: 'turn/interrupt', params: { threadId: id, turnId: 'turn1' } });
});

it('requires an authenticated CLI and revokes prior access when it signs out', async () => {
  const { host, state, link, revoked } = fixture();
  await link();
  state.account = null;
  await expect(host.read(id)).rejects.toMatchObject({ code: 'EACCOUNT' });
  expect(revoked).toHaveBeenCalledOnce();
  await expect(host.send(id, 'Stale')).rejects.toMatchObject({ code: 'ESELECT' });
  await expect(host.list()).rejects.toMatchObject({ code: 'ESIGNIN' });
});

it.each([
  ['Codex account changed', { account: { type: 'chatgpt', email: 'new' } }, 'EACCOUNT'],
  ['MCP still enabled', { keepTools: true }, 'EPERMISSION'],
  ['workspace writable', { sandbox: { type: 'workspaceWrite' } }, 'EPERMISSION'],
  ['sandbox network access', { sandbox: { type: 'readOnly', networkAccess: true } }, 'EPERMISSION'],
  ['active thread', { status: { type: 'active' } }, 'EBUSY'],
])('does not start a turn when %s', async (_, params, code) => {
  const { host, link, state, calls } = fixture();
  await link();
  Object.assign(state, params);
  await expect(host.send(id, 'Blocked')).rejects.toMatchObject({ code });
  expect(calls.some(c => c.method === 'turn/start')).toBe(false);
});

it.each([null, 'commandExecution', 'fileChange', 'mcpToolCall'])('blocks a tool request or unexpected execution (%s)', async tool => {
  const { host, link, state, calls } = fixture();
  await link();
  state.tool = tool;
  state.approval = true;
  await expect(host.send(id, 'Blocked')).rejects.toMatchObject({ code: 'EPERMISSION' });
  expect(calls.at(-1).method).toBe('turn/interrupt');
});

it.each(['bad','error','stall'])('closes on a %s response without disclosing private output', async fault => {
  const { host, state, children } = fixture({ timeout: { rpc: 100, turn: 250 } });
  state[fault] = true;
  const e = await host.list().catch(e => e);
  expect(e.code).toBe(fault === 'stall' ? 'ETIMEDOUT' : 'ECODEX');
  expect(e.message).not.toContain(secret);
  expect(children[0].kill).toHaveBeenCalledOnce();
});
