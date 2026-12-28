import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname, join } from 'path';
import { fileURLToPath } from 'url';

// The frames that run what a model wrote carry their policy in a tag of
// their own, so it holds wherever they are served: the phone app sends no
// headers, and Pages answers /public/code-frame.html from
// /public/code-frame, which a rule for the first doesn't cover. That is how
// the code frame came to run with its network open.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const headers = readFileSync(join(ROOT, '_headers'), 'utf8').split('\n');

function headerPolicy(path) {
  const at = headers.findIndex((l) => l.trim() === path);
  if (at < 0) return null;
  for (let i = at + 1; i < headers.length && /^\s/.test(headers[i]); i++) {
    const m = headers[i].trim().match(/^Content-Security-Policy:\s*(.+)$/);
    if (m) return m[1];
  }
  return null;
}

describe.each(['code-frame', 'artifact-frame', 'app-frame', 'app-audit'])('public/%s.html', (name) => {
  const html = readFileSync(join(ROOT, 'public', name + '.html'), 'utf8');
  const tag = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);

  it('states its policy before anything in it can run or load', () => {
    expect(tag).toBeTruthy();
    const before = html.slice(0, tag.index);
    expect(before).not.toMatch(/<(script|style|link|base|img|iframe)\b/i);
  });

  it('is sent the same policy at both addresses Pages answers on', () => {
    expect(headerPolicy(`/public/${name}`)).toBe(tag[1]);
    expect(headerPolicy(`/public/${name}.html`)).toBe(tag[1]);
  });

  it('refuses everything it does not name', () => {
    expect(tag[1]).toContain("default-src 'none'");
    expect(tag[1]).toContain("base-uri 'none'");
    expect(tag[1]).toContain("form-action 'none'");
  });
});

it('confines app scripts and SQLite to local data workers with no network', () => {
  const policy = headerPolicy('/public/app-frame');
  expect(policy).toContain("connect-src 'none'");
  expect(policy).toContain("worker-src data:");
  expect(policy).toContain("'wasm-unsafe-eval'");
  expect(policy).not.toMatch(/https?:|'self'|'unsafe-eval'/);
});

// Safari, and a phone's web view, run the frame on LaForge's own thread: a
// loop in the page that never ended held the whole app, Close with it.
describe('public/artifact-frame.html, a loop that never ends', () => {
  const script = readFileSync(join(ROOT, 'public', 'artifact-frame.html'), 'utf8').match(/<script>([\s\S]*?)<\/script\b[^>]*>/i)[1];
  // The frame's own script on a window and a clock of ours, which moves on
  // a tenth of a second each time it is read.
  function frame() {
    let now = 1000;
    const timers = [], told = [];
    const win = { addEventListener() {}, setTimeout: (fn) => { timers.push(fn); }, parent: { postMessage: (m) => { told.push(m.type); } }, alert: () => { now += 60000; } };
    const { watched, watchedPage } = new Function('window', 'Date', script + '; return { watched, watchedPage };')(win, { now: () => (now += 100) });
    const run = (code) => new Function('window', '__turn', 'alert', 'let out;' + code + '\n;return out;')(win, win.__turn, win.alert);
    return { watched, watchedPage, run, told, rest: () => { timers.splice(0).forEach(fn => fn()); } };
  }

  it('is stopped, and the chat is told once', () => {
    for (const code of [
      'while (true) {}', 'while(1);', 'for (;;) {}', 'for (let i = 0; i < 9; i--);', 'do { out = 1 } while (true)',
      'const a = [1]; for (const x of a) { a.push(x); }',
      'const f = () => `${[1].map(x => { while (x) x++; })}`; f();',
      'class A { go() { if (1) for (let i = 1, k = {}; i; i++) k = (i, i); } } new A().go();',
    ]) {
      const f = frame();
      expect(() => f.run(f.watched(code)), code).toThrow('ran for more than 5 seconds');
      // It tries again in its next turn, and is stopped sooner.
      f.rest();
      expect(() => f.run(f.watched(code)), code).toThrow('ran for more than 5 seconds');
      expect(f.told.filter(t => t !== 'nice-artifact-ready')).toEqual(['nice-artifact-stopped']);
    }
  });

  it('is told from a page that only does a lot, or waits for an answer', () => {
    const f = frame();
    for (let i = 0; i < 200; i++) { f.run(f.watched('for (let i = 0; i < 9999; i++);')); f.rest(); }
    f.run(f.watched('for (let i = 0; i < 99; i++) { for (let k = 0; k < 256; k++); alert("Your turn"); }'));
    expect(f.told).toEqual(['nice-artifact-ready']);
  });

  it('leaves everything else in a page as it was written', () => {
    const f = frame();
    const same = [
      'let n = 0; while (n < 5) n++; out = n;',
      'let n = 0; do n++; while (n < 5) out = n;',
      'let s = ""; for (let i = 0, a = [3, 4]; i < a.length; i++) s += a[i]; out = s;',
      'let n = 0; for ( ; ; ) { if (++n > 9) break; } out = n;',
      'let s = ""; for (const k of ["a", "b"]) { s += k } for (const k in { c: 1 }) s += k; out = s;',
      'let s = ""; outer: for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { if (j == 1) continue outer; s += i + "" + j; } out = s;',
      'if (true) for (let i = 0; i < 2; i++) out = i; else while (false);',
      "out = 'while (x) for (a; b; c)' + \"while (\" + `for (;;) ${[1, 2].map(x => { while (x > 1) x--; return `while (${x})`; })} while (`;",
      'let i = 4; out = "a/while (x)/".replace(/[/]while \\(x\\)/g, "\'") + i++ / 2 / 1; // while (true)',
      'const o = { while: 1, for: 2 }; out = o.while + o.for; /* while ( */',
      'const o = { for(a) { return a } }; out = o.for(3);',
    ];
    for (const code of same) expect(f.run(f.watched(code)), code).toBe(f.run(code));
    // Written wrong, it is left for the browser to say so.
    expect(f.watched('while (true {')).toBe('while (true {');
  });

  it('is looked for in the scripts of the page, whatever kind they are, and in nothing else', () => {
    const { watchedPage } = frame();
    const page = (html) => watchedPage(html).split('__turn').length - 1;
    expect(page('<script>while (a) b()</script><p>while (x)</p><SCRIPT type="text/javascript">for (;;) {}</SCRIPT>')).toBe(2);
    expect(page('<script type="module">import * as T from "https://x.example/t.js";\nexport const n = await T.go();\nwhile (n) T.go(n);</script>')).toBe(1);
    const other = '<script type="x-shader/x-vertex">for (int i = 0; i < 3; i++) {}</script><script type="text/babel">while (a) {}</script><script src="https://x.example/a.js"></script><style>/* while (a) */</style>';
    expect(watchedPage(other)).toBe(other);
  });
});

describe('public/code-frame.html', () => {
  const html = readFileSync(join(ROOT, 'public', 'code-frame.html'), 'utf8');

  it('has no network: in the policy, and in the worker the code runs in', () => {
    expect(html).toContain("connect-src 'none'");
    const taken = html.match(/'(\[.*?\])\.forEach\(function \(n\) \{'/);
    expect(JSON.parse(taken[1])).toEqual(expect.arrayContaining(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts', 'Worker']));
  });
});

it('only permits in-memory image data in the audit frame and keeps the published frame closed', () => {
  const audit = headerPolicy('/public/app-audit');
  expect(audit).toContain('img-src data:;');
  expect(audit.replace(' img-src data:;', '')).toBe(headerPolicy('/public/app-frame'));
});
