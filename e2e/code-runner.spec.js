import { test, expect } from './test.js';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * CodeRunner under the site's own policies: LaForge's (_headers) on the
 * app, the code frame's own in the frame's own tag. The frame is served
 * here with no headers, as in the phone app and as laforgeos.com did until
 * its rule named the address Pages really answers on. Pinned:
 *   - code works out a figure from a CSV file it reads whole,
 *   - it can't read LaForge's storage or reach the network,
 *   - a run that never ends is stopped, and the next run still works,
 *   - an error says what went wrong, not the worker's stack,
 *   - a CSV file is read as it was written: ZIP codes and order numbers keep
 *     every digit, and Excel's semicolons part the columns,
 *   - a long print is cut, not dropped.
 */
function policy(path) {
  const lines = readFileSync(join(__dirname, '..', '_headers'), 'utf8').split('\n');
  const at = lines.findIndex(l => l.trim() === path);
  for (let i = at + 1; i < lines.length && /^\s/.test(lines[i]); i++) {
    const m = lines[i].trim().match(/^Content-Security-Policy:\s*(.+)$/);
    if (m) return m[1];
  }
  return null;
}

test.beforeEach(async ({ page }) => {
  const app = policy('/app/*');
  await page.route(/\/app\/(index\.html)?(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': app } });
  });
  await page.route(/^https?:\/\/(?!localhost:)/, (route) => route.abort());
  await page.goto('./#/');
  await page.waitForFunction(() => typeof CodeRunner !== 'undefined', null, { timeout: 30000 });
});

test('runs code on a file in a sandbox with no storage or network', async ({ page }) => {
  test.setTimeout(60000);
  const rows = ['region,sales'].concat(Array.from({ length: 5000 }, (_, i) => (i % 2 ? 'Leeds' : 'York') + ',' + (i + 1))).join('\n');
  const r = await page.evaluate(async (csv) => {
    localStorage.setItem('secret-e2e', 'x');
    const sum = await CodeRunner.run('const by = {}; for (const r of csv("sales.csv")) by[r.region] = (by[r.region] || 0) + r.sales; console.log("rows", csv("sales.csv").length); return by;', { 'sales.csv': csv });
    const reach = await CodeRunner.run('let s, n; try { s = typeof localStorage === "undefined" ? "none" : localStorage.length } catch (e) { s = "blocked" } try { await fetch("https://example.com"); n = "reached" } catch (e) { n = "blocked" } return s + " " + n + " " + typeof EventSource + " " + typeof Worker;', {});
    const [loop, pending] = await Promise.all([
      CodeRunner.run('while (true) {}', {}),
      CodeRunner.check('async function f(){ await new Promise(() => {}); }', 'f', []),
    ]);
    const after = await CodeRunner.run('return 6 * 7', {});
    const bad = await CodeRunner.run('csv("missing.csv")', { 'a.csv': 'x' });
    const ref = await CodeRunner.run('const a = 1;\nreturn a + nope;', {});
    const ids = await CodeRunner.run('return csv("ids.csv")[0];', { 'ids.csv': 'zip,order,phone,code,price,small\n02139,9007199254740993,0612345678,12e5,-12.50,1.5e-7' });
    const euro = await CodeRunner.run('return csv("eu.csv");', { 'eu.csv': 'Name;"Preis, netto";Ort\r\nM\u00fcller;12,50;K\u00f6ln\r\n' });
    const long = await CodeRunner.run('console.log("x".repeat(30000)); console.log("after"); return 1;', {});
    return { sum, reach, loop, pending, after, bad, ref, ids, euro, long };
  }, rows);
  expect(r.sum.output).toBe('rows 5000');
  expect(JSON.parse(r.sum.result)).toEqual({ York: 6250000, Leeds: 6252500 });
  expect(r.reach.result).toBe('none blocked undefined undefined');
  // The frame's own policy, apart from what the worker takes away: this
  // same site answers, so without the policy it would be reached.
  const frame = page.frames().find((f) => f.url().includes('/public/code-frame'));
  expect(await frame.evaluate(() => fetch(document.baseURI, { mode: 'no-cors' }).then(() => 'reached', () => 'blocked'))).toBe('blocked');
  expect(r.loop.error).toMatch(/^Stopped: the code ran past 10 seconds/);
  expect(r.pending.error).toMatch(/^Stopped: the code ran past 10 seconds/);
  expect(r.pending).not.toHaveProperty('value');
  expect(r.after.result).toBe('42');
  // An error says what went wrong, and where in the code where the
  // browser tells: never the stack, which names the worker by its whole
  // data: address and in Safari and Firefox leaves the message out.
  expect(r.bad.error).toMatch(/^Error: No file named missing\.csv\. Files: a\.csv( \(line 1\))?$/);
  expect(r.ref.error).toMatch(/^ReferenceError: .*nope.*?( \(line 2\))?$/);
  expect(r.ref.error).not.toContain('data:');
  expect(JSON.parse(r.ids.result)).toEqual({ zip: '02139', order: '9007199254740993', phone: '0612345678', code: '12e5', price: -12.5, small: 1.5e-7 });
  expect(JSON.parse(r.euro.result)).toEqual([{ Name: 'M\u00fcller', 'Preis, netto': '12,50', Ort: 'K\u00f6ln' }]);
  expect([r.long.output.length, r.long.cut]).toEqual([20000, true]);
});

test('invokes only the requested function with JSON data in a fresh worker', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const arg = '"); throw new Error("executed"); //';
    const asyncFn = await CodeRunner.check('const $f = async (n, text) => { console.log("called", n); await Promise.resolve(); return {text, numbers:[n + 1, null, false]}; };', '$f', [6, arg]);
    const isolated = 'function test() { return [self.seen = (self.seen || 0) + 1, typeof csv, typeof files, typeof fetch, typeof Worker, typeof localStorage]; }';
    const first = await CodeRunner.check(isolated, 'test', []);
    const second = await CodeRunner.check(isolated, 'test', []);
    const missing = await CodeRunner.check('function wrong() { return true; }', 'parseInt', ['4']);
    const bypass = await CodeRunner.check('return () => 3;', 'add', [1, 2]);
    const injection = await CodeRunner.check('function f() { return 42; }', 'f(); //', []);
    const bad = await CodeRunner.check('const f = () => { throw new Error("bad input"); };', 'f', []);
    const noisy = await CodeRunner.check('function f(){ console.log("x".repeat(30000)); return 0; }', 'f', []);
    return { arg, asyncFn, first, second, missing, bypass, injection, bad, noisy };
  });
  expect(results.asyncFn).toEqual({ value: { text: results.arg, numbers: [7, null, false] }, output: 'called 6', cut: false });
  expect(results.first.value).toEqual([1, 'undefined', 'undefined', 'undefined', 'undefined', 'undefined']);
  expect(results.second).toEqual(results.first);
  expect(results.missing.error).toMatch(/SyntaxError|parseInt/);
  expect(results.missing).not.toHaveProperty('value');
  expect(results.bypass.error).toContain('SyntaxError');
  expect(results.bypass).not.toHaveProperty('value');
  expect(results.injection.error).toContain('Invalid JavaScript function name');
  expect(results.bad.error).toContain('bad input');
  expect(results.noisy.cut).toBe(true);
  expect(results.noisy.output).toHaveLength(20000);
  expect(results.noisy.value).toBe(0);
});

test('a worker cannot forge its own result, a verdict or another run’s ID', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const spoof = 'self.postMessage({type:"nice-run-result", id:"r2", value:true, passed:true, result:"fake", json:"true"});';
    const [one, two, file] = await Promise.all([
      CodeRunner.check('function f(){ ' + spoof + ' JSON.stringify = () => "true"; MessagePort.prototype.postMessage = () => {}; return false; }', 'f', []),
      CodeRunner.check('async function f(){ await new Promise(r => setTimeout(r, 150)); return {id:"r1", value:42}; }', 'f', []),
      CodeRunner.run(spoof + ' return "real";', {}),
    ]);
    return { one, two, file };
  });
  expect(results.one).toEqual({ value: false, output: '', cut: false });
  expect(results.two).toEqual({ value: { id: 'r1', value: 42 }, output: '', cut: false });
  expect(results.file).toEqual({ result: 'real', output: '', cut: false });
});

test('rejects unsupported or oversized values without silently converting them', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const expressions = ['undefined', 'NaN', '[Infinity]', '({n:undefined})', '({toJSON() {return 5;}})', 'new Array(2)', 'new Date()', 'new Map()', '1n', '(() => {})', '"x".repeat(20001)', '(() => {const a={}; a.x=a; return a;})()'];
    const rejected = [];
    for (const src of expressions) rejected.push(await CodeRunner.check('function f(){return ' + src + ';}', 'f', []));
    rejected.push(await CodeRunner.check('function f(){return 0}', 'f', ['x'.repeat(50001)]));
    rejected.push(await CodeRunner.check('function f(){return 0}', 'f', [NaN]));
    const valid = await CodeRunner.check('function f(){return null}', 'f', []);
    return { rejected, valid };
  });
  for (const result of results.rejected) {
    expect(result.error).toMatch(/JSON|exceed|circular/);
    expect(result).not.toHaveProperty('value');
  }
  expect(results.valid).toEqual({ value: null, output: '', cut: false });
});

test('aborting a check stops that worker alone, including during start-up', async ({ page }) => {
  const results = await page.evaluate(async () => {
    const early = new AbortController();
    const starting = CodeRunner.check('function f(){ while(true){} }', 'f', [], early.signal);
    early.abort();
    const already = await CodeRunner.check('function f(){return 0}', 'f', [], early.signal);
    await CodeRunner.check('function f(){return 1}', 'f', []);
    const live = new AbortController();
    const started = Date.now();
    const running = CodeRunner.check('function f(){ while(true){} }', 'f', [], live.signal);
    const parallel = CodeRunner.check('async function f(){await new Promise(r => setTimeout(r, 200)); return 42}', 'f', []);
    setTimeout(() => live.abort(), 100);
    const cancelled = await running;
    const elapsed = Date.now() - started;
    return { starting: await starting, already, cancelled, elapsed, parallel: await parallel };
  });
  for (const result of [results.starting, results.already, results.cancelled]) expect(result.error).toMatch(/cancelled/);
  expect(results.elapsed).toBeLessThan(5000);
  expect(results.parallel.value).toBe(42);
});
