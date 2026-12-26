import { describe, it, expect } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

loadModule('lib/code-results.js');

const read = (...lines) => CodeResults.parse(lines.join('\r\n'), '/project');
const counts = { passed: 1, failed: 1, skipped: 1, total: 3 };

describe('Code test output', () => {
  it('reads TAP with a skipped case and a failed case location, without adding the summary twice', () => {
    const r = read('TAP version 13', 'ok 1 - addition', 'not ok 2 - nested state',
      '  ---', '  location: \'/project/src/file name.js:18:4\'', '  error: \'state missing\'', '  ...',
      'ok 3 - slow # SKIP integration', '1..3', '# tests 3', '# pass 1', '# fail 1', '# skipped 1', '# todo 0');
    expect(r.counts).toEqual(counts);
    expect(r.tests.map(t => t.status)).toEqual(['passed', 'failed', 'skipped']);
    expect(r.tests[1]).toMatchObject({ path: 'src/file name.js', line: 18, detail: 'state missing' });
    expect(r.diagnostics).toEqual([{ path: 'src/file name.js', line: 18, column: 4, severity: 'error', message: 'state missing' }]);
  });

  it('keeps multiline Node assertion details and excludes the following stack', () => {
    const r = read('not ok 1 - total price', '  ---', "  location: 'cart.test.cjs:3:1'", '  error: |-',
      '    Expected values to be strictly equal:', '', '    1 !== 2', '  code: ERR_ASSERTION', '  stack: |-', '    foo', '  ...');
    expect(r.tests[0].detail).toBe('Expected values to be strictly equal: 1 !== 2');
    expect(r.diagnostics[0].message).toBe(r.tests[0].detail);
  });

  it('recognises Cargo test rows and ignores an empty doc-test suite', () => {
    const r = read('test math::add ... ok', 'test math::subtract ... FAILED', 'test math::divide ... ignored',
      'test result: FAILED. 1 passed; 1 failed; 1 ignored; 0 measured; 0 filtered out;',
      'test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out;');
    expect(r.tests.map(t => t.status)).toEqual(['passed', 'failed', 'skipped']);
    expect(r.counts).toEqual(counts);
  });

  it('recognises .NET totals when all outcomes are accounted for', () => {
    expect(read('Failed!  - Failed: 1, Passed: 1, Skipped: 1, Total: 3, Duration: 42 ms').counts).toEqual(counts);
  });

  it('does not count suite rows or the repeated failure in the Node spec reporter', () => {
    const r = read('▶ math', '  ✔ adds (1.01ms)', '  ✖ divides (3ms)', '  ﹣ multiplies (1ms) # SKIP',
      '✖ math (10ms)', 'ℹ tests 3', 'ℹ pass 1', 'ℹ fail 1', 'ℹ skipped 1',
      '✖ failing tests:', 'test at /project/test.js:7:3', '✖ divides (3ms)');
    expect(r.counts).toEqual(counts);
    expect(r.tests).toEqual([
      { name: 'adds', status: 'passed' }, { name: 'divides', status: 'failed' }, { name: 'multiplies', status: 'skipped' },
    ]);
  });

  it('leaves the TAP suite wrapper and virtual stdin path out of the results', () => {
    const r = read('# Subtest: scope', '  not ok 1 - inner', '    ---', "    type: 'test'", "    location: '[stdin]:1:45'",
      "    error: 'bad'", '    ...', '  1..1', 'not ok 1 - scope', '  ---', "  type: 'suite'",
      "  location: 'suite.js:1:9'", "  error: '1 subtest failed'", '  ...', '# tests 1', '# fail 1', '# pass 0');
    expect(r.tests).toEqual([{ name: 'inner', status: 'failed', detail: 'bad' }]);
    expect(r.diagnostics).toEqual([]);
  });

  it.each(['Tests  1 failed | 1 passed | 1 skipped (3)', 'Tests: 1 failed, 1 skipped, 1 passed, 3 total'])('reads Jest and Vitest totals in %s', summary => {
    const r = read('\x1b[32m✓ math.test.js (2 tests) 6ms\x1b[0m', '  ✓ adds (4 ms)', '  × divides 1ms',
      'Test Files 1 failed (1)', '\x1b[31m' + summary + '\x1b[0m');
    expect(r.tests).toEqual([{ name: 'adds', status: 'passed' }, { name: 'divides', status: 'failed' }]);
    expect(r.counts).toEqual(counts);
  });

  it('uses pytest verbose lines and totals without counting a failure recap', () => {
    const r = read('tests/test_math.py::test_add PASSED  [33%]', 'tests/test_math.py::test_div FAILED  [66%]',
      'tests/test_math.py::test_sub SKIPPED (reason) [100%]', 'FAILED tests/test_math.py::test_div - AssertionError',
      '============== 1 failed, 1 passed, 1 skipped, 2 warnings in 0.02s ==============');
    expect(r.tests).toHaveLength(3);
    expect(r.tests[1]).toEqual({ path: 'tests/test_math.py', name: 'test_div', status: 'failed' });
    expect(r.counts).toEqual(counts);
  });

  it('reads completed go test -v output and attaches the failure location', () => {
    const r = read('--- PASS: TestAdd (0.00s)', '    divide_test.go:27: wrong result',
      '--- FAIL: TestDivide (0.00s)', '--- SKIP: TestSlow (0.00s)', 'FAIL', 'FAIL\tmodule/foo\t0.101s');
    expect(r.counts).toEqual(counts);
    expect(r.diagnostics).toEqual([{ path: 'divide_test.go', line: 27, severity: 'error', message: 'wrong result' }]);
  });

  it.each(['', 'Build done. 42 passed.', 'Test Suites: 1 passed, 1 total', 'Tests 1 passed (4)',
    'Tests 1 passed (1)\nTests 3 failed (3)', 'TAP version 13\nok 1 - first', '--- PASS: TestOne (1.01s)'])('leaves unknown, partial or conflicting totals unset (%s)', text => {
    expect(read(text).counts).toBeNull();
  });
});

describe('Code diagnostics', () => {
  it('parses TypeScript and compiler formats and collapses duplicate locations with identical messages', () => {
    const result = read('/project/src/cart.ts(13,9): error TS2304: Cannot find name',
      '\x1b[32msrc/cart.ts\x1b[0m:13:9 - error TS2304: Cannot find name',
      './src/main.c:8:2: warning: unused parameter', 'src/main.c:11: note: first declared here');
    expect(result.diagnostics).toEqual([
      { path: 'src/cart.ts', line: 13, column: 9, severity: 'error', code: 'TS2304', message: 'Cannot find name' },
      { path: 'src/main.c', line: 8, column: 2, severity: 'warning', message: 'unused parameter' },
      { path: 'src/main.c', line: 11, severity: 'info', message: 'first declared here' },
    ]);
  });

  it('groups ESLint rows by file on Windows, including spaces, without linking other volumes', () => {
    const result = CodeResults.parse([
      'C:\\work\\A B\\ui\\app.tsx', '  4:2  warning  unused name  no-unused-vars',
      '  8:3  error  wrong type  @typescript-eslint/no-unsafe-call', 'D:\\other\\x.ts', '  1:1  error  outside',
      'c:\\WORK\\A B\\lib\\types.ts(3,1): error TS1005: expected colon',
    ].join('\n'), 'C:\\work\\A B');
    expect(result.diagnostics).toEqual([
      { path: 'ui/app.tsx', line: 4, column: 2, severity: 'warning', code: 'no-unused-vars', message: 'unused name' },
      { path: 'ui/app.tsx', line: 8, column: 3, severity: 'error', code: '@typescript-eslint/no-unsafe-call', message: 'wrong type' },
      { path: 'lib/types.ts', line: 3, column: 1, severity: 'error', code: 'TS1005', message: 'expected colon' },
    ]);
  });

  it('selects the first local JavaScript frame and deepest local Python traceback location', () => {
    const r = read('TypeError: missing field', '    at fn (/project/node_modules/foo/a.js:1:2)',
      '    at render (file:///project/src/a%20b.js:15:8)', '    at /project/src/page.js:22:2',
      'Traceback (most recent call last):', '  File "/project/main.py", line 6, in main',
      '  File "/project/lib.py", line 22, in build', '  File "/usr/lib/python.py", line 77, in read', 'ValueError: missing name');
    expect(r.diagnostics).toEqual([
      { path: 'src/a b.js', line: 15, column: 8, severity: 'error', message: 'TypeError: missing field' },
      { path: 'lib.py', line: 22, severity: 'error', message: 'ValueError: missing name' },
    ]);
  });

  it('associates a Rust diagnostic with its main source span only', () => {
    const result = read('error[E0425]: cannot find value', ' --> src/lib.rs:3:5', '  |', '  3 |     x', 'warning: unused variable', ' --> src/lib.rs:1:9');
    expect(result.diagnostics).toEqual([
      { path: 'src/lib.rs', line: 3, column: 5, severity: 'error', message: 'cannot find value', code: 'E0425' },
      { path: 'src/lib.rs', line: 1, column: 9, severity: 'warning', message: 'unused variable' },
    ]);
  });

  it('keeps external, misleading and invalid locations out of the project', () => {
    const bad = ['../unrelated', 'file:///project/%2e%2e/other', 'file:///project/%ZZ', '/other', '/project/sub/../other',
      '/project-old/other', 'https://example.org/page', 'C:\\Windows\\x', 'src\\\\..\\\\x', 'src/../../a', '/project//etc/hosts', '~/.config'];
    const r = read(...bad.map(s => s + ':2:1: error: outside'), 'src/index.ts:0:0: error: invalid', '    at fake (index.js:3:2)');
    expect(r.diagnostics).toEqual([]);
  });

  it('bounds panel rows and reports truncation, while preserving complete reported totals', () => {
    const rows = Array.from({ length: 201 }, (_, i) => '✓ case ' + i + '\na.ts:' + (i + 1) + ':4: error: bad type');
    const r = read(...rows, 'Tests 201 passed (201)');
    expect(r.tests).toHaveLength(200);
    expect(r.diagnostics).toHaveLength(200);
    expect(r.truncated).toBe(true);
    expect(r.counts).toEqual({ passed: 201, failed: 0, skipped: 0, total: 201 });
    expect(read('… [9054 characters cut] …').truncated).toBe(true);
    expect(read('a'.repeat(130000)).truncated).toBe(true);
  });
});
