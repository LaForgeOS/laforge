/* ═══════════════════════════════════════════════════════════════════
   LaForge — Remote View
   On the computer (desktop app): pair a phone or tablet with a QR code, and
   see or remove the paired ones. On a phone or tablet, follow Code on
   a paired computer, send messages, answer questions and view results.
   The pairing and the encrypted channel are lib/remote.js.
═══════════════════════════════════════════════════════════════════ */

const RemoteView = (() => {
  const title = 'Remote';
  const QR_SRC = './vendor/qrcode-generator-2.0.4.js';
  const ANSWER_MS = 6000;   // how long the computer has to answer before it reads as away
  const RETRY_MS = 5000;    // how often a computer that isn't answering is tried again
  const QUIET_MS = 20000;   // how long without a word from it before it is asked if it is there

  let _el = null;
  let _pairing = null;     // the computer's open pairing: { pair, link }
  let _tick = 0;
  let _offChanged = null;

  // The phone's side
  let _link = null;
  let _hostPair = null;
  let _snap = null;
  let _status = '';        // '', 'waiting', 'live', 'away', 'refused'
  let _note = '';
  let _awayTimer = 0;
  let _heard = 0;          // when the computer last said something
  let _lost = false;       // this device's own connection is down
  let _retry = 0;
  let _answered = null;    // the question an answer was just sent for: its buttons wait for the computer
  let _out = null;         // the message last sent, until the computer says it has it: { id, text, back, note }
  let _outSeq = 0;
  let _as;                 // the account the page is open for: its id, '' for none, undefined until it is known
  let _offUser = null;
  let _joinSeq = 0;
  let _tools = null;
  let _fresh = false;      // Only a new snapshot restores tools after a disconnect.
  let _draft = null;       // One unsent Remote message while visiting Code chat.

  const _esc = (s) => Utils.esc(String(s == null ? '' : s));
  const _attr = (s) => Utils.escAttr(String(s == null ? '' : s));
  const _desktop = () => !!(window.NiceDesktop && window.NiceDesktop.isDesktop);
  const _native = () => typeof NativeApp !== 'undefined' && NativeApp.isApp();
  const _user = () => (typeof State !== 'undefined' && State.get('user')) || null;

  function render(el) {
    _el = el;
    if (_desktop()) _renderHost();
    else _renderRemote();
  }

  function destroy() {
    const text = _el?.querySelector('.remote-native #remote-input')?.value;
    if (text && _hostPair && _snap?.folder && _as && _as === _account()) {
      _dropDraft();
      _draft = { text, pair: _hostPair.id, user: _as, folder: _snap.folder };
      State.on('user', _checkDraftOwner);
    }
    _disposeTools();
    if (_tick) { clearInterval(_tick); _tick = 0; }
    if (_offChanged) { _offChanged(); _offChanged = null; }
    if (_awayTimer) { clearTimeout(_awayTimer); _awayTimer = 0; }
    if (_retry) { clearInterval(_retry); _retry = 0; }
    if (_link) { _link.close(); _link = null; }
    if (_offUser) { _offUser(); _offUser = null; }
    _joinSeq++;
    document.removeEventListener('visibilitychange', _onVisible);
    _el = null;
  }

  /* ── The computer ──────────────────────────────────────────────── */

  function _renderHost() {
    if (!_offChanged) {
      const on = () => { if (_el && _desktop()) _paintHost(); };
      document.addEventListener(RemoteHost.CHANGED, on);
      _offChanged = () => document.removeEventListener(RemoteHost.CHANGED, on);
    }
    _paintHost();
  }

  function _paintHost() {
    if (!_el) return;
    // RemoteHost's sweep also stops listening for a code that ran out.
    RemoteHost.sweep();
    // The devices of whoever is signed in: not those paired by someone else
    // who uses this computer.
    const user = _user();
    const paired = Remote.pairs().filter(p => p.role === 'remote' && !p.pending && user && (!p.user || p.user === user.id));
    const open = _pairing && _pairing.pair.expires > Date.now() && Remote.pairs().some(p => p.id === _pairing.pair.id && p.pending) ? _pairing : null;
    if (!open) _pairing = null;
    _el.innerHTML = `
      <div class="remote-page">
        <p class="remote-lead">Work Code on this computer from your phone or tablet. It sends messages, follows the work and answers Code's questions; everything runs here, in the folder open in Code, with the same permissions. Messages are encrypted between your devices, so LaForge's servers only pass them along.</p>
        ${!user ? '<p class="remote-note">Sign in to LaForge to pair a phone or see the paired ones.</p>' : open ? _pairingHTML(open) : '<button type="button" class="btn btn-primary btn-sm" id="remote-pair">Pair a phone or tablet</button>'}
        ${!user ? '' : `<h2 class="remote-h">Paired devices</h2>
        ${paired.length ? `<ul class="remote-list">${paired.map(p => `
          <li class="remote-row">
            <span class="remote-row-name">${_esc(p.name || 'Phone')}</span>
            <span class="remote-row-meta">${p.last ? 'Last used ' + _esc(Utils.timeAgo ? Utils.timeAgo(new Date(p.last).toISOString()) : new Date(p.last).toLocaleString()) : 'Paired'}</span>
            <button type="button" class="btn btn-sm" data-forget="${_attr(p.id)}">Remove</button>
          </li>`).join('')}</ul>` : '<p class="remote-note">None yet. A removed device can\'t reach this computer again until you pair it anew.</p>'}`}
      </div>`;
    const btn = _el.querySelector('#remote-pair');
    if (btn) btn.addEventListener('click', _startPairing);
    const cancel = _el.querySelector('#remote-pair-cancel');
    // Called off at RemoteHost, which holds the channel: the code is
    // forgotten and nothing more is heard from it or sent to it.
    if (cancel) cancel.addEventListener('click', () => { const was = _pairing; _pairing = null; if (was) RemoteHost.cancel(was.pair.id); _paintHost(); });
    _el.querySelectorAll('[data-forget]').forEach(b => b.addEventListener('click', (e) => { if (Utils.secondPress(e) !== 2) RemoteHost.forget(b.dataset.forget); }));
    if (open) _drawQR(open.link);
    if (_tick) { clearInterval(_tick); _tick = 0; }
    if (open) _tick = setInterval(() => { if (!_pairing || _pairing.pair.expires <= Date.now()) _paintHost(); else _paintLeft(); }, 1000);
    // Said from the first moment, not a second later.
    if (open) _paintLeft();
  }

  function _pairingHTML() {
    return `
      <div class="remote-pairing">
        <div class="remote-qr" id="remote-qr" role="img" aria-label="Pairing code"></div>
        <ol class="remote-steps">
          <li>Install LaForge on your phone or tablet and sign in with the same account.</li>
          <li>Open the Camera, point it at this code, and tap the LaForge link that appears.</li>
        </ol>
        <p class="remote-note" id="remote-left"></p>
        <button type="button" class="btn btn-sm" id="remote-pair-cancel">Cancel</button>
      </div>`;
  }

  function _paintLeft() {
    const left = _el && _el.querySelector('#remote-left');
    if (!left || !_pairing) return;
    const s = Math.max(0, Math.round((_pairing.pair.expires - Date.now()) / 1000));
    // The code carries the pairing's own key, which stays in use: any phone
    // signed in to this account that has it can work Code here until the
    // pairing is removed, not only the first.
    left.textContent = `This code works for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} more. Any phone signed in to your account that has it can work Code here until you remove it under Paired devices, so show it only to your own.`;
  }

  async function _startPairing() {
    try { _pairing = await RemoteHost.pair(); }
    catch (e) {
      if (typeof Notify !== 'undefined') Notify.send({ title: 'Couldn\'t start pairing', message: e.message || String(e), type: 'error' });
      return;
    }
    _paintHost();
  }

  function _loadQR() {
    if (typeof qrcode !== 'undefined') return Promise.resolve();
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = QR_SRC;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('The pairing code could not load.'));
      document.head.appendChild(s);
    });
  }

  async function _drawQR(link) {
    try { await _loadQR(); } catch (e) { const box = _el && _el.querySelector('#remote-qr'); if (box) box.textContent = e.message; return; }
    const box = _el && _el.querySelector('#remote-qr');
    if (!box) return;
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
    const size = n + 8;
    box.innerHTML = `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" aria-hidden="true"><rect width="${size}" height="${size}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
    _paintLeft();
  }

  /* ── The phone ─────────────────────────────────────────────────── */

  function _renderRemote() {
    const hosts = Remote.pairs().filter(p => p.role === 'host');
    if (!hosts.length) { _paintNoHost(); return; }
    const host = hosts.find(p => _hostPair && p.id === _hostPair.id) || hosts[hosts.length - 1];
    _followUser();
    if (!_link || !_hostPair || _hostPair.id !== host.id) _connect(host);
    else _paintRemote();
    document.addEventListener('visibilitychange', _onVisible);
  }

  // The account signed in here, as _as keeps it.
  const _account = () => { const u = typeof State !== 'undefined' ? State.get('user') : null; return u === undefined ? undefined : u ? u.id : ''; };

  function _dropDraft() {
    if (!_draft) return;
    State.off('user', _checkDraftOwner);
    _draft = null;
  }
  function _checkDraftOwner() {
    if (_draft && _account() !== _draft.user) _dropDraft();
  }

  // Signed out, or in as someone else, while the page is open: what it
  // shows goes, and the computer is asked again for whoever it is now.
  function _followUser() {
    _as = _account();
    if (_offUser || typeof State === 'undefined' || !State.on) return;
    const on = () => {
      const now = _account();
      if (now === _as) return;
      _as = now;
      if (_hostPair && _el) _connect(_hostPair);
    };
    State.on('user', on);
    _offUser = () => State.off('user', on);
  }

  function _paintNoHost() {
    _dropDraft();
    _disposeTools();
    // Only the app can take a pairing code (it is a link that opens the app),
    // so a phone's browser is told where Remote is, not steps that can't work.
    if (!_native()) {
      _el.innerHTML = `
      <div class="remote-page remote-pair">
        <h2 class="remote-pair-title">Remote is in the LaForge app</h2>
        <p class="remote-lead">Open LaForge on your phone or tablet to message Code on your computer, follow its work and answer its questions.</p>
      </div>`;
      return;
    }
    // Under the page's own name (Remote), so a heading, not a second title,
    // and left-aligned: three steps read down the left edge.
    _el.innerHTML = `
      <div class="remote-page remote-pair">
        ${_chatLink()}
        <h2 class="remote-pair-title">Pair this device with your computer</h2>
        <p class="remote-lead">Follow a project, message Code and see shared Git status, test results and diagnostics here.</p>
        <ol class="remote-steps">
          <li>On your computer, open LaForge and choose Remote in the account menu.</li>
          <li>Click Pair a phone or tablet.</li>
          <li>Open the Camera on this device, point it at the code and tap the LaForge link.</li>
        </ol>
      </div>`;
  }

  async function _connect(host) {
    if (_link) { _link.close(); _link = null; }
    const input = _el?.querySelector('.remote-native #remote-input');
    if (input) input.value = '';
    if (_draft && _draft.pair !== host.id) _dropDraft();
    _hostPair = host;
    _snap = null;
    _note = '';
    _answered = null;
    _out = null;
    _lost = false;
    const seq = ++_joinSeq;
    // Whose device this is comes first: signed out, or signed in as someone
    // else than the computer it was paired with, it asks for nothing. A
    // session still being restored is waited for (_followUser).
    const account = _account();
    if (account === '' || (account && host.user && host.user !== account)) {
      _note = account ? 'This device and your computer are signed in to different LaForge accounts.' : 'Sign in to LaForge on this device first, with the same account as your computer.';
      _setStatus('refused');
      return;
    }
    _setStatus('waiting');
    if (account === undefined && typeof State !== 'undefined' && State.on) return;
    if (!_retry) _retry = setInterval(_tryAgain, RETRY_MS);
    const mine = () => seq === _joinSeq;
    try {
      const link = await Remote.connect(host, (body) => { if (mine()) _onBody(body); }, (s) => {
        if (!mine()) return;
        const back = _lost;
        _lost = s === 'down';
        if (_status !== 'refused' && (_lost || back)) _setStatus(_lost ? 'away' : 'waiting');
        if (!_lost) _ask({ t: 'hello', device: _deviceName() });
      });
      if (!mine()) { link.close(); return; }
      _link = link;
    } catch (e) {
      if (!mine()) return;
      _note = e.message || String(e);
      _setStatus('away');
    }
  }

  // A computer that isn't answering, or turned this device away, is tried
  // again every few seconds, so the phone comes back by itself once
  // LaForge is open there and signed in to the same account. Only while the
  // page is in front. It is sent past _ask, which would start the wait for
  // an answer over each time. One that has said nothing for a while is asked
  // if it is there: one gone to sleep doesn't say goodbye.
  function _tryAgain() {
    if (!_link || !_hostPair || document.visibilityState === 'hidden') return;
    if (_status === 'live') {
      if (navigator.onLine === false) _setStatus('away');
      else if (!_awayTimer && Date.now() - _heard > QUIET_MS) _ask({ t: 'get' });
      return;
    }
    if (_status === 'away') _paintRemote();
    if (!['away', 'refused'].includes(_status)) return;
    const user = _user();
    _link.send({ t: 'hello', device: _deviceName(), user: user ? user.id : '' });
  }

  function _deviceName() {
    const ua = navigator.userAgent || '';
    return /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android phone' : 'Browser';
  }

  // Everything the phone says carries its account; the computer checks it.
  function _ask(body) {
    if (!_link) return;
    const user = _user();
    const went = _link.send({ ...body, user: user ? user.id : '' });
    // A message that could not be sent goes back in the box.
    if (body.t === 'send') Promise.resolve(went).then((ok) => { if (ok === false && _out && _out.id === body.id) { _giveBack('That message didn\'t go. Send it again.'); _paintRemote(); } }, () => {});
    if (_awayTimer) clearTimeout(_awayTimer);
    _awayTimer = setTimeout(() => {
      _awayTimer = 0;
      if (_status === 'refused') return;
      // No word from the computer: an answer just tapped can be given
      // again, and a message that may not have arrived is handed back.
      _answered = null;
      _giveBack('That message may not have reached Code. Look at the thread before you send it again.');
      _setStatus('away');
    }, ANSWER_MS);
  }

  // The message last sent goes back in the box, unless something has been
  // typed there since. It stays known, in case the computer says late that
  // it did arrive.
  function _giveBack(note) {
    if (!_out || _out.back) return;
    _out.back = true;
    if (note) { _note = note; _out.note = note; }
    const input = _el && _el.querySelector('#remote-input');
    if (input && !input.value.trim()) input.value = _out.text;
  }

  // The computer's word on a message: it has it, or why not.
  function _onSent(body) {
    if (body.why) _note = String(body.why);
    if (!_out || String(body.id || '') !== _out.id) return;
    if (body.why) _giveBack();
    else if (_out.back) {
      // It arrived after all: what was handed back is taken out again.
      const input = _el && _el.querySelector('#remote-input');
      if (input && input.value === _out.text) input.value = '';
      if (_out.note && _note === _out.note) _note = '';
    }
    _out = null;
  }

  function _onVisible() {
    if (document.visibilityState === 'visible' && _link) _ask({ t: 'get' });
  }

  function _onBody(body) {
    _heard = Date.now();
    // LaForge was opened again on the computer: what is on screen is from
    // before, so it is asked for anew.
    if (body.t === 'here') {
      _fresh = false;
      _tools?.paint();
      _ask({ t: 'hello', device: _deviceName() });
      return;
    }
    if (_awayTimer) { clearTimeout(_awayTimer); _awayTimer = 0; }
    if (body.t === 'refused') {
      // Nothing of what the computer showed before stays on the screen, and
      // a message it did not take goes back in the box.
      _giveBack();
      _snap = null;
      _answered = null;
      _note = String(body.why || 'The computer refused.');
      _setStatus('refused');
      return;
    }
    if (_status === 'refused') _note = '';   // the reason is past
    if (body.t === 'unpaired') {
      _dropDraft();
      Remote.removePair(_hostPair.id);
      if (_link) { _link.close(); _link = null; }
      if (_retry) { clearInterval(_retry); _retry = 0; }
      _hostPair = null;
      if (_el) _renderRemote();
      return;
    }
    if (body.t === 'sent') _onSent(body);
    // Where things stand now: a question still there can be answered again.
    if (body.t === 'snap' && body.s) {
      _snap = body.s;
      _answered = null;
      _fresh = !_lost && navigator.onLine !== false;
      // Wait for the computer to confirm the folder. Never copy the draft
      // into another project or replace anything typed since returning.
      if (_fresh && _draft) {
        const input = _el?.querySelector('.remote-native #remote-input');
        if (input && !input.value && _hostPair?.id === _draft.pair &&
            _account() === _draft.user && _snap.folder === _draft.folder) input.value = _draft.text;
        _dropDraft();
      }
    }
    _setStatus('live');
  }

  function _setStatus(s) {
    if (s !== 'live') _fresh = false;
    _status = s;
    _paintRemote();
  }

  function _statusText() {
    const name = (_hostPair && _hostPair.name) || 'your computer';
    if (_status === 'waiting') return `Reaching ${name}…`;
    if (_status === 'away' && navigator.onLine === false) return 'This device is offline.';
    if (_status === 'away' && _lost) return 'Lost the connection. Trying again…';
    if (_status === 'away') return `${name.charAt(0).toUpperCase() + name.slice(1)} isn't answering. Open LaForge there and keep it running.`;
    if (_status === 'refused') return _note;
    if (!_snap) return '';
    if (!_snap.folder) return `Connected to ${name}. Open a folder in Code there to start.`;
    return `${_snap.folder}${_snap.model ? ' · ' + _snap.model : ''}`;
  }

  function _msgHTML(m) {
    if (m.role === 'user') return `<div class="code-msg code-msg-user" dir="auto"><span class="sr-only" dir="ltr">You said: </span>${_esc(m.text)}${(m.files || []).length ? `<span class="code-msg-files${m.text ? '' : ' is-alone'}" role="group" aria-label="Attached">${m.files.map(n => `<span class="nc-file"><span class="nc-file-name">${_esc(n)}</span></span>`).join('')}</span>` : ''}</div>`;
    if (m.role === 'note') {
      return m.error
        ? `<div class="code-msg code-msg-note code-msg-error"><span class="status-dot dot-r" aria-hidden="true"></span><span>${_esc(m.text)}</span></div>`
        : `<div class="code-msg code-msg-note">${_esc(m.text)}</div>`;
    }
    if (m.role === 'tool') {
      const dot = { ok: 'dot-g', error: 'dot-r', denied: 'dot-r', stopped: 'dot-r' }[m.status] || 'dot-i';
      const label = m.status === 'denied' ? 'Denied: ' + m.title : m.status === 'stopped' ? 'Not run: ' + m.title : m.status === 'planned' ? 'Left for the plan: ' + m.title : m.title;
      return `<details class="code-msg code-step" data-status="${_attr(m.status || 'ok')}"><summary><span class="status-dot ${dot}" aria-hidden="true"></span><span class="code-step-title">${_esc(label || '')}</span></summary>${m.detail ? `<pre class="code-step-out">${_esc(m.detail)}</pre>` : ''}</details>`;
    }
    const md = typeof Markdown !== 'undefined' && Markdown.render ? Markdown.render(m.text || '') : _esc(m.text || '');
    return `<div class="code-msg code-msg-assistant" dir="auto">${md}</div>`;
  }

  /* The paired app displays only the latest results shared by the desktop.
     These tabs never request a command, files or additional permissions. */
  const _chatLink = () => `<a id="remote-chat-link" href="#/code">${Utils.icon('arrow-left')}Code chat</a>`;
  const _tabs = {
    git: ['Git', 'branch', 'Open Git on your computer and choose Refresh to update the branch and changes.'],
    tests: ['Tests', 'tests', 'Open Tests on your computer and choose Run tests.'],
    diagnostics: ['Diagnostics', 'alert', 'Open Diagnostics on your computer and choose Run check.'],
  };

  function _toolsHTML() {
    return `<dialog id="remote-tools" aria-labelledby="remote-tools-title">
      <div class="remote-tools-head">
        <div><h2 id="remote-tools-title">Project tools</h2><span id="remote-tools-context"></span></div>
        <button type="button" class="code-icon-btn" id="remote-tools-close" aria-label="Close project tools">${Utils.icon('x')}</button>
      </div>
      <div class="remote-tabs" role="tablist" aria-label="Project tools">
        ${Object.entries(_tabs).map(([key, [name, icon]]) => `
          <button type="button" role="tab" id="remote-tab-${key}" data-tool="${key}" aria-controls="remote-results"
            aria-selected="${key === 'git'}" tabindex="${key === 'git' ? 0 : -1}">${Utils.icon(icon)}${name}</button>`).join('')}
      </div>
      <div id="remote-results" role="tabpanel" aria-labelledby="remote-tab-git" tabindex="0"></div>
    </dialog>`;
  }

  function _results(tab) {
    const hint = (text) => `<p class="remote-note">${_esc(text)}</p>`;
    if (navigator.onLine === false || _lost || _status === 'away') return hint('Disconnected. Results will return when your computer reconnects.');
    if (_status === 'refused') return hint(_statusText());
    if (!_fresh) return hint('Waiting for your computer…');
    if (!_snap.folder) return hint('Open a folder in Code on your computer to see project results.');
    const project = _snap.project;
    if (!project) return hint('Update LaForge on your computer to share project results.');
    if (project.shared !== true) return hint('On your computer, open Git, Tests or Diagnostics in Code and turn on “Share tool results”.');
    const [name, , help] = _tabs[tab];
    if (project.running === tab) return hint(tab === 'git' ? 'Checking Git status…' : name + ' running on your computer…');
    const data = project[tab];
    if (!data) return hint(help);
    const git = tab === 'git', tests = tab === 'tests';
    const rows = git ? data.files : data.rows;
    const items = Array.isArray(rows) ? rows.filter(Boolean) : [];
    const updated = new Date(data.updated);
    const stamp = Number.isFinite(data.updated) && Number.isFinite(updated.getTime())
      ? hint('Updated ' + updated.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })) : '';
    let summary = `<strong dir="auto">${_esc(git ? data.branch : data.status)}</strong>`;
    if (git) {
      if (data.tracking) summary += hint(data.tracking);
      summary += hint(data.clean ? 'Working tree clean' : `${data.total} changed ${data.total === 1 ? 'file' : 'files'}`);
    } else if (tests) {
      const c = data.counts;
      summary += hint(c ? `${c.passed} passed · ${c.failed} failed · ${c.skipped} skipped` : 'No complete test totals. Check the output on your computer.');
    } else if (!items.length) summary += hint('No diagnostic locations reported. Check the output on your computer.');
    const list = items.map(row => {
      const label = git ? row.group : tests ? row.status : row.severity;
      const text = tests ? row.name : row.message;
      const location = row.path && [row.path, row.line, row.column].filter(Boolean).join(':');
      const dot = ['failed', 'error', 'Conflicts'].includes(label) ? 'dot-r' : label === 'passed' ? 'dot-g' : 'dot-i';
      return `<li>
        <div class="remote-result-label"><span class="status-dot ${dot}" aria-hidden="true"></span>${_esc(label)}${row.code ? ' · ' + _esc(row.code) : ''}</div>
        ${!git && text ? `<span dir="auto">${_esc(text)}</span>` : ''}
        ${location ? `<code><bdi>${_esc(location)}</bdi></code>` : ''}
      </li>`;
    }).join('');
    return `<div class="remote-summary">${summary}${stamp}
      ${data.truncated ? hint('Some results were shortened. See the full list on your computer.') : ''}
      ${git ? hint(help) : ''}
    </div>${list ? `<ul class="remote-result-list">${list}</ul>` : ''}`;
  }

  function _disposeTools() {
    _tools?.destroy();
    _tools = null;
    _fresh = false;
  }

  function _bindTools(root) {
    const dialog = root.querySelector('#remote-tools');
    const toggle = root.querySelector('#remote-tools-toggle');
    const context = dialog.querySelector('#remote-tools-context');
    const panel = dialog.querySelector('#remote-results');
    const tabs = [...dialog.querySelectorAll('[role="tab"]')];
    let selected = tabs[0];

    function paint() {
      const folder = dialog.open && _fresh && _snap?.folder;
      const label = folder ? folder + ' · Read only' : 'Read only';
      if (context.textContent !== label) context.textContent = label;
      const html = dialog.open ? _results(selected.dataset.tool) : '';
      if (panel._html !== html) {
        panel._html = html;
        panel.innerHTML = html;
        panel.scrollTop = 0;
      }
    }

    function select(tab) {
      selected = tab;
      tabs.forEach(t => {
        t.setAttribute('aria-selected', String(t === selected));
        t.tabIndex = t === selected ? 0 : -1;
      });
      panel.setAttribute('aria-labelledby', selected.id);
      paint();
      selected.focus({ preventScroll: true });
    }

    function show() {
      const method = dialog.dataset.layout === 'drawer' ? 'showModal' : 'show';
      if (dialog[method]) dialog[method]();
      else dialog.setAttribute('open', '');
      toggle.setAttribute('aria-expanded', 'true');
      select(selected);
    }
    function close(restore = true) {
      if (dialog.close) dialog.close();
      else dialog.removeAttribute('open');
      toggle.setAttribute('aria-expanded', 'false');
      paint();
      if (restore) toggle.focus({ preventScroll: true });
    }

    // Use the room left after the app sidebar. A landscape phone can be
    // wide enough for two columns, but doesn't have room for a long report.
    function layout() {
      const width = root.clientWidth || window.innerWidth;
      const mode = width >= 700 && window.innerHeight >= 500 ? 'side'
        : width >= 480 && window.innerHeight >= 740 ? 'stack' : 'drawer';
      if (dialog.dataset.layout === mode) return;
      const open = dialog.open;
      const typing = document.activeElement === root.querySelector('#remote-input');
      if (open) close(false);
      dialog.dataset.layout = mode;
      if (open && !typing) show();
    }
    function offline() { _fresh = false; paint(); }
    layout();
    // Opening the side panel widens the console itself. Observe the space
    // the app gives it so changing layout cannot trigger its own observer.
    const observer = typeof ResizeObserver !== 'undefined' && new ResizeObserver(layout);
    if (observer) observer.observe(root.parentElement);
    window.addEventListener('resize', layout);
    window.addEventListener('offline', offline);
    toggle.addEventListener('click', () => dialog.open ? close() : show());
    dialog.querySelector('#remote-tools-close').addEventListener('click', () => close());
    dialog.addEventListener('cancel', e => { e.preventDefault(); close(); });
    dialog.addEventListener('click', e => {
      if (e.target !== dialog || dialog.dataset.layout !== 'drawer') return;
      if (e.clientY < dialog.getBoundingClientRect().top) close();
    });
    root.addEventListener('keydown', e => {
      if (e.key === 'Escape' && dialog.open && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    });
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => select(tab));
      tab.addEventListener('keydown', e => {
        const next = { Home: 0, End: tabs.length - 1, ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length }[e.key];
        if (!Number.isInteger(next)) return;
        e.preventDefault();
        select(tabs[next]);
      });
    });
    return { paint, destroy() {
      if (dialog.open) close(false);
      if (observer) observer.disconnect();
      window.removeEventListener('resize', layout);
      window.removeEventListener('offline', offline);
    } };
  }

  // The console is drawn once; each change repaints only what changed, so
  // the message being typed and the keyboard stay put.
  function _shell() {
    if (_el.querySelector('.remote-console')) return;
    const native = _native();
    _el.innerHTML = `
      <div class="remote-console${native ? ' remote-native' : ''}">
        <div class="remote-status">
          ${native ? _chatLink() : ''}
          <span class="status-dot" aria-hidden="true"></span>
          <span class="remote-status-text" role="status"></span>
          ${native ? '<button type="button" class="btn btn-sm" id="remote-tools-toggle" aria-controls="remote-tools" aria-expanded="false">Tools</button>' : ''}
          <button type="button" class="btn btn-sm remote-forget" data-act="forget">Unpair</button>
        </div>
        <div class="code-thread remote-thread" id="remote-thread" aria-live="polite"></div>
        <form class="remote-prompt" id="remote-prompt">
          <textarea id="remote-input" dir="auto" rows="2" aria-label="Message to Code"></textarea>
          <span class="remote-prompt-btn"></span>
        </form>
        ${native ? _toolsHTML() : ''}
      </div>`;
    if (native) _tools = _bindTools(_el.querySelector('.remote-console'));
    _el.querySelector('#remote-prompt').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = _el.querySelector('#remote-input');
      const text = input.value.trim();
      if (!text || !_canSend() || (_snap && _snap.busy)) return;
      _note = '';
      // Kept until the computer says it has it (_onSent, _giveBack).
      _out = { id: String(++_outSeq), text, back: false, note: '' };
      input.value = '';
      _ask({ t: 'send', id: _out.id, text });
    });
    _el.querySelector('.remote-console').addEventListener('click', (e) => {
      const b = e.target.closest('[data-answer], [data-act], [data-plan]');
      if (!b) return;
      if (b.dataset.plan) {
        // As for a question: the plan on screen is named, and one tap counts.
        const plan = _snap && _snap.plan;
        if (!plan || _answered !== null) return;
        _answered = _askKey(plan);
        _note = '';
        _ask({ t: 'plan', to: b.dataset.plan, plan: plan.id });
        _paintRemote();
        return;
      }
      if (b.dataset.answer) {
        // The answer names the question on screen, so the computer takes it
        // for that one only. Once tapped, the buttons wait for its reply:
        // a second tap must not answer whatever Code asks next.
        const ask = _snap && _snap.ask;
        if (!ask || _answered !== null) return;
        _answered = _askKey(ask);
        _ask({ t: 'answer', ...(ask.id != null ? { ask: ask.id } : {}), ok: b.dataset.answer !== 'deny', always: b.dataset.answer === 'always' });
        _paintRemote();
        return;
      }
      if (b.dataset.act === 'stop') { _ask({ t: 'stop' }); return; }
      if (b.dataset.act === 'forget') _forgetHost();
    });
  }

  const _canSend = () => _status === 'live' && !!(_snap && _snap.folder);

  // A question's id as the computer gave it ('' from one that gives none).
  const _askKey = (ask) => (ask.id == null ? '' : String(ask.id));

  // The question Code is asking. Its id is in the card, so a new question
  // is always drawn afresh. One too long to show whole (ask.cut) is not
  // allowed from here: a command, an address or what is typed on a page
  // can only be denied, and a long edit says how much is not shown.
  function _askHTML(ask) {
    const held = _answered !== null && _answered === _askKey(ask) ? ' disabled' : '';
    const blind = !!ask.cut && ask.kind !== 'edit' && ask.kind !== 'write';
    const left = Number(ask.left) > 0 ? Math.round(Number(ask.left)).toLocaleString('en-US') + ' more characters are' : 'The rest is';
    const cutNote = !ask.cut ? '' : blind ? 'Too long to show here. Answer it on your computer.' : `${left} not shown here. See all of it on your computer.`;
    return `<div class="code-ask" role="group" aria-label="${ask.cost ? 'Price' : 'Permission'}" data-ask="${_attr(_askKey(ask))}">
        <div class="code-ask-q"><span class="status-dot dot-a" aria-hidden="true"></span><span>${_esc(ask.question)}</span></div>
        ${ask.detail ? `<pre class="code-ask-pre"><code>${_esc(ask.detail)}</code></pre>` : ''}
        ${cutNote ? `<p class="code-ask-note">${_esc(cutNote)}</p>` : ''}
        <div class="code-ask-btns">
          ${blind ? '' : `<button type="button" class="btn btn-primary btn-sm" data-answer="once"${held}>${ask.cost ? 'Continue' : 'Allow'}</button>`}
          ${!blind && ask.always ? `<button type="button" class="btn btn-sm" data-answer="always"${held}>${_esc(ask.always)}</button>` : ''}
          <button type="button" class="btn btn-sm" data-answer="deny"${held}>${ask.cost ? 'Stop' : 'Deny'}</button>
        </div>
      </div>`;
  }

  // The plan Code made waits for a go-ahead, as on the computer's own card.
  function _planHTML(plan) {
    const held = _answered !== null && _answered === _askKey(plan) ? ' disabled' : '';
    return `<div class="code-plan" role="group" aria-label="Plan" data-ask="${_attr(_askKey(plan))}">
        <div class="code-ask-q"><span class="status-dot dot-a" aria-hidden="true"></span><span>Go ahead with this plan?</span></div>
        <p class="code-ask-note">Approving leaves Plan mode and tells Code to carry the plan out.</p>
        <div class="code-ask-btns">
          <button type="button" class="btn btn-primary btn-sm" data-plan="edits"${held}>Yes, accept edits</button>
          <button type="button" class="btn btn-sm" data-plan="ask"${held}>Yes, ask first</button>
          <button type="button" class="btn btn-sm" data-plan="keep"${held}>Keep planning</button>
        </div>
      </div>`;
  }

  function _threadHTML() {
    const s = _snap;
    const ask = s && s.ask;
    return `
      ${s && s.thread.length ? s.thread.map(_msgHTML).join('') : `<p class="code-thread-empty">${_canSend() ? 'Send a message and Code starts work on your computer.' : ''}</p>`}
      ${ask ? _askHTML(ask) : s && s.plan ? _planHTML(s.plan) : ''}
      ${s && s.busy && _status === 'live' ? `<div class="code-msg code-msg-working"><div class="code-working-line"><span class="status-dot dot-a" aria-hidden="true"></span><span>${_esc(s.working || 'Working…')}</span></div>${s.out ? `<pre class="code-working-out">${_esc(s.out)}</pre>` : ''}</div>` : ''}
      ${_note && _status === 'live' ? `<div class="code-msg code-msg-note code-msg-error"><span class="status-dot dot-r" aria-hidden="true"></span><span>${_esc(_note)}</span></div>` : ''}`;
  }

  // Only what is new is drawn, as on the computer: a screen reader hears it
  // once, and a step the reader opened stays open. The conversation there was
  // when the page opened is not read out; a question that waits in it is.
  function _patchThread(thread, html) {
    const t = document.createElement('template');
    t.innerHTML = html;
    const first = !!_snap && !thread._snapped;
    thread._snapped = !!_snap;
    let cur = thread.firstElementChild;
    const drop = (to) => { while (cur !== to) { const next = cur.nextElementSibling; cur.remove(); cur = next; } };
    for (const node of [...t.content.children]) {
      const drawn = node._html = node.outerHTML;
      const ask = node.dataset.ask;
      let same = cur;
      while (same && same._html !== drawn && !(ask && same.dataset.ask === ask)) same = same.nextElementSibling;
      if (same) {
        drop(same);
        // A question that was answered only has its buttons held.
        const btns = node.querySelectorAll('button');
        if (same._html !== drawn) same.querySelectorAll('button').forEach((b, i) => { b.disabled = !!btns[i] && btns[i].disabled; });
        same._html = drawn;
        cur = same.nextElementSibling;
        continue;
      }
      if (node.matches('.code-msg-working') || (first && ask == null)) node.setAttribute('aria-live', 'off');
      thread.insertBefore(node, cur);
      Utils.sayMore(node.querySelector('.code-ask-pre'));
    }
    drop(null);
  }

  function _paintRemote() {
    if (!_el || _desktop()) return;
    if (!_hostPair) { _paintNoHost(); return; }
    _shell();
    _tools?.paint();
    const dot = _el.querySelector('.remote-status .status-dot');
    dot.className = 'status-dot ' + (_status === 'live' ? 'dot-g' : _status === 'waiting' ? 'dot-a' : 'dot-r');
    const said = _el.querySelector('.remote-status-text'), text = _statusText();
    if (said.textContent !== text) said.textContent = text; // once to a screen reader
    const thread = _el.querySelector('#remote-thread');
    const atFoot = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
    const html = _threadHTML();
    if (thread._html !== html) {
      thread._html = html;
      _patchThread(thread, html);
      if (atFoot) thread.scrollTop = thread.scrollHeight;
    }
    const can = _canSend();
    const input = _el.querySelector('#remote-input');
    // Someone typing finishes the sentence; Send waits for the computer.
    input.disabled = !can && document.activeElement !== input;
    input.placeholder = can ? 'Ask Code on your computer…' : '';
    const busy = !!(_snap && _snap.busy);
    const btns = _el.querySelector('.remote-prompt-btn');
    const want = busy ? 'stop' : can ? 'send' : 'off';
    if (btns.dataset.state !== want) {
      btns.dataset.state = want;
      btns.innerHTML = busy ? '<button type="button" class="btn btn-sm" data-act="stop">Stop</button>' : `<button type="submit" class="btn btn-primary btn-sm"${can ? '' : ' disabled'}>Send</button>`;
    }
  }

  function _forgetHost() {
    if (!confirm(`Unpair ${(_hostPair && _hostPair.name) || 'this computer'}? You'll need to scan a new code to pair again.`)) return;
    _dropDraft();
    if (_link) { _link.send({ t: 'bye', user: (_user() || {}).id || '' }); _link.close(); _link = null; }
    if (_retry) { clearInterval(_retry); _retry = 0; }
    Remote.removePair(_hostPair.id);
    _hostPair = null;
    _snap = null;
    _renderRemote();
  }

  /* ── Pairing links, on the phone ───────────────────────────────── */

  /**
   * A com.laforgeos.app://pair#… link opened the app (the Camera, or a
   * tap): it pairs this device with that computer and opens Remote.
   * Returns the reason when it can't, else ''.
   */
  function acceptLink(url) {
    const p = Remote.readPairLink(url);
    if (!p) return 'That isn\'t a LaForge pairing code.';
    if (p.expires && p.expires < Date.now()) return 'That pairing code has run out. Make a new one on your computer.';
    const user = _user();
    if (!user) return 'Sign in to LaForge on this device first, with the same account as your computer, then scan the code again.';
    // A code the app makes always names its account. One that names none was
    // made elsewhere, and what is typed here would go to whoever made it.
    if (p.userId !== user.id) return 'That code is for a different LaForge account. Sign in with the account you use on your computer.';
    Remote.savePair({ id: p.id, key: p.key, role: 'host', name: p.name, user: user.id, created: Date.now() });
    _hostPair = null;
    if (typeof Router !== 'undefined') Router.navigate('#/remote');
    if (_el && !_desktop()) _renderRemote();
    return '';
  }

  const SAME_MS = 2000;      // a link that starts the app arrives twice within this
  const SESSION_MS = 10000;  // how long a link waits to learn who is signed in

  // Android hands an app it starts again the link that first opened it, days
  // later too, and so does each reload of the page. The last code taken is
  // kept, with a + once it paired: at a start it is done with then, or when
  // it has run out. One that failed and still runs is tried again.
  const TAKEN_KEY = 'nice-remote-taken';
  function _done(p) {
    let v = '';
    try { v = localStorage.getItem(TAKEN_KEY) || ''; } catch {}
    return v === p.id + '+' || (v === p.id && p.expires < Date.now());
  }

  // The app was opened by a link: a pairing code takes effect.
  function listen() {
    const cap = window.Capacitor;
    const app = cap && cap.Plugins && cap.Plugins.App;
    if (!app || typeof app.addListener !== 'function') return;
    const finish = (url) => {
      const why = acceptLink(url);
      const p = _user() && Remote.readPairLink(url);
      if (p) { try { localStorage.setItem(TAKEN_KEY, p.id + (why ? '' : '+')); } catch {} }
      if (typeof Notify !== 'undefined') Notify.send(why ? { title: 'Couldn\'t pair', message: why, type: 'error' } : { title: 'Paired', message: 'This device can now work Code on your computer.', type: 'success' });
    };
    // A link that started the app can arrive before the session is
    // restored. It is held until it is known who is signed in (State's
    // user is set, to an account or to none), and not for ever.
    let held = null;
    const drop = () => {
      if (!held) return;
      clearTimeout(held.timer);
      State.off('user', held.on);
      held = null;
    };
    // A link that launched the app arrives both as the launch URL and as
    // an open event: it's taken once. The same link later is a new scan
    // (after signing in, say) and is taken again.
    let last = '', lastAt = 0, starting = true;
    const take = (url) => {
      if (!url || !String(url).startsWith('com.laforgeos.app://pair')) return;
      const p = starting && Remote.readPairLink(url);
      if (p && _done(p)) return;
      const now = Date.now();
      if (url === last && now - lastAt < SAME_MS) return;
      last = url; lastAt = now;
      drop();
      const unknown = typeof State !== 'undefined' && State.get('user') === undefined && typeof State.on === 'function';
      if (unknown && Remote.readPairLink(url)) {
        const on = (user) => { if (user === undefined) return; drop(); finish(url); };
        held = { on, timer: setTimeout(() => { drop(); finish(url); }, SESSION_MS) };
        State.on('user', on);
        return;
      }
      finish(url);
    };
    app.addListener('appUrlOpen', (e) => take(e && e.url));
    const started = () => setTimeout(() => { starting = false; }, SAME_MS);
    if (typeof app.getLaunchUrl === 'function') app.getLaunchUrl().then((r) => take(r && r.url)).catch(() => {}).then(started);
    else started();
  }

  return { title, render, destroy, acceptLink, listen };
})();

if (typeof window !== 'undefined') window.RemoteView = RemoteView;
