import { test, expect } from './test.js';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * CodeRunner under the site's own policies: La Forge's (_headers) on the
 * app, the code frame's own in the frame's own tag. The frame is served
 * here with no headers, as in the phone app and as laforgeos.com did until
 * its rule named the address Pages really answers on. Pinned:
 *   - code works out a figure from a CSV file it reads whole,
 *   - it can't read La Forge's storage or reach the network,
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

// Blocking service workers has Playwright touch navigator.serviceWorker in
// every frame, which throws in a frame with no origin.
test.use({ serviceWorkers: 'allow' });

test('runs code on a file in a sandbox with no storage or network', async ({ page }) => {
  test.setTimeout(60000);
  const app = policy('/app/*');
  await page.route(/\/app\/(index\.html)?(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': app } });
  });
  await page.route(/supabase\.co\//, (route) => route.abort());
  await page.goto('./#/');
  await page.waitForFunction(() => typeof CodeRunner !== 'undefined', null, { timeout: 30000 });
  const rows = ['region,sales'].concat(Array.from({ length: 5000 }, (_, i) => (i % 2 ? 'Leeds' : 'York') + ',' + (i + 1))).join('\n');
  const r = await page.evaluate(async (csv) => {
    localStorage.setItem('secret-e2e', 'x');
    const sum = await CodeRunner.run('const by = {}; for (const r of csv("sales.csv")) by[r.region] = (by[r.region] || 0) + r.sales; console.log("rows", csv("sales.csv").length); return by;', { 'sales.csv': csv });
    const reach = await CodeRunner.run('let s, n; try { s = typeof localStorage === "undefined" ? "none" : localStorage.length } catch (e) { s = "blocked" } try { await fetch("https://example.com"); n = "reached" } catch (e) { n = "blocked" } return s + " " + n + " " + typeof EventSource + " " + typeof Worker;', {});
    const loop = await CodeRunner.run('while (true) {}', {});
    const after = await CodeRunner.run('return 6 * 7', {});
    const bad = await CodeRunner.run('csv("missing.csv")', { 'a.csv': 'x' });
    const ref = await CodeRunner.run('const a = 1;\nreturn a + nope;', {});
    const ids = await CodeRunner.run('return csv("ids.csv")[0];', { 'ids.csv': 'zip,order,phone,code,price,small\n02139,9007199254740993,0612345678,12e5,-12.50,1.5e-7' });
    const euro = await CodeRunner.run('return csv("eu.csv");', { 'eu.csv': 'Name;"Preis, netto";Ort\r\nM\u00fcller;12,50;K\u00f6ln\r\n' });
    const long = await CodeRunner.run('console.log("x".repeat(30000)); console.log("after"); return 1;', {});
    return { sum, reach, loop, after, bad, ref, ids, euro, long };
  }, rows);
  expect(r.sum.output).toBe('rows 5000');
  expect(JSON.parse(r.sum.result)).toEqual({ York: 6250000, Leeds: 6252500 });
  expect(r.reach.result).toBe('none blocked undefined undefined');
  // The frame's own policy, apart from what the worker takes away: this
  // same site answers, so without the policy it would be reached.
  const frame = page.frames().find((f) => f.url().includes('/public/code-frame'));
  expect(await frame.evaluate(() => fetch(document.baseURI, { mode: 'no-cors' }).then(() => 'reached', () => 'blocked'))).toBe('blocked');
  expect(r.loop.error).toMatch(/^Stopped: the code ran past 10 seconds/);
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
