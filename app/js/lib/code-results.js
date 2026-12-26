/* Interpret common local command output. The process status belongs to the
   caller. In particular, a passing test summary can't make a failed build
   successful. Keep unrecognised output available in the original log. */
const CodeResults = (() => {
  const ROWS = 200;
  const CHARS = 120000; // above the host's two capped output streams

  // Commands sometimes print absolute paths or file URLs. Only offer a
  // reference to a file in the selected project, relative to its root.
  function relative(value, root) {
    let path = value.trim().replace(/\\/g, '/');
    if (/^file:\/\/\//i.test(path)) {
      try { path = decodeURIComponent(path.slice(7)).replace(/^\/([a-z]:\/)/i, '$1'); }
      catch { return ''; }
    }
    if (path.startsWith('/') || /^[a-z]:\//i.test(path)) {
      const base = root.replace(/\\/g, '/').replace(/\/?$/, '/');
      const prefix = path.slice(0, base.length);
      if (!root || (/^[a-z]:/i.test(base) ? prefix.toLowerCase() !== base.toLowerCase() : prefix !== base)) return '';
      path = path.slice(base.length);
    }
    path = path.replace(/^\.\//, '');
    if (path.length > 1024 || /[:\\<>"\x00-\x1f\u202a-\u202e\u2066-\u2069]|^~|^\[(?:stdin|eval)\]$/.test(path)) return '';
    return path.split('/').some(s => !s || s === '.' || s === '..') ? '' : path;
  }

  function totals(passed, failed, skipped, total = passed + failed + skipped) {
    return passed + failed + skipped === total ? { passed, failed, skipped, total } : null;
  }

  // Prefer a single runner summary over counting verbose output. A
  // reporter can list failed tests twice, leave out successes or collapse
  // a suite. Never combine two runs or count suites as tests.
  function summary(lines) {
    const reports = [];
    let node = {};
    for (const line of lines) {
      const n = line.match(/^[#ℹ]\s+(tests|pass|fail|skipped|todo|cancelled)\s+(\d{1,9})$/);
      if (n) {
        if (n[1] === 'tests' && node.tests != null) return null;
        node[n[1]] = Number(n[2]);
        continue;
      }
      const cargo = line.match(/^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored;/);
      if (cargo) {
        // Cargo often runs an empty doc-test suite after the unit tests.
        if (Number(cargo[1]) + Number(cargo[2]) + Number(cargo[3])) reports.push(totals(+cargo[1], +cargo[2], +cargo[3]));
        continue;
      }
      const dotnet = line.match(/^(?:Passed!|Failed!)\s*-\s*Failed:\s*(\d+),\s*Passed:\s*(\d+),\s*Skipped:\s*(\d+),\s*Total:\s*(\d+)\b/);
      if (dotnet) { reports.push(totals(+dotnet[2], +dotnet[1], +dotnet[3], +dotnet[4])); continue; }
      const js = line.match(/^Tests:?\s+(\d+ .+)$/);
      const py = line.match(/^=*\s*(\d+ (?:passed|failed|skipped|xfailed|xpassed|errors?)\b.*?) in [\d.]+s(?:\s|$)/);
      if (!js && !py) continue;
      const fields = {};
      const body = (js || py)[1];
      for (const [, count, key] of body.matchAll(/(\d{1,9})\s+(passed|failed|skipped|todo|pending|xfailed|xpassed|errors?|total)\b/g)) fields[key] = Number(count);
      const { passed = 0, failed = 0, skipped = 0, todo = 0, pending = 0, xfailed = 0, xpassed = 0, error = 0, errors = 0 } = fields;
      const total = fields.total ?? Number(body.match(/\((\d+)\)$/)?.[1]);
      if (py || Number.isFinite(total)) reports.push(totals(passed + xpassed, failed + error + errors, skipped + todo + pending + xfailed, py ? undefined : total));
    }
    if (node.tests != null) reports.push(totals(node.pass, node.fail, (node.skipped || 0) + (node.todo || 0), node.tests));
    return reports.length === 1 ? reports[0] : null;
  }

  function parse(output, root = '') {
    const raw = String(output || '');
    let truncated = raw.length > CHARS || /… \[\d+ characters cut\] …/.test(raw);
    const source = CodeTools.plainOutput(raw.slice(0, CHARS)).split(/\r\n?|\n/).map(line => {
      if (line.length > 4096) { truncated = true; return ''; }
      return line;
    });
    const lines = source.map(line => line.trim());
    const tests = [], diagnostics = [], seen = new Set();
    const suites = new Set();
    let tap = null, trace = null, problem = '', lint = '', recap = false, go = false, rust = null;

    function test(name, status, source) {
      if (tests.length >= ROWS) { truncated = true; return null; }
      const path = source && relative(source, root);
      const row = { name: name.trim(), status, ...(path ? { path } : {}) };
      tests.push(row);
      return row;
    }

    function location(file, row, col) {
      const path = relative(file, root);
      const line = Number(row), column = Number(col);
      if (path && line > 0 && line < 1e9) return { path, line, ...(column > 0 && column < 1e9 ? { column } : {}) };
    }

    function report(at, message, severity = 'error', code) {
      if (!at || !message) return;
      const item = { ...at, severity, message: message.trim(), ...(code ? { code } : {}) };
      const key = JSON.stringify(item);
      if (seen.has(key)) return;
      if (diagnostics.length >= ROWS) { truncated = true; return; }
      seen.add(key);
      diagnostics.push(item);
    }

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line) continue;
      let m;
      // Node TAP and spec reporters. The spec reporter repeats every
      // failure after the totals. The TAP YAML block has its location.
      if ((m = line.match(/^(not ok|ok)\s+\d+\s+-\s+(.+?)(?:\s+# (SKIP|TODO)\b.*)?$/i))) {
        tap = test(m[2], m[3] ? 'skipped' : m[1] === 'ok' ? 'passed' : 'failed');
        continue;
      }
      if (tap && /^type: ['"]?suite['"]?$/.test(line)) { tests.pop(); tap = null; continue; }
      if (tap && line === '...') { tap = null; continue; }
      if (tap && (m = line.match(/^location: ['"](.+):(\d+):(\d+)['"]$/))) { Object.assign(tap, location(m[1], m[2], m[3])); continue; }
      if (tap && tap.status === 'failed' && (m = line.match(/^error: ['"]?(.+?)['"]?$/))) {
        // Node emits multiline assertions as indented YAML block scalars.
        // Keep the message and comparison together, without the stack or metadata.
        let message = m[1];
        if (/^[|>][+-]?$/.test(message)) {
          const indent = source[i].search(/\S/);
          const body = [];
          while (i + 1 < lines.length && (!lines[i + 1] || source[i + 1].search(/\S/) > indent)) {
            i++;
            if (lines[i]) body.push(lines[i]);
          }
          message = body.join(' ').slice(0, 1024);
        }
        if (message) tap.detail = message;
        if (tap.path) report(location(tap.path, tap.line, tap.column), message);
        continue;
      }
      if ((m = line.match(/^test (.+?) \.\.\. (ok|FAILED|ignored)(?:, .*)?$/))) {
        test(m[1], { ok: 'passed', FAILED: 'failed', ignored: 'skipped' }[m[2]]);
        continue;
      }
      if (line === '✖ failing tests:') { recap = true; continue; }
      if (line.startsWith('▶ ')) { suites.add(line.slice(2)); continue; }
      if ((m = line.match(/^([✓✔✕✗✖×↓○﹣])\s+(.+)$/))) {
        const name = m[2].replace(/\s+# (?:SKIP|TODO)\b.*$/, '').replace(/\s+\(?[\d.]+\s?m?s\)?$/, '');
        if (!recap && !suites.has(name) && !/\(\d+ tests?\b/.test(name)) {
          test(name, /[✓✔]/.test(m[1]) ? 'passed' : /[↓○﹣]/.test(m[1]) ? 'skipped' : 'failed');
        }
        continue;
      }
      if ((m = line.match(/^--- (PASS|FAIL|SKIP): (.+?) \([\d.]+s\)$/))) {
        go = true;
        test(m[2], { PASS: 'passed', FAIL: 'failed', SKIP: 'skipped' }[m[1]]);
        continue;
      }
      if ((m = line.match(/^(.+?\.py)::(.+?)\s+(PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)\b/))) {
        test(m[2], /^(PASSED|XPASS)$/.test(m[3]) ? 'passed' : /^(ERROR|FAILED)$/.test(m[3]) ? 'failed' : 'skipped', m[1]);
        continue;
      }

      // ESLint stylish output groups several rows under a file name.
      if (lint && (m = line.match(/^(\d+):(\d+)\s+(error|warning)\s+(.+?)(?:\s{2,}(\S+))?$/))) {
        report(location(lint, m[1], m[2]), m[4], m[3], m[5]);
        continue;
      }
      lint = /\.(?:[cm]?[jt]sx?|vue|svelte)$/.test(line) ? line : '';

      // rustc's header is followed by the main span, then code excerpts.
      if (rust && (m = line.match(/^-->\s+(.+):(\d+):(\d+)$/))) {
        report(location(m[1], m[2], m[3]), rust[3], rust[1], rust[2]);
        rust = null;
        continue;
      }
      rust = line.match(/^(error|warning)(?:\[(\w+)\])?:\s+(.+)$/);

      // TypeScript, C/C++, MSBuild and other file:line:column reporters.
      m = line.match(/^(.+?)\((\d+),(\d+)\):\s*(.+)$/) ||
          line.match(/^(.+?):(\d+)(?::(\d+))?(?::|\s+-)\s+(.+)$/);
      if (m) {
        const at = location(m[1], m[2], m[3]);
        const label = m[4].match(/^(?:fatal )?(error|warning|note|info)(?:\s+([\w-]+))?:\s*(.+)$/i);
        if (label) report(at, label[3], /^note$/i.test(label[1]) ? 'info' : label[1].toLowerCase(), label[2]);
        else if (/\.(?:go|py|pyw)$/.test(m[1])) report(at, m[4]);
        continue;
      }
      // The last local frame before a Python exception, or the first one
      // after a JS exception. Don't turn every dependency frame into an issue.
      if (line.startsWith('Traceback ')) { trace = null; problem = ''; continue; }
      if ((m = line.match(/^File "(.+)", line (\d+)/))) { trace = location(m[1], m[2]) || trace; continue; }
      if (/^(?:[\w.]*Error|[\w.]*Exception|panic):/.test(line)) {
        if (trace) { report(trace, line); trace = null; problem = ''; }
        else problem = line;
        continue;
      }
      if (problem && (m = line.match(/^(?:at |❯ )(?:.*?\()?(.*?):(\d+):(\d+)\)?$/))) {
        const at = location(m[1], m[2], m[3]);
        if (at && !at.path.includes('node_modules/')) { report(at, problem); problem = ''; }
      }
    }
    let counts = summary(lines);
    if (!counts && go && !truncated && lines.some(s => /^(?:PASS|FAIL)$/.test(s))) {
      counts = totals(...['passed', 'failed', 'skipped'].map(status => tests.filter(t => t.status === status).length));
    }
    return { tests, counts, diagnostics, truncated };
  }

  return { parse };
})();
