import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../lib/code-runner.js';

// The real frame and worker run in e2e/code-runner.spec.js. Here the
// frame can be a previous release, silent, or late to respond.
const check = (signal) => CodeRunner.check('function f(n) { return n * n; }', 'f', [3], signal);
const frame = () => document.querySelector('.nc-code-frame');
const tell = (data, source = frame().contentWindow) => window.dispatchEvent(new MessageEvent('message', { data, source }));

describe('CodeRunner frame transport', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    CodeRunner._close();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('rejects invalid requests before starting a frame', async () => {
    for (const args of [
      [' ', 'square', []],
      ['x'.repeat(100001), 'square', []],
      ['function f(){}', 'f, b', []],
      ['function f(){}', 'f', { n: 1 }],
      ['function f(){}', 'f', [1n]],
      ['function f(){}', 'f', ['x'.repeat(50001)]],
    ]) expect((await CodeRunner.check(...args)).error).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it('never sends a check to a stale frame or listens to another window', async () => {
    const result = check();
    const post = vi.spyOn(frame().contentWindow, 'postMessage');
    tell({ type: 'nice-run-ready', version: 2 }, window);
    tell({ type: 'nice-run-ready' });
    expect((await result).error).toMatch(/update/);
    expect(post).not.toHaveBeenCalled();
  });

  it('cancels exactly the named worker and ignores late or unrelated replies', async () => {
    const controller = new AbortController();
    const one = check(controller.signal);
    const two = check();
    const post = vi.spyOn(frame().contentWindow, 'postMessage').mockImplementation(() => {});
    tell({ type: 'nice-run-ready', version: 2 });
    await vi.advanceTimersByTimeAsync(0);
    const [[first], [second]] = post.mock.calls;
    expect(first).toMatchObject({ type: 'nice-run', name: 'f', args: [3] });
    expect(first).not.toHaveProperty('files');
    expect(first).not.toHaveProperty('expected');
    controller.abort();
    expect(post).toHaveBeenLastCalledWith({ type: 'nice-run-cancel', id: first.id }, '*');
    expect((await one).error).toMatch(/cancelled/);
    tell({ type: 'nice-run-result', id: first.id, value: -1 });
    tell({ type: 'nice-run-result', id: second.id, value: -2 }, window);
    tell({ type: 'nice-run-result', id: second.id, value: 9 });
    expect(await two).toEqual({ value: 9 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('recovers from a frame that never opens, and a worker that never answers', async () => {
    const pending = [check(), check()];
    await vi.advanceTimersByTimeAsync(8000);
    for (const result of await Promise.all(pending)) expect(result.error).toMatch(/did not start/);
    expect(frame()).toBeNull();
    const timedOut = check();
    const post = vi.spyOn(frame().contentWindow, 'postMessage').mockImplementation(() => {});
    tell({ type: 'nice-run-ready', version: 2 });
    await vi.advanceTimersByTimeAsync(CodeRunner.MS + 3000);
    expect((await timedOut).error).toMatch(/10 seconds/);
    expect(post).toHaveBeenLastCalledWith({ type: 'nice-run-cancel', id: post.mock.calls[0][0].id }, '*');
  });
});
