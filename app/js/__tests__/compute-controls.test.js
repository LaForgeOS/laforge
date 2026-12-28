import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

for (const name of ['compute-controls', 'program-check', 'app-check']) loadModule('lib/' + name + '.js');

const { setModes, localMode, buildMode, localLimit, buildLimit, localQueue, buildQueue } = ComputeControls;
const synced = () => window.dispatchEvent(new StorageEvent('storage', { key: Utils.KEYS.compute }));
const gate = () => Promise.withResolvers();
const program = 'Check: square(3) => 9\n~~~js\nfunction square(n) { return n * n; }\n~~~';
const turn = () => ({
  active: () => true, step: vi.fn(), send: vi.fn(), check: vi.fn(async () => ({ value: 9 })),
});

beforeEach(() => setModes({ local: 'auto', build: 'auto' }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  for (const q of [localQueue, buildQueue]) {
    expect(q.running()).toBe(0);
    expect(q.waiting()).toBe(0);
  }
});

describe('Device compute settings', () => {
  it('keeps the two choices independent and persists only the modes', () => {
    expect([localLimit(), buildLimit()]).toEqual([2, 2]);
    const changed = vi.fn();
    document.addEventListener('nc-compute-change', changed);
    try {
      expect(setModes({ build: 'eco' })).toBe(true);
      expect(setModes({ local: 'performance', other: 'ignored' })).toBe(true);
      expect(setModes({ build: 'eco' })).toBe(true);
      expect([localLimit(), buildLimit()]).toEqual([3, 1]);
      expect(changed).toHaveBeenCalledTimes(2);
      expect(JSON.parse(localStorage.getItem(Utils.KEYS.compute))).toEqual({ local: 'performance', build: 'eco' });
    } finally { document.removeEventListener('nc-compute-change', changed); }
  });

  it('responds to another tab and rejects invalid or missing modes', () => {
    localStorage.setItem(Utils.KEYS.compute, '{"local":"eco","build":999}');
    synced();
    expect([localMode(), buildMode()]).toEqual(['eco', 'auto']);
    localStorage.setItem(Utils.KEYS.compute, '{');
    synced();
    expect(localMode()).toBe('auto');
    setModes({ build: 'performance' });
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage'));
    expect(buildMode()).toBe('auto');
  });

  it('works in memory if saving is blocked and reports the failed write', () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw Error('Quota exceeded'); });
    expect(setModes({ local: 'eco' })).toBe(false);
    expect(setModes({ build: 'performance' })).toBe(false);
    expect([localLimit(), buildLimit()]).toEqual([1, 3]);
  });
});

describe('Compute queues', () => {
  it('starts waiting builds in order when the limit rises and finishes active work as it drops', async () => {
    const order = [];
    const waits = Array.from({ length: 5 }, gate);
    const runs = waits.map((g, i) => buildQueue.submit({}, () => {
      order.push(i);
      return g.promise;
    }));
    expect(order).toEqual([0, 1]);
    expect(buildQueue.waiting()).toBe(3);
    localStorage.setItem(Utils.KEYS.compute, '{"build":"performance"}');
    synced();
    expect(order).toEqual([0, 1, 2]);
    setModes({ build: 'eco' });
    waits[1].resolve();
    waits[0].resolve();
    await Promise.all(runs.slice(0, 2));
    expect(order).toEqual([0, 1, 2]);
    waits[2].resolve();
    await runs[2];
    expect(order).toEqual([0, 1, 2, 3]);
    waits[3].reject(new Error('failed'));
    await expect(runs[3]).rejects.toThrow('failed');
    expect(order).toEqual([0, 1, 2, 3, 4]);
    waits[4].resolve('done');
    await expect(runs[4]).resolves.toBe('done');
  });

  it('lets a local request run inside a build and removes a stopped request without contacting the server', async () => {
    vi.useFakeTimers();
    setModes({ local: 'eco', build: 'eco' });
    const g = gate();
    const build = buildQueue.submit({}, () => localQueue.submit({}, () => g.promise));
    expect([buildQueue.running(), localQueue.running()]).toEqual([1, 1]);
    let active = true;
    const send = vi.fn();
    const waiting = localQueue.submit({ active: () => active }, send);
    active = false;
    vi.advanceTimersByTime(200);
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect(localQueue.waiting()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    g.resolve();
    await build;
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps all checks and the repair in one slot before starting an app in another chat', async () => {
    setModes({ build: 'eco' });
    const g = gate(), waiting = gate(), a = turn(), b = turn();
    a.check.mockResolvedValueOnce({ value: 0 });
    a.send.mockImplementation(() => { waiting.resolve(); return g.promise; });
    b.send.mockResolvedValue({ error: true, text: 'Unavailable.' });
    const first = ProgramCheck.run(program, a);
    await waiting.promise;
    const other = AppCheck.run('Build a notebook.', b);
    expect(b.step).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('Queued') }), false);
    expect(b.send).not.toHaveBeenCalled();
    g.resolve({ text: 'function square(n) { return n * n; }', calls: [{ id: 1 }] });
    const [corrected, failed] = await Promise.all([first, other]);
    expect(corrected.calls).toEqual([{ id: 1 }]);
    expect(corrected.text).toContain('1/1 checks passed');
    expect(a.check).toHaveBeenCalledTimes(2);
    expect(a.check.mock.invocationCallOrder[1]).toBeLessThan(b.send.mock.invocationCallOrder[0]);
    expect(failed.error).toBe(true);
  });

  it('removes queued chats and rechecks on abort without running code, sending prompts or approving files', async () => {
    setModes({ build: 'eco' });
    const g = gate(), a = turn(), b = turn(), stop = new AbortController();
    a.check.mockReturnValue(g.promise);
    const first = ProgramCheck.run(program, a);
    const other = ProgramCheck.run('Build a function.', { ...b, signal: stop.signal });
    const onQueue = vi.fn(), onStart = vi.fn();
    const recheck = AppCheck.recheck({}, [], {}, { active: b.active, signal: stop.signal, onQueue, onStart });
    expect(onQueue).toHaveBeenCalledOnce();
    expect(buildQueue.waiting()).toBe(2);
    stop.abort();
    await expect(other).resolves.toEqual({ stopped: true, calls: [] });
    await expect(recheck).rejects.toMatchObject({ name: 'AbortError' });
    expect(buildQueue.waiting()).toBe(0);
    g.resolve({ value: 9 });
    await first;
    expect(b.check).not.toHaveBeenCalled();
    expect(b.send).not.toHaveBeenCalled();
    expect(onStart).not.toHaveBeenCalled();
  });
});
