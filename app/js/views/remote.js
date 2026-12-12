/* ═══════════════════════════════════════════════════════════════════
   La Forge — Remote View
   On the computer (desktop app): pair a phone or iPad with a QR code, and
   see or remove the paired ones. Everywhere else, and as Code in the
   iPhone and iPad app: work Code on a paired computer, following its
   thread, sending messages, answering its questions and stopping it.
   The pairing and the encrypted channel are lib/remote.js.
═══════════════════════════════════════════════════════════════════ */

const RemoteView = (() => {
  const title = 'Remote';
  const QR_SRC = './vendor/qrcode-generator-2.0.4.js';
  const ANSWER_MS = 6000;   // how long the computer has to answer before it reads as away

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

  const _esc = (s) => Utils.esc(String(s == null ? '' : s));
  const _attr = (s) => Utils.escAttr(String(s == null ? '' : s));
  const _desktop = () => !!(window.NiceDesktop && window.NiceDesktop.isDesktop);
  const _user = () => (typeof State !== 'undefined' && State.get('user')) || null;

  function render(el) {
    _el = el;
    if (_desktop()) _renderHost();
    else _renderRemote();
  }

  function destroy() {
    if (_tick) { clearInterval(_tick); _tick = 0; }
    if (_offChanged) { _offChanged(); _offChanged = null; }
    if (_awayTimer) { clearTimeout(_awayTimer); _awayTimer = 0; }
    if (_link) { _link.close(); _link = null; }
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
    Remote.sweep();
    const paired = Remote.pairs().filter(p => p.role === 'remote' && !p.pending);
    const open = _pairing && _pairing.pair.expires > Date.now() && Remote.pairs().some(p => p.id === _pairing.pair.id && p.pending) ? _pairing : null;
    if (!open) _pairing = null;
    _el.innerHTML = `
      <div class="remote-page">
        <p class="remote-lead">Work Code on this computer from your iPhone or iPad. Your phone sends messages, follows the work and answers Code's questions; everything runs here, in the folder open in Code, with the same permissions. Messages are encrypted between your devices, so La Forge's servers only pass them along.</p>
        ${!_user() ? '<p class="remote-note">Sign in to La Forge to pair a phone.</p>' : open ? _pairingHTML(open) : '<button type="button" class="btn btn-primary btn-sm" id="remote-pair">Pair a phone or iPad</button>'}
        <h2 class="remote-h">Paired devices</h2>
        ${paired.length ? `<ul class="remote-list">${paired.map(p => `
          <li class="remote-row">
            <span class="remote-row-name">${_esc(p.name || 'Phone')}</span>
            <span class="remote-row-meta">${p.last ? 'Last used ' + _esc(Utils.timeAgo ? Utils.timeAgo(new Date(p.last).toISOString()) : new Date(p.last).toLocaleString()) : 'Paired'}</span>
            <button type="button" class="btn btn-sm" data-forget="${_attr(p.id)}">Remove</button>
          </li>`).join('')}</ul>` : '<p class="remote-note">None yet. A removed device can\'t reach this computer again until you pair it anew.</p>'}
      </div>`;
    const btn = _el.querySelector('#remote-pair');
    if (btn) btn.addEventListener('click', _startPairing);
    const cancel = _el.querySelector('#remote-pair-cancel');
    if (cancel) cancel.addEventListener('click', () => { if (_pairing) Remote.removePair(_pairing.pair.id); _pairing = null; _paintHost(); });
    _el.querySelectorAll('[data-forget]').forEach(b => b.addEventListener('click', () => RemoteHost.forget(b.dataset.forget)));
    if (open) _drawQR(open.link);
    if (_tick) { clearInterval(_tick); _tick = 0; }
    if (open) _tick = setInterval(() => { if (!_pairing || _pairing.pair.expires <= Date.now()) _paintHost(); else _paintLeft(); }, 1000);
  }

  function _pairingHTML() {
    return `
      <div class="remote-pairing">
        <div class="remote-qr" id="remote-qr" role="img" aria-label="Pairing code"></div>
        <ol class="remote-steps">
          <li>Install La Forge on your iPhone or iPad and sign in with the same account.</li>
          <li>Open the Camera, point it at this code, and tap the La Forge link that appears.</li>
        </ol>
        <p class="remote-note" id="remote-left"></p>
        <button type="button" class="btn btn-sm" id="remote-pair-cancel">Cancel</button>
      </div>`;
  }

  function _paintLeft() {
    const left = _el && _el.querySelector('#remote-left');
    if (!left || !_pairing) return;
    const s = Math.max(0, Math.round((_pairing.pair.expires - Date.now()) / 1000));
    left.textContent = `This code works for ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} more, and only once.`;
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
    if (!_link || !_hostPair || _hostPair.id !== host.id) _connect(host);
    else _paintRemote();
    document.addEventListener('visibilitychange', _onVisible);
  }

  function _paintNoHost() {
    _el.innerHTML = `
      <div class="code-empty">
        <svg class="code-empty-icon" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><use href="#icon-terminal"/></svg>
        <h1 class="code-empty-title">Work Code on your computer</h1>
        <p class="code-empty-text">Code runs in the La Forge desktop app, on your computer's folders. Pair this device to send it messages, follow the work and answer its questions from here.</p>
        <ol class="remote-steps">
          <li>On your computer, open La Forge and choose Remote in the account menu.</li>
          <li>Click Pair a phone or iPad.</li>
          <li>Point this device's Camera at the code and tap the La Forge link.</li>
        </ol>
      </div>`;
  }

  async function _connect(host) {
    if (_link) { _link.close(); _link = null; }
    _hostPair = host;
    _snap = null;
    _note = '';
    _setStatus('waiting');
    try {
      _link = await Remote.connect(host, _onBody, (s) => { if (s === 'live') _ask({ t: 'hello', device: _deviceName() }); });
    } catch (e) {
      _note = e.message || String(e);
      _setStatus('away');
    }
  }

  function _deviceName() {
    const ua = navigator.userAgent || '';
    return /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android phone' : 'Browser';
  }

  // Everything the phone says carries its account; the computer checks it.
  function _ask(body) {
    if (!_link) return;
    const user = _user();
    _link.send({ ...body, user: user ? user.id : '' });
    if (_awayTimer) clearTimeout(_awayTimer);
    _awayTimer = setTimeout(() => { _awayTimer = 0; if (_status !== 'refused') _setStatus('away'); }, ANSWER_MS);
  }

  function _onVisible() {
    if (document.visibilityState === 'visible' && _link) _ask({ t: 'get' });
  }

  function _onBody(body) {
    if (_awayTimer) { clearTimeout(_awayTimer); _awayTimer = 0; }
    if (body.t === 'refused') { _note = String(body.why || 'The computer refused.'); _setStatus('refused'); return; }
    if (body.t === 'unpaired') {
      Remote.removePair(_hostPair.id);
      if (_link) { _link.close(); _link = null; }
      _hostPair = null;
      if (_el) _renderRemote();
      return;
    }
    if (body.t === 'sent' && body.why) _note = String(body.why);
    if (body.t === 'snap' && body.s) _snap = body.s;
    _setStatus('live');
  }

  function _setStatus(s) {
    _status = s;
    _paintRemote();
  }

  function _statusText() {
    const name = (_hostPair && _hostPair.name) || 'your computer';
    if (_status === 'waiting') return `Reaching ${name}…`;
    if (_status === 'away') return `${name.charAt(0).toUpperCase() + name.slice(1)} isn't answering. Open La Forge there and keep it running.`;
    if (_status === 'refused') return _note;
    if (!_snap) return '';
    if (!_snap.folder) return `Connected to ${name}. Open a folder in Code there to start.`;
    return `${_snap.folder}${_snap.model ? ' · ' + _snap.model : ''}`;
  }

  function _msgHTML(m) {
    if (m.role === 'user') return `<div class="code-msg code-msg-user">${_esc(m.text)}</div>`;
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
    return `<div class="code-msg code-msg-assistant">${md}</div>`;
  }

  // The console is drawn once; each change repaints only what changed, so
  // the message being typed and the keyboard stay put.
  function _shell() {
    if (_el.querySelector('.remote-console')) return;
    _el.innerHTML = `
      <div class="remote-console">
        <div class="remote-status">
          <span class="status-dot" aria-hidden="true"></span>
          <span class="remote-status-text"></span>
          <button type="button" class="btn btn-sm remote-forget" data-act="forget">Unpair</button>
        </div>
        <div class="code-thread remote-thread" id="remote-thread" aria-live="polite"></div>
        <form class="remote-prompt" id="remote-prompt">
          <textarea id="remote-input" rows="2" aria-label="Message to Code"></textarea>
          <span class="remote-prompt-btn"></span>
        </form>
      </div>`;
    _el.querySelector('#remote-prompt').addEventListener('submit', (e) => {
      e.preventDefault();
      const input = _el.querySelector('#remote-input');
      const text = input.value.trim();
      if (!text || !_canSend() || (_snap && _snap.busy)) return;
      _note = '';
      input.value = '';
      _ask({ t: 'send', text });
    });
    _el.querySelector('.remote-console').addEventListener('click', (e) => {
      const b = e.target.closest('[data-answer], [data-act]');
      if (!b) return;
      if (b.dataset.answer) { _ask({ t: 'answer', ok: b.dataset.answer !== 'deny', always: b.dataset.answer === 'always' }); return; }
      if (b.dataset.act === 'stop') { _ask({ t: 'stop' }); return; }
      if (b.dataset.act === 'forget') _forgetHost();
    });
  }

  const _canSend = () => _status === 'live' && !!(_snap && _snap.folder);

  function _threadHTML() {
    const s = _snap;
    const ask = s && s.ask;
    return `
      ${s && s.thread.length ? s.thread.map(_msgHTML).join('') : `<p class="code-thread-empty">${_canSend() ? 'Send a message and Code starts work on your computer.' : ''}</p>`}
      ${ask ? `<div class="code-ask" role="group" aria-label="${ask.cost ? 'Price' : 'Permission'}">
        <div class="code-ask-q"><span class="status-dot dot-a" aria-hidden="true"></span><span>${_esc(ask.question)}</span></div>
        ${ask.detail ? `<pre class="code-ask-pre"><code>${_esc(ask.detail)}</code></pre>` : ''}
        <div class="code-ask-btns">
          <button type="button" class="btn btn-primary btn-sm" data-answer="once">${ask.cost ? 'Continue' : 'Allow'}</button>
          ${ask.always ? `<button type="button" class="btn btn-sm" data-answer="always">${_esc(ask.always)}</button>` : ''}
          <button type="button" class="btn btn-sm" data-answer="deny">${ask.cost ? 'Stop' : 'Deny'}</button>
        </div>
      </div>` : ''}
      ${s && s.busy ? `<div class="code-msg code-msg-working"><div class="code-working-line"><span class="status-dot dot-a" aria-hidden="true"></span><span>${_esc(s.working || 'Working…')}</span></div>${s.out ? `<pre class="code-working-out">${_esc(s.out)}</pre>` : ''}</div>` : ''}
      ${_note && _status === 'live' ? `<div class="code-msg code-msg-note code-msg-error"><span class="status-dot dot-r" aria-hidden="true"></span><span>${_esc(_note)}</span></div>` : ''}`;
  }

  function _paintRemote() {
    if (!_el || _desktop()) return;
    if (!_hostPair) { _paintNoHost(); return; }
    _shell();
    const dot = _el.querySelector('.remote-status .status-dot');
    dot.className = 'status-dot ' + (_status === 'live' ? 'dot-g' : _status === 'waiting' ? 'dot-a' : 'dot-r');
    _el.querySelector('.remote-status-text').textContent = _statusText();
    const thread = _el.querySelector('#remote-thread');
    const atFoot = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 40;
    const html = _threadHTML();
    if (thread._html !== html) {
      // A step the reader opened stays open.
      const open = [...thread.querySelectorAll('details[open]')].map(d => [...thread.children].indexOf(d));
      thread.innerHTML = html;
      thread._html = html;
      open.forEach(i => { const d = thread.children[i]; if (d && d.tagName === 'DETAILS') d.open = true; });
      if (atFoot) thread.scrollTop = thread.scrollHeight;
    }
    const can = _canSend();
    const input = _el.querySelector('#remote-input');
    input.disabled = !can;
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
    if (_link) { _link.send({ t: 'bye', user: (_user() || {}).id || '' }); _link.close(); _link = null; }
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
    if (!p) return 'That isn\'t a La Forge pairing code.';
    if (p.expires && p.expires < Date.now()) return 'That pairing code has run out. Make a new one on your computer.';
    const user = _user();
    if (!user) return 'Sign in to La Forge on this device first, with the same account as your computer, then scan the code again.';
    if (p.userId && p.userId !== user.id) return 'That code is for a different La Forge account. Sign in with the account you use on your computer.';
    Remote.savePair({ id: p.id, key: p.key, role: 'host', name: p.name, created: Date.now() });
    _hostPair = null;
    // In the phone app Code is Remote; in a browser it's its own page.
    if (typeof Router !== 'undefined') Router.navigate(typeof NativeApp !== 'undefined' && NativeApp.isApp() ? '#/code' : '#/remote');
    if (_el && !_desktop()) _renderRemote();
    return '';
  }

  // The app was opened by a link: a pairing code takes effect.
  function listen() {
    const cap = window.Capacitor;
    const app = cap && cap.Plugins && cap.Plugins.App;
    if (!app || typeof app.addListener !== 'function') return;
    // A link that launched the app arrives both as the launch URL and as
    // an open event: it's taken once.
    let last = '';
    const take = (url) => {
      if (!url || !String(url).startsWith('com.laforgeos.app://pair') || url === last) return;
      last = url;
      const why = acceptLink(url);
      if (typeof Notify !== 'undefined') Notify.send(why ? { title: 'Couldn\'t pair', message: why, type: 'error' } : { title: 'Paired', message: 'This device can now work Code on your computer.', type: 'success' });
    };
    app.addListener('appUrlOpen', (e) => take(e && e.url));
    if (typeof app.getLaunchUrl === 'function') app.getLaunchUrl().then((r) => take(r && r.url)).catch(() => {});
  }

  return { title, render, destroy, acceptLink, listen };
})();

if (typeof window !== 'undefined') window.RemoteView = RemoteView;
