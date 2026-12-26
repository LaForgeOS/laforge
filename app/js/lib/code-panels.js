/* Desktop project tools. Each instance belongs to one open workspace.
   Commands from buttons have a separate, local confirmation. They never
   inherit the model's permissions or become Remote approval requests. */
const CodePanels = (() => {
  let sequence = 0;
  // Build a fresh, read-only projection from parsed panel data. No shell,
  // file access, command strings, logs or original result objects here.
  // Reserve space for all three sections even when one has a huge report.
  const encoder = new TextEncoder();
  const bytes = value => encoder.encode(JSON.stringify(value)).length;
  function section(meta, items, project, key = 'rows') {
    const rows = meta[key] = [];
    let left = 3900 - bytes({ ...meta, truncated: true });
    for (const item of items) {
      const row = project(item);
      if (!row) { meta.truncated = true; continue; }
      left -= bytes(row) + 1;
      if (left < 0) { meta.truncated = true; break; }
      rows.push(row);
    }
    return meta;
  }

  // Even a parsed name can contain a local path, URL or credential.
  // Drop suspicious values whole rather than send part of a secret.
  const sensitive = /(?:bearer|authorization|password|passwd|secret|token|cookie|api[ _-]?key|private[ _-]?key|(?:\bsk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza)[\w-]+|[\w-]{32,}|\S+@\S+\.\S+)/i;
  const unsafe = /[\p{C}\u2028\u2029\\<=]|(?:^|[^\p{L}\p{N}._@-])\/|(?:^|\/)\.\.(?:\/|$)/u;
  function label(meta, value, hidden = '') {
    if (!value) return '';
    if (value.length <= 160 && !unsafe.test(value) && !sensitive.test(value)) return value;
    meta.truncated = true;
    return hidden;
  }
  function relative(meta, value) {
    if (!value) return '';
    if (/^[\p{L}\p{M}\p{N}_.@()+ /-]+$/u.test(value)) return label(meta, value);
    meta.truncated = true;
    return '';
  }

  function* gitFiles(groups) {
    for (const [group, rows] of Object.entries(groups)) {
      for (const { path, code } of rows) yield { group, path, code };
    }
  }
  function gitSummary(repo) {
    if (!repo) return null;
    const meta = { updated: repo.updated, clean: !repo.count, total: repo.count };
    meta.branch = label(meta, repo.current, 'Branch hidden');
    meta.tracking = label(meta, repo.tracking);
    return section(meta, gitFiles(repo.groups), ({ group, path, code }) => {
      path = relative(meta, path);
      return path && { group, path, code: /^[MADRCTU]$/.test(code) ? code : '' };
    }, 'files');
  }

  function checkMeta(result) {
    // All other statuses are constants or include only a numeric exit code.
    const status = result.status.startsWith('Ended by ') ? 'Ended by signal' : result.status;
    return { updated: result.updated, status, ...(result.cut ? { truncated: true } : {}) };
  }
  function location(meta, row) {
    const path = relative(meta, row.path);
    return path ? { path, ...(row.line ? { line: row.line } : {}) } : {};
  }
  function testSummary(result) {
    if (!result) return null;
    const meta = checkMeta(result);
    const counts = result.data.counts;
    meta.counts = counts ? { passed: counts.passed, failed: counts.failed, skipped: counts.skipped, total: counts.total } : null;
    const tests = result.data.tests.slice().sort((a, b) => (b.status === 'failed') - (a.status === 'failed'));
    return section(meta, tests, row => ({
      name: label(meta, row.name, 'Test name hidden'), status: row.status, ...location(meta, row),
    }));
  }
  function diagnosticSummary(check, tests) {
    const fromTests = tests?.data.diagnostics || [];
    if (!check && !fromTests.length) return null;
    const meta = check ? checkMeta(check) : { status: 'From tests', updated: tests.updated };
    if (fromTests.length) {
      meta.updated = Math.max(meta.updated, tests.updated);
      if (tests.cut) meta.truncated = true;
    }
    // The TAP parser also reports assertion details as diagnostics.
    const details = new Set();
    for (const result of [check, tests]) {
      for (const test of result?.data.tests || []) if (test.detail) details.add(test.detail.trim());
    }
    const rows = [...(check?.data.diagnostics || []), ...fromTests];
    return section(meta, rows, row => {
      const at = location(meta, row);
      const code = label(meta, row.code);
      const message = details.has(row.message) ? 'Test failed' : label(meta, row.message, 'Details hidden');
      return { severity: row.severity, message, ...(code ? { code } : {}), ...at,
        ...(at.path && row.column ? { column: row.column } : {}) };
    });
  }

  function create({ host, root, active, available, update, refreshPanel, reference, append, openFile, show, summaryChanged: notify }) {
    let job = null;
    function summaryChanged() {
      if (!notify || !active()) return;
      try { notify(); } catch { /* A listener must never affect a local run. */ }
    }
    const bar = document.createElement('div');
    bar.className = 'code-job';
    bar.innerHTML = '<span role="status"></span><button type="button" class="btn btn-sm" id="code-job-stop">Stop</button>';
    const stop = bar.querySelector('button');
    bar.hidden = true;

    function paint() {
      bar.hidden = !job?.started;
      if (job) {
        stop.hidden = !!job.mutates;
        stop.disabled = !!job.stopping;
        bar.querySelector('span').textContent = job.stopping ? 'Stopping…' : job.label;
      }
      update();
    }

    stop.addEventListener('click', () => {
      if (!active() || !job?.started || job.stopping || job.mutates) return;
      job.stopping = true;
      paint();
      // Cancel takes a tag while the desktop is resolving its shell.
      // If it has just spawned, the start event below still stops it.
      if (job.id != null) host.kill(job.id).catch(() => {});
      else if (host.cancel) host.cancel(job.tag).catch(() => {});
    });

    function onData(d) {
      if (!active() || !job || d.tag !== job.tag) return;
      if (d.stream === 'start') {
        job.id = d.id;
        if (job.stopping) host.kill(d.id).catch(() => {});
      } else if (job.onOutput) job.onOutput(d.data);
    }

    async function run(command, opts = {}) {
      if (!active()) return null;
      if (job || !available()) throw new Error('Wait for the current task to finish or stop it first.');
      const current = job = {
        tag: 'panel-' + Date.now() + '-' + (++sequence), mutates: opts.mutates,
        tab: opts.tab || 'git', label: opts.label || (opts.mutates ? 'Switching branch…' : 'Reading Git status…'),
        onOutput: opts.onOutput,
      };
      try {
        const ok = await Confirm.ask({
          title: opts.title || 'Run this command?',
          message: [opts.detail, root, command].filter(Boolean).join('\n\n'),
          confirm: opts.confirm || 'Run', danger: true,
        });
        if (!ok || !active()) return null;
        if (!available() || (await host.workspace())?.root !== root || !active() || !available()) {
          throw new Error('The workspace changed or is busy. Check the open folder and try again.');
        }
        current.started = true;
        opts.onStart?.();
        paint();
        summaryChanged();
        try {
          const result = await host.run(command, { tag: current.tag, timeoutMs: opts.timeoutMs || 30000 });
          if (!active()) return null;
          return current.stopping ? { ...result, killed: true } : result;
        } catch (err) {
          if (current.stopping || err?.code === 'ESTOPPED') return { killed: true, exitCode: null };
          throw err;
        }
      } finally {
        job = null;
        if (active()) paint();
      }
    }

    const checks = CodeChecks.create({ root, host, active, run, openFile, append, show, summaryChanged, changed: () => {
      git.invalidate();
      refreshPanel(false);
    } });
    const git = CodeGit.create({ active, run, reference, summaryChanged, refreshPanel: () => {
      checks.clear();
      refreshPanel(true);
    } });

    function mount(body, tab, enter) {
      const panel = tab === 'git' ? git : checks.panel(tab);
      body.replaceChildren(panel.el);
      if (enter) panel.focus();
    }

    const running = () => job?.started ? job.tab : '';
    function summary() {
      if (!active()) return { git: null, tests: null, diagnostics: null, running: '' };
      const tab = running();
      const switching = tab === 'git' && job.mutates;
      const tests = switching || tab === 'tests' ? null : checks.result('tests');
      const check = switching || tab === 'diagnostics' ? null : checks.result('diagnostics');
      return {
        git: tab ? null : gitSummary(git.status),
        tests: testSummary(tests), diagnostics: diagnosticSummary(check, tests), running: tab,
      };
    }

    return {
      mount, bar, onData, observe: checks.observe, invalidate: git.invalidate,
      busy: () => !!job, running, summary,
    };
  }

  return { create };
})();
