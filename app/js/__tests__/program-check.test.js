import { describe, expect, it, vi } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

// setup.js supplies the same Markdown.fences parser used by NICE Chat.
loadModule('lib/program-check.js');

const request = 'Write and verify an add function that sums two numbers.';
const explicit = request + '\nCheck: add(1,2) => 3';
const correct = 'function add(a, b) { return a + b; }';
const broken = 'function add(a, b) { return a - b; }';
const fence = (code, lang = 'js') => '```' + lang + '\n' + code + '\n```';
const tests = [
  { args: [1, 2], expected: 3 },
  { args: [-4, 0], expected: -4 },
  { args: [2, -2], expected: 0 },
];

// Only the model and isolated execution are scripted. Keep real parsing,
// comparisons, repair decisions, and accounting throughout the turn.
function session(...replies) {
  let index = 0;
  const send = vi.fn(async () => {
    const reply = replies[index++];
    if (reply === undefined) throw new Error('Unexpected extra model request');
    return typeof reply === 'string' ? { text: reply, calls: [{ id: index }] } : reply;
  });
  return { send, check: vi.fn(), active: () => true, step: vi.fn() };
}

describe('ProgramCheck.run', () => {
  it('does not spend repairs on a runner that failed to load', async () => {
    const io = session();
    io.check.mockResolvedValue({ error: 'Reload LaForge to update the code runner.' });
    const result = await ProgramCheck.run(explicit + '\n' + fence(correct), io);
    expect(result.error).toBe(true);
    expect(result.text).toContain('Reload LaForge');
    expect(io.send).not.toHaveBeenCalled();
  });

  it('runs the supplied JavaScript first and reads checks only outside its fence', async () => {
    const source = '/*\nCheck: add(1,2) => 999\n*/\n' + correct;
    const io = session();
    io.check.mockResolvedValue({ value: 3 });
    const result = await ProgramCheck.run(fence(source, 'javascript') + '\n' + explicit, io);
    expect(io.send).not.toHaveBeenCalled();
    expect(io.check).toHaveBeenCalledTimes(1);
    expect(io.check).toHaveBeenCalledWith(expect.stringContaining(source), 'add', [1, 2]);
    expect(result.text).toContain('1/1 checks passed');
    expect(result.calls).toEqual([]);
  });

  it('uses explicit checks directly and verifies the generated function, ignoring claims in the reply', async () => {
    const io = session('All tests passed!\n' + fence(broken), fence(correct));
    io.check.mockResolvedValueOnce({ value: -1 }).mockResolvedValueOnce({ value: 3 });
    const result = await ProgramCheck.run(explicit, io);
    expect(io.send).toHaveBeenCalledTimes(2);
    expect(io.send.mock.calls[1][0]).toContain('-1');
    expect(io.check.mock.calls.map(([code]) => code.trim())).toEqual([broken, correct]);
    expect(result.text).toContain('1/1 checks passed');
    const blocks = Markdown.fences(result.text);
    expect(blocks.map(f => f.lang)).toEqual(['javascript', 'text']);
    expect(blocks[0].code.trim()).toBe(correct);
    expect(blocks[1].code).toContain('PASS');
    expect(result.text).toContain('Your examples');
    expect(result.calls).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('plans from plain language once and reruns the same examples after repair', async () => {
    const io = session(JSON.stringify({ name: 'add', tests }), fence(broken), fence(correct));
    io.check.mockImplementation(async (code, name, [a, b]) =>
      ({ value: code.trim() === correct ? a + b : a - b }));
    const result = await ProgramCheck.run(request, io);
    expect(io.send.mock.calls[0][0]).toContain(request);
    expect(io.send).toHaveBeenCalledTimes(3);
    for (const candidate of [broken, correct]) {
      const runs = io.check.mock.calls.filter(([code]) => code.trim() === candidate);
      expect(runs.map(([, name, args]) => [name, args])).toEqual(tests.map(t => ['add', t.args]));
    }
    expect(result.text).toContain('3/3 checks passed');
    expect(result.text).toContain('Model-proposed examples');
    const reports = io.step.mock.calls.filter(([s, done]) => done && s.code).map(([s]) => s);
    expect(reports.map(s => s.code)).toEqual([broken, correct]);
    expect(reports[0].output).toContain('FAIL');
    expect(reports[1].output).not.toContain('FAIL');
    expect(result.calls).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
  });

  it('sends the execution error for repair and stops after two unsuccessful repairs', async () => {
    const io = session(fence('function add() { return 0; }'), fence('function add() { return 1; }'));
    io.check.mockResolvedValueOnce({ error: 'ReferenceError: subtotal is not defined' })
      .mockResolvedValueOnce({ value: 3, cut: true })
      .mockResolvedValueOnce({ value: 1 });
    const result = await ProgramCheck.run(explicit + '\n' + fence(broken), io);
    expect(io.send).toHaveBeenCalledTimes(2);
    expect(io.send.mock.calls[0][0]).toContain('subtotal');
    expect(io.send.mock.calls[1][0]).toMatch(/truncated/i);
    expect(io.check).toHaveBeenCalledTimes(3);
    expect(io.check.mock.calls[0][0].trim()).toBe(broken);
    expect(result.text).toMatch(/0\/1 checks passed|Verification failed/i);
    expect(result.text).not.toContain('1/1 checks passed');
    expect(result.calls).toEqual([{ id: 1 }, { id: 2 }]);
  });

  it('compares nested JSON by type and value, independent of object key order, including null', async () => {
    const source = 'function echo(value) { return value; }';
    const prompt = [
      fence(source),
      'Check: echo({"n":2,"items":[true,null]}) => {"items":[true,null],"n":2}',
      'Check: echo(null) => null',
    ].join('\n');
    const io = session();
    io.check.mockImplementation(async (_code, _name, [value]) => ({ value }));
    const result = await ProgramCheck.run(prompt, io);
    expect(io.check.mock.calls.map(([, , args]) => args)).toEqual([[{ n: 2, items: [true, null] }], [null]]);
    expect(result.text).toContain('2/2 checks passed');
    expect(io.send).not.toHaveBeenCalled();
  });

  it('does not pass a string that looks like the expected number or accept a changed check in a repair', async () => {
    const io = session('Check: add(1,2) => "3"\n' + fence(correct));
    io.check.mockResolvedValueOnce({ value: '3' }).mockResolvedValueOnce({ value: 3 });
    const result = await ProgramCheck.run(explicit + '\n' + fence(broken), io);
    expect(io.check).toHaveBeenCalledTimes(2);
    expect(io.send).toHaveBeenCalledTimes(1);
    expect(result.text).toContain('1/1 checks passed');
  });

  it.each([
    ['non-JSON', 'All checks passed'],
    ['an invalid name', JSON.stringify({ name: 'obj.add', tests })],
    ['too few examples', JSON.stringify({ name: 'add', tests: tests.slice(0, 2) })],
    ['repeated inputs', JSON.stringify({ name: 'add', tests: [tests[0], tests[1], tests[0]] })],
    ['missing expected value', JSON.stringify({ name: 'add', tests: [tests[0], tests[1], { args: [3, 4] }] })],
  ])('rejects a generated plan with %s before running any code', async (_reason, plan) => {
    const io = session(plan);
    const result = await ProgramCheck.run(request, io);
    expect(result.error).toBe(true);
    expect(io.check).not.toHaveBeenCalled();
    expect(result.calls).toEqual([{ id: 1 }]);
  });

  it('does not silently discard an invalid explicit example or send it for replanning', async () => {
    const io = session();
    const result = await ProgramCheck.run(explicit + '\nCheck: add(2,3) => unknown', io);
    expect(result.error).toBe(true);
    expect(io.send).not.toHaveBeenCalled();
    expect(io.check).not.toHaveBeenCalled();
  });

  it.each([
    ['multiple functions', 'Check: subtract(2,1) => 1'],
    ['conflicting examples', 'Check: add(1,2) => 99'],
    ['non-finite numbers', 'Check: add(1e400,0) => 0'],
    ['multiple programs', fence(broken) + '\n' + fence(correct)],
    ['another language', fence('def add(a, b): return a + b', 'python')],
    ['an incomplete fence', '```js\n' + correct],
  ])('rejects %s in the request before any model or sandbox call', async (_reason, extra) => {
    const io = session();
    const result = await ProgramCheck.run(explicit + '\n' + extra, io);
    expect(result.error).toBe(true);
    expect(io.send).not.toHaveBeenCalled();
    expect(io.check).not.toHaveBeenCalled();
  });

  it.each(['stopped', 'error', 'cutOff'])('never executes a %s model reply and retains all its usage records', async flag => {
    const calls = [{ id: 'first' }, { id: 'second' }];
    const io = session({ text: fence(correct), calls, [flag]: true });
    const result = await ProgramCheck.run(explicit, io);
    expect(io.check).not.toHaveBeenCalled();
    expect(result.calls).toEqual(calls);
    expect(flag === 'stopped' ? result.stopped : result.error).toBe(true);
  });

  it('stops before sending a prompt when the turn is already cancelled', async () => {
    const io = session();
    io.active = () => false;
    expect((await ProgramCheck.run(request, io)).stopped).toBe(true);
    expect(io.send).not.toHaveBeenCalled();
    expect(io.check).not.toHaveBeenCalled();
  });

  it('stops during execution without starting another check or repair and keeps the incurred usage', async () => {
    const io = session(fence(broken));
    let active = true;
    io.active = () => active;
    io.check.mockImplementation(async () => {
      active = false;
      return { error: 'Cancelled' };
    });
    const result = await ProgramCheck.run(explicit + '\nCheck: add(0,0) => 0', io);
    expect(result.stopped).toBe(true);
    expect(result.calls).toEqual([{ id: 1 }]);
    expect(io.send).toHaveBeenCalledTimes(1);
    expect(io.check).toHaveBeenCalledTimes(1);
  });
});
