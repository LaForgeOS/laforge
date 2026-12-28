import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/compute-controls.js');

const loopback = 'byo:cdevice01:qwen:tiny';
const lan = 'byo:clocal001:local-model';
const external = 'byo:cpublic01:local-model';
const body = model => ({ model, messages: [{ role: 'user', content: 'Keep the full request.' }], max_tokens: 9000 });
const reply = { content: [{ type: 'text', text: 'Complete.' }], stop_reason: 'end_turn' };

// Only the bridge is simulated. All chat paths use the real per-window queue.
function bridge() {
  const providers = vi.fn(async () => [
    { id: 'cdevice01', custom: true, hasKey: true, base: 'http://127.0.0.1:11434/v1' },
    { id: 'clocal001', custom: true, hasKey: true, base: 'https://192.168.1.20:9090/v1' },
    { id: 'cipv60001', custom: true, hasKey: true, base: 'http://[::1]:8000/v1' },
    { id: 'cpublic01', custom: true, hasKey: true, base: 'https://localhost.example.com/v1' },
    { id: 'openai', hasKey: true },
  ]);
  const llm = {
    providers, models: vi.fn(async () => []), stop: vi.fn(),
    chat: vi.fn(async () => reply), chatStream: vi.fn(async () => reply),
  };
  window.NiceDesktop = { llm };
  return llm;
}
beforeEach(() => {
  OwnKeys._test.reset();
  ComputeControls.setModes({ local: 'eco' });
});
afterEach(() => {
  vi.useRealTimers();
  delete window.NiceDesktop;
  ComputeControls.setModes({ local: 'auto' });
  expect(ComputeControls.localQueue.waiting()).toBe(0);
  expect(ComputeControls.localQueue.running()).toBe(0);
});

describe('Local AI concurrency', () => {
  it('uses the configured endpoint, never the model name, to identify local requests', async () => {
    bridge();
    await OwnKeys.load();
    expect(OwnKeys.localLocation(loopback)).toBe('device');
    expect(OwnKeys.localLocation('byo:cipv60001:qwen')).toBe('device');
    expect(OwnKeys.localLocation(lan)).toBe('network');
    for (const id of [external, 'byo:openai:local-model', 'byo:cunknown1:qwen', 'gpt-oss-120b'])
      expect(OwnKeys.localLocation(id)).toBeNull();
  });

  it.each([['eco', 1], ['auto', 2], ['performance', 3]])('limits %s across streams and whole replies', async (local, limit) => {
    const llm = bridge();
    await OwnKeys.load();
    ComputeControls.setModes({ local });
    const started = [];
    let release;
    const gate = new Promise(done => { release = done; });
    const work = async request => { started.push(request); await gate; return reply; };
    llm.chat.mockImplementation(work);
    llm.chatStream.mockImplementation((id, request) => work(request));
    const bodies = [loopback, lan, loopback, lan].map(body);
    const tasks = bodies.map((request, i) => i % 2 ? OwnKeys.chatStream(request) : OwnKeys.chat(request));
    expect(started).toEqual(bodies.slice(0, limit));
    expect(ComputeControls.localQueue.waiting()).toBe(4 - limit);
    release();
    await Promise.all(tasks);
    expect(started).toEqual([loopback, lan, loopback, lan].map(body));
  });

  it('identifies a saved server before the model list loads and never queues external servers or keys', async () => {
    const llm = bridge();
    let release;
    llm.chat.mockImplementationOnce(() => new Promise(done => { release = done; }));
    const first = OwnKeys.chat(body(loopback));
    await vi.waitFor(() => expect(llm.chat).toHaveBeenCalledTimes(1));
    expect(ComputeControls.localQueue.running()).toBe(1);
    expect(llm.models).not.toHaveBeenCalled();
    await expect(OwnKeys.chat(body(external))).resolves.toEqual(reply);
    await expect(OwnKeys.chatStream(body('byo:openai:local-model'))).resolves.toEqual(reply);
    release(reply);
    await first;
  });

  it('stops a waiting request promptly without ever starting its stream or stopping the running one', async () => {
    vi.useFakeTimers();
    const llm = bridge();
    await OwnKeys.load();
    let release, stop = false;
    llm.chat.mockImplementationOnce(() => new Promise(done => { release = done; }));
    const first = OwnKeys.chat(body(loopback));
    const next = OwnKeys.chatStream(body(lan), { shouldStop: () => stop });
    expect(ComputeControls.localQueue.waiting()).toBe(1);
    stop = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(ComputeControls.localQueue.waiting()).toBe(0);
    await expect(next).resolves.toMatchObject({ stopped: true, content: [], model: lan });
    release(reply);
    await first;
    expect(llm.stop).not.toHaveBeenCalled();
    expect(llm.chatStream).not.toHaveBeenCalled();
  });

  it('keeps the active stream in its slot until the desktop host confirms cancellation', async () => {
    vi.useFakeTimers();
    const llm = bridge();
    await OwnKeys.load();
    let stop = false, finish;
    llm.chatStream.mockImplementationOnce((id, request, piece) => new Promise((_, reject) => {
      piece('Partial');
      finish = () => reject({ code: 'ESTOPPED' });
    }));
    const first = OwnKeys.chatStream(body(loopback), { shouldStop: () => stop });
    const next = OwnKeys.chat(body(lan));
    stop = true;
    await vi.advanceTimersByTimeAsync(250);
    expect(llm.stop).toHaveBeenCalledWith(llm.chatStream.mock.calls[0][0]);
    expect(llm.chat).not.toHaveBeenCalled();
    finish();
    await expect(first).resolves.toMatchObject({ stopped: true, content: [{ text: 'Partial' }] });
    await expect(next).resolves.toEqual(reply);
    expect(llm.chat).toHaveBeenCalledTimes(1);
  });

  it('queues the older desktop bridge too and releases a slot on failure', async () => {
    const llm = bridge();
    delete llm.chatStream;
    await OwnKeys.load();
    let fail;
    llm.chat.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const first = OwnKeys.chatStream(body(lan));
    const agent = { name: 'NICE', config: { llm_engine: loopback, system_prompt: 'Be brief.' } };
    const next = AgentExecutor.converse(agent, { tools: [] }).send('hi');
    await vi.waitFor(() => expect(ComputeControls.localQueue.waiting()).toBe(1));
    expect(llm.chat).toHaveBeenCalledTimes(1);
    fail(new Error('Server disconnected.'));
    await expect(first).rejects.toThrow('Server disconnected.');
    await expect(next).resolves.toMatchObject({ text: 'Complete.' });
    expect(llm.chat.mock.calls[1][0].model).toBe(loopback);
  });
});
