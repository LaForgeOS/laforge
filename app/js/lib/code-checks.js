/* Project checks stay in this workspace, outside the chat. A result can
   be opened in Files or added to the draft, never sent by the panel. */
const CodeChecks = (() => {
  const choices = {
    tests: ['npm test', 'node --test', 'python -m pytest -v', 'go test -v ./...', 'cargo test', 'dotnet test'],
    diagnostics: ['npm run lint', 'npm run typecheck', 'tsc --noEmit', 'ruff check .', 'go vet ./...', 'cargo check'],
  };
  const label = { tests: 'Tests', diagnostics: 'Diagnostics' };
  const esc = Utils.esc;

  // File names and known script keys can suggest a command. Never copy a
  // command, a package name or a script body out of the project.
  async function suggest(host) {
    const names = new Set((await host.list('.')).entries.map(e => e.name));
    if (names.has('package.json')) {
      const scripts = JSON.parse((await host.read('package.json', { limit: 500 })).content).scripts || {};
      const pm = names.has('pnpm-lock.yaml') ? 'pnpm' : names.has('yarn.lock') ? 'yarn' : 'npm';
      const check = ['lint', 'typecheck', 'type-check'].find(k => typeof scripts[k] === 'string');
      return [scripts.test ? pm + ' test' : '', check ? pm + ' run ' + check : ''];
    }
    if (names.has('go.mod')) return ['go test -v ./...', 'go vet ./...'];
    if (names.has('Cargo.toml')) return ['cargo test', 'cargo check'];
    if (['pyproject.toml', 'pytest.ini', 'requirements.txt'].some(n => names.has(n))) return ['python -m pytest -v', 'ruff check .'];
    return [];
  }

  function summary(r, parsed) {
    if (r.timedOut) return 'Timed out';
    if (r.killed || r.stopped) return 'Stopped';
    if (r.error) return 'Command error';
    if (r.signal) return 'Ended by ' + r.signal;
    if (!Number.isInteger(r.exitCode)) return 'No exit code';
    if (r.exitCode) return 'Failed · exit ' + r.exitCode;
    if (parsed.counts?.failed || parsed.tests.some(t => t.status === 'failed')) return 'Failures reported · exit 0';
    return 'Finished · exit 0';
  }

  function create({ host, root, run, active, changed, openFile, append, show, summaryChanged }) {
    const last = { tests: null, diagnostics: null };
    const panels = {};
    let suggestions;

    function panel(kind) {
      if (panels[kind]) return panels[kind];
      const tests = kind === 'tests';
      const el = document.createElement('section');
      el.className = 'code-checks';
      const id = 'code-' + kind;
      el.innerHTML = `<form class="code-check-form" autocomplete="off">
          <div class="code-check-top">
            <label for="${id}-command">${tests ? 'Test command' : 'Check command'}</label>
            <button type="submit" class="btn btn-sm btn-primary" id="${id}-run">${Utils.icon('play')}${tests ? 'Run tests' : 'Run check'}</button>
          </div>
          <input type="text" id="${id}-command" list="${id}-presets" spellcheck="false" placeholder="${tests ? 'e.g. npm test' : 'e.g. npm run lint'}" maxlength="2048">
          <datalist id="${id}-presets">${choices[kind].map(c => `<option value="${c}"></option>`).join('')}</datalist>
          <p class="code-check-hint">${tests ? 'Choose a preset or enter a test command for this folder.' : 'Run a linter or type checker. Test errors also appear here.'}</p>
          <p class="code-check-error" role="alert" hidden></p>
        </form>
        <div class="code-check-report"></div>`;
      const input = el.querySelector('input');
      const form = el.querySelector('form');
      const error = form.querySelector('[role="alert"]');
      const report = el.querySelector('.code-check-report');
      const view = panels[kind] = { el, input, report, focus: () => input.focus(), edited: false };
      input.addEventListener('input', () => { view.edited = true; error.hidden = true; });
      // Suggestions only on opening a check panel. Typing always wins.
      if (!suggestions) suggestions = suggest(host).catch(() => []);
      suggestions.then(pair => {
        if (!view.edited && !input.value) input.value = pair[tests ? 0 : 1] || '';
      });
      form.addEventListener('submit', async e => {
        e.preventDefault();
        if (!active() || !el.isConnected || view.pending) return;
        const command = input.value.trim();
        if (!command || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(command)) {
          error.textContent = 'Enter a command on one line without control characters.';
          error.hidden = false;
          input.focus();
          return;
        }
        error.hidden = true;
        view.pending = true;
        let start, live;
        try {
          const r = await run(command, {
            tab: kind, label: tests ? 'Running tests…' : 'Running checks…', timeoutMs: 600000,
            title: tests ? 'Run tests in this folder?' : 'Run this check?',
            detail: 'This runs a shell command that can change files. Only run commands and project scripts you trust.',
            onStart() {
              start = performance.now();
              view.running = true;
              form.querySelector('button').disabled = true;
              report.innerHTML = '<pre class="code-check-log" tabindex="0" aria-label="Live output"></pre>';
              live = report.firstChild;
            },
            onOutput(chunk) {
              if (!live) return;
              const follow = live.scrollTop + live.clientHeight >= live.scrollHeight - 4;
              live.textContent = (live.textContent + CodeTools.plainOutput(chunk)).slice(-8000);
              if (follow) live.scrollTop = live.scrollHeight;
            },
          });
          if (r && active()) record(kind, command, r, '', performance.now() - start);
        } catch (err) {
          if (start != null) record(kind, command, { error: err.message || String(err) });
          else { error.textContent = err.message || String(err); error.hidden = false; }
        } finally {
          view.pending = false;
          if (view.running) {
            view.running = false;
            form.querySelector('button').disabled = false;
            if (active()) { paint(kind); changed(); summaryChanged?.(); }
          }
        }
      });
      paint(kind);
      return view;
    }

    function record(kind, command, r, source, duration, parsed) {
      const log = CodeTools.plainOutput([r.stdout, r.stderr, r.error].filter(Boolean).join('\n')).trimEnd();
      const data = parsed || CodeResults.parse(log, root);
      last[kind] = {
        command, source, log, data, status: summary(r, data), duration, updated: Date.now(),
        cut: data.truncated || r.stdoutTruncated || r.stderrTruncated,
        stoppedBackground: r.stoppedBackground,
      };
      if (!panels[kind]?.running) paint(kind);
      if (kind === 'tests') paint('diagnostics');
      // A panel run invalidates Git in its finally block before publishing.
      if (!panels[kind]?.running) summaryChanged?.();
    }

    // Commands that already ran through Code (or its single-command
    // terminal) can contribute results. Never scrape an interactive shell.
    function observe(command, result, source) {
      const log = [result.stdout, result.stderr].filter(Boolean).join('\n');
      if (!log) return;
      const data = CodeResults.parse(log, root);
      if (data.counts || (data.tests.length && /\b(test|pytest|vitest|jest|mocha)\b/.test(command))) {
        record('tests', command, result, source, null, data);
      } else if (data.diagnostics.length) record('diagnostics', command, result, source, null, data);
    }

    function row(item, kind) {
      const severity = item.severity || item.status;
      const title = item.message || item.name;
      const path = item.path && [item.path, item.line, item.column].filter(Boolean).join(':');
      const text = [item.code, title].filter(Boolean).join(' · ');
      const el = document.createElement('li');
      el.className = 'code-check-row';
      el.dataset.status = severity;
      el.innerHTML = `<div class="code-check-line">
          <span class="code-result-tag">${esc(severity)}</span>
          ${path ? `<button type="button" class="code-check-path" title="Open in Files">${esc(path)}</button>` : ''}
          <button type="button" class="code-icon-btn code-check-add" title="Add to prompt" aria-label="Add to prompt ${Utils.escAttr(title)}">${Utils.icon('plus')}</button>
        </div>
        <div>${esc(text)}</div>${item.detail ? `<p class="code-check-hint">${esc(item.detail)}</p>` : ''}`;
      el.querySelector('.code-check-path')?.addEventListener('click', () => openFile(item.path, item.line));
      el.querySelector('.code-check-add').addEventListener('click', () => {
        const note = [path, text, item.detail].filter(Boolean).join(' · ');
        append((kind === 'tests' ? 'Test' : 'Diagnostic') + ' (' + severity + ') ' + JSON.stringify(note));
      });
      return el;
    }

    function paint(kind) {
      const view = panels[kind];
      if (!view || view.running) return;
      const { report } = view;
      const result = last[kind];
      const tests = kind === 'tests';
      const other = !tests && last.tests?.data.diagnostics.length;
      report.replaceChildren();
      if (!result && !other) {
        report.innerHTML = `<div class="code-check-empty">${Utils.icon(tests ? 'task' : 'alert')}
          <strong>${tests ? 'No test run yet' : 'No checks yet'}</strong>
          <span>${tests ? 'Results and command output will appear here.' : 'Select a reported location to open the file at that line.'}</span></div>`;
        return;
      }
      if (result) {
        const { data, command, source, status, duration, cut, log } = result;
        const counts = tests && data.counts;
        const details = [source, duration != null ? (duration / 1000).toFixed(1) + 's' : ''].filter(Boolean).join(' · ');
        const problems = data.diagnostics.length;
        report.innerHTML = `<div class="code-check-summary" role="status">
            <div class="code-check-top"><strong>${esc(status)}</strong><span>${esc(details)}</span></div>
            <code>${esc(command)}</code>
            ${counts ? `<div class="code-check-counts"><span>${counts.passed} passed</span><span>${counts.failed} failed</span><span>${counts.skipped} skipped</span></div>` : ''}
            ${tests && !counts ? '<p class="code-check-hint">No complete test totals found. Check the output.</p>' : ''}
            ${!tests && !problems ? '<p class="code-check-hint">No file locations recognized in this check.</p>' : ''}
            ${cut ? '<p class="code-check-hint">Output or results were shortened. Some entries may be missing.</p>' : ''}
            ${result.stoppedBackground ? '<p class="code-check-hint">Background processes left by this command were stopped.</p>' : ''}
          </div>
          <details class="code-check-output"${(tests ? data.tests.length : problems) ? '' : ' open'}>
            <summary>Command output</summary><pre tabindex="0" class="code-check-log">${esc(log || 'No output.')}</pre>
          </details>`;
        if (tests && problems) {
          const link = document.createElement('button');
          link.type = 'button';
          link.className = 'btn btn-sm code-check-issues';
          link.textContent = 'Open Diagnostics (' + problems + ')';
          link.addEventListener('click', () => show('diagnostics'));
          report.append(link);
        }
      }
      for (const from of tests ? ['tests'] : ['diagnostics', 'tests']) {
        const data = last[from]?.data;
        const items = tests ? data?.tests : data?.diagnostics;
        if (!items?.length) continue;
        const head = document.createElement('div');
        head.className = 'code-check-top code-check-group';
        const filter = tests ? 'failed' : 'error';
        const count = items.filter(t => (t.status || t.severity) === filter).length;
        head.innerHTML = `<strong>${tests ? 'Test results' : 'From ' + label[from]} (${items.length})</strong>`;
        const list = document.createElement('ul');
        list.className = 'code-check-list';
        if (count && count < items.length) {
          const only = document.createElement('button');
          only.className = 'btn btn-sm';
          only.setAttribute('aria-pressed', 'false');
          only.textContent = tests ? 'Failures only' : 'Errors only';
          only.addEventListener('click', () => {
            const on = only.getAttribute('aria-pressed') !== 'true';
            only.setAttribute('aria-pressed', String(on));
            for (const li of list.children) li.hidden = on && li.dataset.status !== filter;
          });
          head.append(only);
        }
        for (const item of items) list.append(row(item, kind));
        report.append(head, list);
      }
      const clear = document.createElement('button');
      clear.className = 'btn btn-sm code-check-clear';
      clear.textContent = tests ? 'Clear test results' : 'Clear diagnostics';
      clear.addEventListener('click', () => {
        last[kind] = null;
        if (!tests && last.tests) last.tests.data.diagnostics = [];
        paint('tests');
        paint('diagnostics');
        summaryChanged?.();
        view.input.focus();
      });
      report.append(clear);
    }

    // Keep shell commands, logs and source labels private to the desktop report.
    function result(kind) {
      const item = last[kind];
      if (!item) return null;
      const { status, updated, data, cut } = item;
      return { status, updated, data, cut };
    }

    return { panel, observe, result, clear() {
      last.tests = last.diagnostics = null;
      suggestions = null;
      for (const key of Object.keys(panels)) delete panels[key];
      summaryChanged?.();
    } };
  }
  return { create };
})();
