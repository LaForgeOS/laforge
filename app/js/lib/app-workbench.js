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

  function project(files, checks) {
    const readme = `LaForge app source

To open this copy, start a new NICE Chat. Choose Build and verify, then Full app.
Paste the entire contents of project.md into the message box and send it.
Review the checks and open the preview from the reply.

The app runs in LaForge's isolated runtime. Each new preview starts with a
temporary SQLite database initialized from schema.sql. The ZIP contains the
source and checks only. Changes made to preview data are discarded.

view.js renders the interface. server.js handles actions.
checks.json lists the acceptance checks. dependencies.json lists the versions
provided by LaForge. After editing individual files outside LaForge, update
their matching code blocks in project.md before sending it.
`;
    return zip({
      ...files,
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

  function open({ files, checks = [], passed, title, onRevise }) {
    AppCheck.source(files);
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
        <button type="button" class="aw-download" aria-label="Download project ZIP" title="Download project ZIP">${icon('arrow-left')}<span>Download ZIP</span></button>
        <button type="button" class="aw-close" aria-label="Close workbench" autofocus>${icon('x')}</button>
      </header>
      <div class="aw-switch" role="group" aria-label="Workspace">
        <button type="button" data-pane="preview" aria-pressed="true">${icon('play')}Preview</button>
        <button type="button" data-pane="files" aria-pressed="false">${icon('code')}Files</button>
      </div>
      <div class="aw-body">
        <section class="aw-preview" aria-label="App preview">
          <div class="aw-bar">
            <span class="aw-runtime" role="status"></span>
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
        <button type="button" class="aw-revise" title="Prepare a chat draft with these files and checks">${icon('check')}Check &amp; fix</button>
      </footer>
      <div class="aw-confirm" hidden>
        <p>Closing will discard your edits here. The original chat will stay unchanged.</p>
        <button type="button" class="aw-keep">Keep editing</button>
        <button type="button" class="aw-discard">Discard edits</button>
      </div>`;
    const find = selector => dialog.querySelector(selector);
    const editor = find('textarea'), select = find('select'), mount = find('.aw-mount');
    const hint = find('.aw-hint'), error = find('.aw-error'), runtime = find('.aw-runtime');
    const status = find('.aw-status'), confirm = find('.aw-confirm'), revise = find('.aw-revise');
    const heading = find('h2');
    heading.textContent = title || 'App workbench';
    heading.title = heading.textContent;
    const canRevise = typeof onRevise === 'function';
    revise.hidden = !canRevise;
    for (const name of [...names, 'checks.json']) select.add(new Option(name, name));
    select.value = 'view.js';

    let controller, session, previewed = original, loading = false;
    const changed = source => names.some(name => draft[name] !== source[name]);
    const stop = () => {
      controller?.abort();
      session?.close();
      session = null;
      mount.replaceChildren();
    };
    const state = current = { dialog, stop };

    function refresh() {
      const edited = changed(original), pending = changed(previewed);
      const ok = !edited && passed === true && checks.length > 0;
      status.dataset.passed = String(ok);
      status.textContent = edited ? 'Edited · Recheck needed'
        : ok ? checks.length + (checks.length === 1 ? ' check passed' : ' checks passed')
        : checks.length ? 'Checks need attention' : 'No checks yet';
      runtime.textContent = loading ? 'Starting preview…' : !error.hidden ? 'Preview failed'
        : pending ? 'Earlier version' : 'Temporary database';
      find('.aw-apply').disabled = !pending;
      find('.aw-reset').disabled = loading;
      find('.aw-file-note').textContent = editor.readOnly ? 'Read-only · Original checks'
        : pending ? 'Applying edits resets the preview database.'
        : 'Changes stay in this window until you download or send them to chat.';
      hint.textContent = canRevise ? 'Check & fix opens a draft in NICE Chat for review.'
        : 'Download the ZIP to keep your files.';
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

    async function start(source) {
      stop();
      controller = new AbortController();
      const { signal } = controller;
      previewed = { ...source };
      loading = true;
      error.hidden = true;
      refresh();
      try {
        const opened = await AppRunner.open({ ...previewed }, { mount, signal });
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
      draft[select.value] = editor.value;
      refresh();
    };
    const valid = () => {
      try { AppCheck.source(draft); return true; }
      catch (e) { hint.textContent = e.message; return false; }
    };
    find('.aw-apply').onclick = () => {
      if (!valid()) return;
      pane('preview');
      start(draft);
    };
    find('.aw-reset').onclick = () => start(previewed);
    find('.aw-download').onclick = async () => {
      if (!valid()) return;
      try {
        if (await Utils.saveFile('laforge-app.zip', project(draft, checks))) hint.textContent = 'Project ZIP prepared with source, checks and instructions.';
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
