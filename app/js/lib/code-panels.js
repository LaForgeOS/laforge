/* Desktop project tools. Each instance belongs to one open workspace.
   Commands from buttons have a separate, local confirmation. They never
   inherit the model's permissions or become Remote approval requests. */
const CodePanels = (() => {
  let sequence = 0;
  function create({ host, root, active, available, update, refreshPanel, reference, append, openFile, show }) {
    let job = null;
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

    const checks = CodeChecks.create({ root, host, active, run, openFile, append, show, changed: () => {
      git.invalidate();
      refreshPanel(false);
    } });
    const git = CodeGit.create({ active, run, reference, refreshPanel: () => {
      checks.clear();
      refreshPanel(true);
    } });

    function mount(body, tab, enter) {
      const panel = tab === 'git' ? git : checks.panel(tab);
      body.replaceChildren(panel.el);
      if (enter) panel.focus();
    }

    return {
      mount, bar, onData, observe: checks.observe, invalidate: git.invalidate,
      busy: () => !!job, running: () => job?.started ? job.tab : '',
    };
  }

  return { create };
})();
