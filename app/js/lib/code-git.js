/* Code's local Git panel. No command runs on mount or while browsing
   results. The workspace runner shows the actual shell command first. */
const CodeGit = (() => {
  // Never let Git discover a repository above the chosen project. Do not
  // invoke hooks, launch a filesystem monitor or update remote refs.
  const GIT = 'git --no-pager --no-optional-locks --git-dir=.git --work-tree=. -c core.fsmonitor=false -c core.hooksPath=/dev/null -c protocol.allow=never';
  const READ = GIT + ' status --porcelain=v2 --branch -z --untracked-files=normal --ignore-submodules=none && ' +
    GIT + ' branch --list --no-column --no-color';
  const CHANGED = /^LAFORGE_BRANCH_CHANGED *\r?\n/;

  // The desktop runner passes one string to cmd.exe or a POSIX shell.
  // Only this small subset of ref names can ever enter a command, even
  // when the name came from Git. No quoting or shell expansion required.
  function safeBranch(name) {
    return name.length > 0 && name.length <= 200 && !/^HEAD$/i.test(name) &&
      !name.includes('..') && name.split('/').every(part =>
        /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(part) && !/(?:\.|\.lock)$/i.test(part));
  }

  // Git -z gives paths verbatim, including tabs and newlines. Only the
  // final field (the branch listing) uses line endings.
  function parse(output) {
    const fields = output.split('\0');
    const branches = fields.pop().split(/\r?\n/).filter(Boolean);
    const groups = { Conflicts: [], Staged: [], Unstaged: [], Untracked: [] };
    let head, oid, upstream, delta, count = 0;
    const invalid = () => { throw new Error('Git returned incomplete status. Refresh before switching branches.'); };
    for (let i = 0; i < fields.length; i++) {
      const line = fields[i];
      if (line.startsWith('# ')) {
        if (line.startsWith('# branch.head ')) head = line.slice(14);
        if (line.startsWith('# branch.oid ')) oid = line.slice(13);
        if (line.startsWith('# branch.upstream ')) upstream = line.slice(18);
        const pair = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
        if (pair) delta = pair[1] + ' ahead · ' + pair[2] + ' behind';
        continue;
      }
      const type = line[0];
      const parts = { '1': 8, '2': 9, u: 10, '?': 1 }[type];
      if (!parts || line[1] !== ' ') invalid();
      const path = line.split(' ').slice(parts).join(' ');
      const previous = type === '2' ? fields[++i] : '';
      if (!path || (type === '2' && !previous)) invalid();
      count++;
      if (type === '?') groups.Untracked.push({ path });
      else if (type === 'u') groups.Conflicts.push({ path });
      else {
        const [index, tree] = line.slice(2, 4);
        if (index !== '.') groups.Staged.push({ path, previous, code: index });
        if (tree !== '.') groups.Unstaged.push({ path, code: tree });
      }
    }
    const initial = oid === '(initial)', detached = head === '(detached)';
    if (!head || !oid || (!initial && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(oid))) invalid();
    if (branches.some(line => !/^[*+ ] .+/.test(line))) invalid();
    if (!initial && !detached && !branches.includes('* ' + head)) invalid();
    const local = branches.filter(line => line.startsWith('  ')).map(line => line.slice(2));
    const current = detached ? 'Detached at ' + oid.slice(0, 8) : head;
    return { head, current, initial, local, groups, count, tracking: [upstream, delta].filter(Boolean).join(' · ') };
  }

  function create({ run, reference, refreshPanel, active, summaryChanged }) {
    const el = document.createElement('div');
    el.className = 'code-git';
    el.innerHTML = `
      <div class="code-git-head">
        <bdi id="code-git-current">Local branches</bdi>
        <button type="button" class="btn btn-sm" id="code-git-refresh">${Utils.icon('refresh')}Refresh</button>
      </div>
      <bdi id="code-git-track"></bdi>
      <p id="code-git-status" role="status"></p>
      <pre id="code-git-error" hidden></pre>
      <div id="code-git-controls" hidden>
        <label for="code-git-branches">Local branch</label>
        <div class="code-git-row">
          <select id="code-git-branches"></select>
          <button type="button" class="btn btn-sm" id="code-git-switch">Switch</button>
        </div>
        <label for="code-git-name">New branch</label>
        <form class="code-git-row" autocomplete="off">
          <input type="text" id="code-git-name" maxlength="200" placeholder="feature/name" spellcheck="false" aria-describedby="code-git-hint">
          <button type="submit" class="btn btn-sm" id="code-git-create">Create &amp; switch</button>
        </form>
        <div id="code-git-hint" role="status"></div>
      </div>
      <div id="code-git-files"></div>`;
    const get = key => el.querySelector('#code-git-' + key);
    const refresh = get('refresh'), controls = get('controls'), status = get('status');
    const branches = get('branches'), input = get('name'), files = get('files');
    let repo = null, busy = false, version = 0, lastBranch = '';

    function sync() {
      const locked = busy || !repo || repo.initial || !!repo.count;
      const name = input.value;
      const duplicate = repo && (name === repo.head || repo.local.includes(name));
      refresh.disabled = busy;
      branches.disabled = locked || !repo.local.some(safeBranch);
      get('switch').disabled = branches.disabled || !safeBranch(branches.value);
      input.disabled = locked;
      get('create').disabled = locked || !safeBranch(name) || duplicate;
      get('hint').textContent = locked || !name ? ''
        : duplicate ? 'That local branch already exists.'
        : safeBranch(name) ? '' : 'Use letters, digits, underscores, hyphens, dots and slashes. Start each part with a letter, digit or underscore.';
    }

    function invalidate(message, detail = '') {
      version++;
      const hadStatus = !!repo;
      repo = null;
      get('current').textContent = 'Local branches';
      get('track').textContent = '';
      controls.hidden = true;
      files.replaceChildren();
      status.textContent = message || 'Refresh to see the current branch and changes in this folder.';
      get('error').textContent = detail.slice(0, 1000);
      get('error').hidden = !detail;
      sync();
      if (hadStatus) summaryChanged?.();
    }

    function branchChanged() {
      repo = null;
      lastBranch = '';
      refreshPanel();
    }

    function show(snapshot) {
      // A terminal or another client can switch branches while the Git
      // panel is stale. Invalidate the same previews and reports as Switch.
      if (lastBranch && lastBranch !== snapshot.current) branchChanged();
      lastBranch = snapshot.current;
      repo = snapshot;
      repo.updated = Date.now();
      get('current').textContent = repo.current;
      get('track').textContent = repo.tracking;
      get('error').hidden = true;
      status.textContent = repo.initial ? 'Make the first commit in Terminal to enable branch controls.'
        : repo.count ? 'Commit or stash your changes before switching branches.'
        : 'Working tree clean.';
      controls.hidden = false;
      branches.replaceChildren(new Option('Choose a branch', ''));
      for (const name of repo.local) {
        const option = new Option(name, name);
        option.disabled = !safeBranch(name);
        branches.add(option);
      }
      if (!repo.local.some(safeBranch)) branches.options[0].text = repo.local.length ? 'Use Terminal for these names' : 'No other available branches';
      files.replaceChildren();
      const labels = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', T: 'Type changed' };
      for (const [group, rows] of Object.entries(repo.groups)) {
        if (!rows.length) continue;
        const heading = document.createElement('h3');
        heading.textContent = group + ' (' + rows.length + ')';
        files.append(heading);
        for (const { path, previous, code } of rows) {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'code-git-file';
          const label = (labels[code] || code || '') + (previous ? ' from ' + previous : '');
          row.title = 'Add ' + path + ' to prompt' + (label ? ' · ' + label : '');
          row.setAttribute('aria-label', row.title);
          row.innerHTML = `<bdi>${Utils.esc(path)}</bdi><span>${Utils.esc(labels[code] || code || '')}</span>${Utils.icon('plus')}`;
          row.addEventListener('click', () => {
            if (active() && repo === snapshot && !busy) reference(path);
          });
          files.append(row);
        }
      }
    }

    async function request(name = '', createBranch = false) {
      if (busy || !active()) return;
      const mutates = !!name;
      if (mutates && (!safeBranch(name) || !repo || repo.initial || repo.count || name === repo.head ||
          repo.local.includes(name) === createBranch)) return;
      // Recheck tracked changes after approval. Never force a checkout or
      // overwrite ignored files. Read back the actual branch in the same run.
      const command = mutates ? GIT + ' diff --quiet --no-ext-diff --no-textconv HEAD -- && ' +
        GIT + ' switch --quiet --no-guess --no-overwrite-ignore --no-recurse-submodules ' +
        (createBranch ? '--no-track -c ' : '') + name + ' && echo LAFORGE_BRANCH_CHANGED && ' + READ : READ;
      const options = mutates ? {
        mutates: true, title: (createBranch ? 'Create and switch to ' : 'Switch to ') + name + '?',
        detail: 'This updates the local working tree and refreshes Git status. Only switch branches in projects you trust.',
      } : { title: 'Refresh Git status?', detail: 'Read the working tree and local branches in this project.' };
      const token = ++version, before = status.textContent;
      busy = true;
      sync();
      status.textContent = mutates ? 'Switching branches…' : 'Checking Git status…';
      try {
        const result = await run(command, options);
        if (token !== version || !active()) return;
        if (!result) { status.textContent = before; return; }
        const stdout = result.stdout || '';
        const changed = mutates && (CHANGED.test(stdout) || result.exitCode === 0);
        if (changed) {
          if (createBranch) input.value = '';
          branchChanged();
        }
        const error = String(result.error || result.stderr || '').trim();
        if (result.timedOut || result.killed || result.signal) {
          invalidate('Git stopped before finishing. Refresh to check the current branch.');
        } else if (result.stdoutTruncated || result.stderrTruncated) {
          invalidate('Git output was cut short. Check the full status in Terminal.');
        } else if (result.exitCode !== 0 || result.error) {
          const message = /not a git repository/i.test(error) ? 'Open the root folder of a Git repository to see its branches.'
            : /git.+(not found|not recognized)|command not found.+git/i.test(error) ? 'Git was not found. Install Git or check your PATH.'
            : mutates && !changed ? 'Could not switch branches. Refresh and check for local changes.'
            : 'Could not read Git status. Refresh to try again.';
          invalidate(message, error);
        } else show(parse(stdout.replace(CHANGED, '')));
      } catch (err) {
        if (token === version && active()) invalidate(err?.message || 'Could not run Git. Refresh to try again.');
      } finally {
        busy = false;
        sync();
        if (active()) summaryChanged?.();
      }
    }

    refresh.addEventListener('click', () => request());
    branches.addEventListener('change', sync);
    get('switch').addEventListener('click', () => { if (branches.value) request(branches.value); });
    input.addEventListener('input', sync);
    el.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      if (input.value) request(input.value, true);
    });
    invalidate();
    return {
      el, focus: () => refresh.focus(), invalidate: () => invalidate('Project changed. Refresh to update Git status.'),
      get status() { return repo; },
    };
  }

  return { create };
})();
