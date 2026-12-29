/* A working copy of the app in one chat reply. Only an explicit Open
   starts a preview. Only Check & fix hands edited files back to chat. */
const AppWorkbench = (() => {
  let current = null;

  // Small UTF-8 source trees fit in a stored ZIP. The central directory
  // references each local header, and CRC-32 covers the exact source bytes.
  function zip(entries) {
    const local = [], directory = [], utf8 = new TextEncoder();
    let offset = 0, length = 0;
    for (const [path, source] of Object.entries(entries)) {
      const name = utf8.encode(path), bytes = utf8.encode(source);
      let crc = -1;
      for (const b of bytes) {
        crc ^= b;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      const header = new DataView(new ArrayBuffer(30));
      header.setUint32(0, 0x04034b50, true);
      header.setUint16(4, 20, true);
      header.setUint16(6, 0x800, true); // UTF-8 names
      header.setUint16(12, 33, true); // Jan 1, 1980 (ZIP epoch)
      header.setUint32(14, ~crc, true);
      header.setUint32(18, bytes.length, true);
      header.setUint32(22, bytes.length, true);
      header.setUint16(26, name.length, true);
      local.push(header.buffer, name, bytes);
      const record = new DataView(new ArrayBuffer(46));
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 20, true);
      new Uint8Array(record.buffer, 6, 26).set(new Uint8Array(header.buffer, 4));
      record.setUint32(42, offset, true);
      directory.push(record.buffer, name);
      offset += 30 + name.length + bytes.length;
      length += 46 + name.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, directory.length / 2, true);
    end.setUint16(10, directory.length / 2, true);
    end.setUint32(12, length, true);
    end.setUint32(16, offset, true);
    return new Blob([...local, ...directory, end.buffer], { type: 'application/zip' });
  }

  function project(files, checks, packages) {
    const readme = `LaForge app source

To open this copy, start a new NICE Chat. Choose Build and verify, then Full app.
Paste the entire contents of project.md into the message box and send it.
Review the checks and open the preview from the reply.

The app runs in LaForge's isolated runtime. Tests always use clean SQLite.
Opening a verified app in a saved chat keeps data on that device. A new
version starts a new database. This archive contains no saved data.
Review the exact dependencies before allowing a new npm installation.

view.js renders the interface. server.js handles actions.
checks.json lists the acceptance checks. dependencies.json lists the versions
provided by LaForge. After editing individual files outside LaForge, update
their matching code blocks in project.md before sending it.
`;
    const locked = {};
    for (const [name, pkg] of Object.entries(packages)) {
      if (AppNpm.parse(files)[name] === pkg.version) locked[name] = { version: pkg.version, integrity: pkg.integrity };
    }
    return zip({
      ...files,
      ...(Object.keys(locked).length ? { 'npm-integrity.json': JSON.stringify(locked, null, 2) + '\n' } : {}),
      'checks.json': JSON.stringify(checks, null, 2) + '\n',
      'dependencies.json': JSON.stringify({ ...AppAssets.versions, 'sql.js': AppAssets.sqlite }, null, 2) + '\n',
      'project.md': AppCheck.draft(files, checks),
      'README.txt': readme,
    });
  }

  function close() {
    const old = current;
    current = null;
    if (!old) return;
    old.stop();
    old.dialog.close?.();
    old.dialog.remove();
  }

  function open({ files, checks = [], passed, title, onRevise, packages = {}, storageScope, active = () => true }) {
    AppCheck.source(files);
    if (files['package.json'] !== undefined || Object.keys(packages).length) AppNpm.validate(files, packages);
    if (!Array.isArray(checks)) throw new Error('Expected a list of app checks.');
    close();
    const original = { ...files }, draft = { ...files };
    const names = Object.keys(draft);
    const dialog = document.createElement('dialog');
    dialog.className = 'nc-workbench';
    dialog.dataset.pane = 'preview';
    dialog.setAttribute('aria-labelledby', 'nc-workbench-title');
    const icon = name => Utils.icon(name, 'icon-sm');
    // All interpolated icons below are fixed. Project data goes only to
    // textContent, form values, the file archive, and the isolated runner.
    dialog.innerHTML = `
      <header class="aw-head">
        <span class="aw-mark" aria-hidden="true">${icon('code')}</span>
        <div class="aw-title">
          <h2 id="nc-workbench-title" dir="auto"></h2>
          <span class="aw-status" role="status"></span>
        </div>
        <button type="button" class="aw-deploy" aria-expanded="false" aria-controls="aw-publish">Deploy</button>
        <button type="button" class="aw-download" aria-label="Download project ZIP" title="Download project ZIP">${icon('arrow-left')}<span>Download ZIP</span></button>
        <button type="button" class="aw-close" aria-label="Close workbench" autofocus>${icon('x')}</button>
      </header>
      <section class="aw-publish" id="aw-publish" aria-label="Deploy app" hidden>
        <div class="aw-target">
          <select aria-label="Cloudflare Pages environment">
            <option value="preview">Pages preview</option>
            <option value="production">Production site</option>
          </select>
          <button type="button" class="aw-review">Review deployment</button>
          <button type="button" class="aw-check-status" hidden>Check status</button>
        </div>
        <p role="status" class="aw-result"></p>
        <a class="aw-site" target="_blank" rel="noopener noreferrer" hidden></a>
      </section>
      <div class="aw-switch" role="group" aria-label="Workspace">
        <button type="button" data-pane="preview" aria-pressed="true">${icon('play')}Preview</button>
        <button type="button" data-pane="files" aria-pressed="false">${icon('code')}Files</button>
      </div>
      <div class="aw-body">
        <section class="aw-preview" aria-label="App preview">
          <div class="aw-bar">
            <span class="aw-runtime"></span>
            <button type="button" class="aw-reset" title="Restart the preview with a fresh database">${icon('refresh')}Reset database</button>
          </div>
          <div class="aw-window">
            <div class="aw-mount"></div>
            <p class="aw-error" role="alert" hidden></p>
          </div>
        </section>
        <section class="aw-files" aria-label="Source files">
          <div class="aw-bar">
            <select aria-label="Project file"></select>
            <button type="button" class="aw-apply" title="Run the edited files with a fresh database" disabled>${icon('play')}Apply edits</button>
          </div>
          <textarea dir="ltr" wrap="off" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false"></textarea>
          <div class="aw-file-note"></div>
        </section>
      </div>
      <footer class="aw-foot">
        <p class="aw-hint" role="status"></p>
        <button type="button" class="aw-compare" aria-haspopup="dialog" title="Recheck these files on this device with a fresh database">${icon('monitor')}Check layouts</button>
        <button type="button" class="aw-revise" title="Prepare a chat draft with these files and checks">${icon('check')}Check &amp; fix</button>
      </footer>
      <div class="aw-confirm" hidden>
        <p>Closing will discard your edits here. The original chat will stay unchanged.</p>
        <button type="button" class="aw-keep">Keep editing</button>
        <button type="button" class="aw-discard">Discard edits</button>
      </div>`;
    const find = selector => dialog.querySelector(selector);
    const editor = find('textarea'), select = find('.aw-files select'), mount = find('.aw-mount');
    const hint = find('.aw-hint'), error = find('.aw-error'), runtime = find('.aw-runtime');
    const status = find('.aw-status'), confirm = find('.aw-confirm'), revise = find('.aw-revise');
    const heading = find('h2'), compare = find('.aw-compare');
    compare.hidden = !checks.length;
    heading.textContent = title || 'App workbench';
    heading.title = heading.textContent;
    const canRevise = typeof onRevise === 'function';
    revise.hidden = !canRevise;
    for (const name of [...names, 'checks.json']) select.add(new Option(name, name));
    select.value = 'view.js';

    const deploy = find('.aw-deploy'), publish = find('.aw-publish'), review = find('.aw-review');
    const target = find('.aw-target select'), result = find('.aw-result'), site = find('.aw-site');
    const statusButton = find('.aw-check-status'), life = new AbortController();
    let controller, session, previewed = original, loading = false, databaseKey = null;
    let storageMessage = '', busy = false, receipt = null, saving = false;
    const packageList = Object.entries(packages).map(([name, pkg]) => name + '@' + pkg.version).join(', ');
    const changed = source => names.some(name => draft[name] !== source[name]);
    const stop = () => {
      controller?.abort();
      session?.close();
      session = null;
      mount.replaceChildren();
    };
    let closeComparison;
    const state = current = { dialog, stop() { life.abort(); closeComparison?.(); stop(); } };
    const isHere = () => current === state && !life.signal.aborted && active();
    // A sign-in or removal in another window invalidates this card's owner.
    if (typeof ChatStore !== 'undefined') document.addEventListener(ChatStore.EVENT, () => {
      if (current === state && !active()) close();
    }, { signal: life.signal });
    const deployable = () => passed === true && checks.length > 0 && !changed(original) && !changed(previewed);
    const describe = () => {
      result.textContent = (target.value === 'production'
        ? 'Production replaces the entire connected site.'
        : 'Anyone with the preview URL can open the app.') +
        ' The source and packages will be public. Each visitor starts with a separate database in their browser. No saved data is uploaded.';
    };

    // The frame announces completed actions. Keep storage progress readable
    // without speaking over it or re-announcing unchanged live regions.
    function updateText(node, text) {
      if (node.textContent !== text) node.textContent = text;
    }

    function refresh() {
      const edited = changed(original), pending = changed(previewed);
      const ok = !edited && passed === true && checks.length > 0;
      if (status.dataset.passed !== String(ok)) status.dataset.passed = String(ok);
      updateText(status, edited ? 'Edited · Recheck needed'
        : ok ? checks.length + (checks.length === 1 ? ' check passed' : ' checks passed')
        : checks.length ? 'Checks need attention' : 'No checks yet');
      updateText(runtime, loading ? 'Starting preview…' : !error.hidden ? 'Preview failed'
        : pending ? 'Earlier version' : storageMessage || 'Temporary database');
      find('.aw-apply').disabled = !pending || busy || saving;
      find('.aw-reset').disabled = loading || busy || saving;
      deploy.disabled = !deployable() || busy;
      deploy.title = deployable() ? 'Publish with Cloudflare Pages' : 'Check the current files before deployment';
      if (!deployable()) { publish.hidden = true; deploy.setAttribute('aria-expanded', 'false'); }
      target.disabled = busy;
      review.disabled = busy || !deployable() || !statusButton.hidden;
      statusButton.disabled = busy;
      compare.disabled = busy;
      revise.disabled = busy || saving;
      editor.readOnly = busy || select.value === 'checks.json';
      find('.aw-file-note').textContent = editor.readOnly ? 'Read-only · Original checks'
        : pending ? 'Edited previews start with a temporary database.'
        : 'Changes stay in this window until you download or send them to chat.';
      updateText(hint, edited ? 'Check & fix verifies edits in a new database.'
        : packageList ? 'Installed · ' + packageList
        : canRevise ? 'Check & fix opens a draft in NICE Chat for review.' : 'Download the ZIP to keep your files.');
      for (const option of select.options) {
        const name = option.value;
        option.textContent = name + (draft[name] !== original[name] ? ' •' : '');
      }
    }

    function chooseFile() {
      const name = select.value;
      editor.readOnly = name === 'checks.json';
      editor.value = editor.readOnly ? JSON.stringify(checks, null, 2) : draft[name];
      editor.setAttribute('aria-label', editor.readOnly ? 'View checks.json' : 'Edit ' + name);
      editor.scrollTop = editor.scrollLeft = 0;
      refresh();
    }

    function pane(name) {
      dialog.dataset.pane = name;
      for (const b of dialog.querySelectorAll('.aw-switch button')) b.setAttribute('aria-pressed', String(b.dataset.pane === name));
    }

    // A separate clean run of the draft, never a capture of the user's live
    // database. The screenshots live only for this dialog's lifetime.
    compare.onclick = async () => {
      if (busy || !isHere() || closeComparison || !checks.length) return;
      const local = new AbortController(), { signal } = local;
      const snapshot = { ...draft };
      const fresh = () => !signal.aborted && isHere() && !changed(snapshot);
      const panel = document.createElement('dialog');
      panel.className = 'aw-layouts';
      panel.setAttribute('aria-labelledby', 'aw-layouts-title');
      panel.innerHTML = `
        <header class="aw-head">
          <h2 id="aw-layouts-title">Layout comparison</h2>
          <button type="button" class="aw-close" aria-label="Close comparison" autofocus>${icon('x')}</button>
        </header>
        <div class="aw-description">
          <p role="status">Checking desktop and mobile layouts…</p>
          <span>These checks use your current files and a fresh database. Screenshots stay on this device.</span>
        </div>
        <div class="aw-shots" hidden></div>
        <button type="button" class="aw-back" hidden>${icon('arrow-left')}Back to comparison</button>
        <div class="aw-detail" role="region" tabindex="0" hidden></div>`;
      const note = panel.querySelector('[role="status"]'), shots = panel.querySelector('.aw-shots');
      const detail = panel.querySelector('.aw-detail'), back = panel.querySelector('.aw-back');
      const description = panel.querySelector('.aw-description'), title = panel.querySelector('h2');
      const dismiss = panel.querySelector('.aw-close');
      const done = closeComparison = () => {
        if (signal.aborted) return;
        local.abort();
        closeComparison = null;
        panel.close?.();
        panel.remove();
        shots.replaceChildren();
        detail.replaceChildren();
        if (isHere()) compare.focus();
      };
      dismiss.onclick = done;
      panel.onclose = done;
      panel.oncancel = e => {
        e.preventDefault();
        if (detail.hidden) done(); else back.click();
      };
      dialog.appendChild(panel);
      if (panel.showModal) panel.showModal(); else panel.setAttribute('open', '');
      dismiss.focus();
      try {
        if (snapshot['package.json'] !== original['package.json'])
          throw new Error('Use Check & fix to review and install changed dependencies.');
        let capture, failure;
        try {
          await AppCheck.recheck(snapshot, checks, packages, {
            active: fresh, signal, onVisual: pair => { if (fresh()) capture = pair; },
            onQueue: () => updateText(note, 'Queued · Waiting for a build slot…'),
            onStart: () => updateText(note, 'Checking desktop and mobile layouts…'),
          });
        } catch (e) {
          // Only an explicit failing pair identifies the screen that failed.
          // Never show a passing initial view for a later failed check.
          if (!capture?.error) throw e;
          failure = e.message || 'Layout check failed. Use Check & fix to repair this app.';
        }
        if (!fresh()) return;
        for (const [device, size] of [['Desktop', '1280 × 800'], ['Mobile', '390 × 844']]) {
          const src = capture?.[device.toLowerCase()];
          if (typeof src !== 'string' || !src.startsWith('data:image/png;base64,'))
            throw new Error('Could not display both screenshots. Try checking layouts again.');
          const button = document.createElement('button'), image = document.createElement('img');
          button.type = 'button';
          button.setAttribute('aria-label', 'Inspect ' + device.toLowerCase() + ' screenshot');
          button.textContent = device + ' · ' + size;
          image.alt = device + ' screenshot, ' + size;
          image.src = src;
          button.appendChild(image);
          button.onclick = () => {
            shots.hidden = description.hidden = true;
            title.textContent = button.textContent;
            detail.setAttribute('aria-label', image.alt + ' at full size');
            detail.replaceChildren(image.cloneNode());
            back.hidden = detail.hidden = false;
            detail.scrollTop = detail.scrollLeft = 0;
            detail.focus();
            back.onclick = () => {
              detail.replaceChildren();
              back.hidden = detail.hidden = true;
              shots.hidden = description.hidden = false;
              title.textContent = 'Layout comparison';
              button.focus();
            };
          };
          shots.appendChild(button);
        }
        await Promise.all([...shots.querySelectorAll('img')].map(image => image.decode?.()));
        if (!fresh()) return;
        shots.hidden = false;
        note.textContent = failure ? capture.label + ' · ' + failure
          : 'Checks passed · ' + capture.label + '. Select a screenshot to inspect it at full size.';
      } catch (e) {
        if (fresh()) note.textContent = e.message || 'Could not check layouts. Please try again.';
      }
    };

    async function start(source) {
      stop();
      controller = new AbortController();
      const { signal } = controller;
      previewed = { ...source };
      loading = true;
      storageMessage = '';
      saving = false;
      databaseKey = null;
      error.hidden = true;
      refresh();
      try {
        if (storageScope && passed && names.every(name => original[name] === previewed[name])) {
          const key = await AppData.key(original, packages, storageScope);
          if (signal.aborted || !isHere()) return;
          databaseKey = key;
        }
        const opened = await AppRunner.open({ ...previewed }, {
          mount, signal, packages, storageKey: databaseKey,
          onStorage(kind, message) {
            if (signal.aborted || !isHere()) return;
            saving = kind === 'saving';
            storageMessage = message || 'Saved on this device';
            if (kind === 'error') { error.hidden = false; error.textContent = message; }
            refresh();
          },
        });
        if (signal.aborted) { opened.close(); return; }
        session = opened;
      } catch (e) {
        if (signal.aborted) return;
        error.textContent = e?.message || 'Could not start this preview. Review the files and try again.';
        error.hidden = false;
      } finally {
        if (!signal.aborted) { loading = false; refresh(); }
      }
    }

    function askClose() {
      if (!changed(original)) { close(); return; }
      confirm.hidden = false;
      find('.aw-foot').hidden = true;
      find('.aw-keep').focus();
    }

    function keep() {
      confirm.hidden = true;
      find('.aw-foot').hidden = false;
      find('.aw-close').focus();
    }

    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (confirm.hidden) askClose(); else keep();
    });
    dialog.addEventListener('close', () => { if (current === state) close(); });
    find('.aw-close').onclick = askClose;
    find('.aw-keep').onclick = keep;
    find('.aw-discard').onclick = close;
    for (const b of dialog.querySelectorAll('.aw-switch button')) b.onclick = () => pane(b.dataset.pane);
    select.onchange = chooseFile;
    editor.oninput = () => {
      if (editor.readOnly) return;
      closeComparison?.();
      draft[select.value] = editor.value;
      refresh();
    };
    const valid = () => {
      try { AppCheck.source(draft); return true; }
      catch (e) { hint.textContent = e.message; return false; }
    };
    find('.aw-apply').onclick = () => {
      if (!valid()) return;
      if (draft['package.json'] !== original['package.json']) {
        hint.textContent = 'Use Check & fix to review and install changed dependencies.';
        return;
      }
      pane('preview');
      start(draft);
    };
    find('.aw-reset').onclick = async () => {
      if (databaseKey) {
        const key = databaseKey;
        const ok = await Confirm.ask({
          title: 'Reset the saved database?',
          message: 'This removes the data for this app version on this device. The source and other app versions stay unchanged.',
          confirm: 'Reset saved data', danger: true, signal: life.signal,
        });
        if (!ok || !isHere() || key !== databaseKey) return;
        stop();
        loading = true;
        refresh();
        try { await AppData.clear(key); }
        catch (e) {
          loading = false;
          error.textContent = e.message;
          error.hidden = false;
          refresh();
          return;
        }
        if (!isHere()) return;
      }
      start(previewed);
    };

    deploy.onclick = () => {
      publish.hidden = !publish.hidden;
      deploy.setAttribute('aria-expanded', String(!publish.hidden));
      if (!publish.hidden) {
        if (!result.textContent) describe();
        target.focus();
      }
    };
    target.onchange = () => {
      receipt = null;
      statusButton.hidden = site.hidden = true;
      describe();
    };
    async function submit(checkOnly) {
      if (busy || !isHere() || !deployable() || (!checkOnly && !statusButton.hidden)) return;
      busy = true;
      refresh();
      const options = { signal: life.signal, active: isHere };
      const onStatus = text => { if (isHere()) result.textContent = text; };
      try {
        if (checkOnly) {
          if (!receipt) return;
          onStatus('Checking Cloudflare Pages…');
          receipt = await AppPublish.status(receipt, options);
        } else {
          site.hidden = statusButton.hidden = true;
          const environment = target.value;
          const snapshot = structuredClone({ files: original, packages });
          await AppCheck.recheck(snapshot.files, checks, snapshot.packages, {
            ...options,
            onQueue: () => onStatus('Queued · Waiting for a build slot…'),
            onStart: () => onStatus('Rechecking these files with a clean database…'),
          });
          if (!isHere() || !deployable()) return;
          receipt = await AppPublish.publish({ ...snapshot, ...options, environment, onStatus });
        }
        if (!isHere()) return;
        if (!receipt) { onStatus('Canceled. No deployment was sent.'); return; }
        const { project, live, url, status, deploymentId } = receipt;
        onStatus(live ? project + ' · ' + receipt.environment + ' is live.' :
          project + ' · ' + status + ' · ' + deploymentId);
        statusButton.hidden = live || ['failure', 'canceled', 'skipped'].includes(status);
        site.hidden = !live || !url;
        if (!site.hidden) { site.href = url; site.textContent = url; }
      } catch (e) {
        if (isHere()) onStatus(e.message || 'Could not confirm deployment. Check Pages before trying again.');
      } finally {
        busy = false;
        if (current === state) refresh();
      }
    }
    review.onclick = () => submit(false);
    statusButton.onclick = () => submit(true);
    find('.aw-download').onclick = async () => {
      if (!valid()) return;
      try {
        if (await Utils.saveFile('laforge-app.zip', project(draft, checks, packages))) hint.textContent = 'Project ZIP prepared with source, checks and instructions.';
      } catch { hint.textContent = 'Could not download this project. Try again.'; }
    };
    revise.onclick = () => {
      if (!valid()) return;
      try {
        if (onRevise({ ...draft }) === false) {
          hint.textContent = 'Could not add this app to chat. Download your edits before closing and check for an existing draft.';
          return;
        }
        close();
      } catch (e) { hint.textContent = e.message || 'Could not prepare a draft.'; }
    };

    document.body.appendChild(dialog);
    if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
    chooseFile();
    start(draft);
    return true;
  }

  return { open, close };
})();
if (typeof window !== 'undefined') window.AppWorkbench = AppWorkbench;
