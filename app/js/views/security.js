/* ═══════════════════════════════════════════════════════════════════
   La Forge — Security View
   What La Forge holds for this account and where it keeps it: how you
   sign in, the apps you connected, your own API keys, what Code may do
   and where your chats are saved. Everything here is read from the
   account or this device; nothing is a sample or a self-reported score.
   Connectors is ConnectionsView, Models is VaultView; Wallet is WalletView.
═══════════════════════════════════════════════════════════════════ */

const SecurityView = (() => {
  const title = 'Security';

  const SIGN_IN_METHODS = { email: 'Email', google: 'Google', github: 'GitHub', azure: 'Microsoft', apple: 'Apple' };

  let _el = null;
  let _offs = [];
  let _keysLoaded = false;
  let _twoStep = { state: 'loading', factor: null };
  let _codes = { state: 'loading', left: 0, total: 0 };

  const _esc = (s) => Utils.esc(s);
  const _desktop = () => typeof OwnKeys !== 'undefined' && OwnKeys.available();

  function _ways(user) {
    const meta = user.app_metadata || {};
    return Array.isArray(meta.providers) ? meta.providers : (meta.provider ? [meta.provider] : []);
  }
  function _methods(user) {
    const names = _ways(user).map(id => SIGN_IN_METHODS[id] || id);
    return names.length ? names.join(', ') : 'Email';
  }

  function _row(name, desc, action) {
    return `
      <div class="settings-row">
        <div class="settings-row-info">
          <span class="settings-row-name">${name}</span>
          ${desc ? `<span class="settings-row-desc">${desc}</span>` : ''}
        </div>
        ${action || ''}
      </div>`;
  }

  /* ── Section bodies: repainted when their data changes ──────── */

  function _signInBody(user) {
    if (!user) return _row('Not signed in', 'Sign in to use La Forge\'s models and connect your apps.', '<a class="btn btn-sm btn-primary" href="#/profile">Sign in</a>');
    const last = user.last_sign_in_at ? Utils.formatDateTime(user.last_sign_in_at) : '';
    return _row(_esc(user.email || 'Your account'), 'Signed in with ' + _esc(_methods(user)) + (last ? '. Last sign-in ' + _esc(last) + '.' : '.'))
      + (/Email/.test(_methods(user)) ? _row('Password', 'Changing it signs out your other devices.', '<button class="btn btn-sm" id="sec-password">Change</button>') : '')
      + _row('Sign out of all devices', 'End every session on your account, on every device and browser, including this one. Use it if you lose a device or forget to sign out somewhere.', '<button class="btn btn-sm btn-danger" id="sec-signout-everywhere">Sign out</button>');
  }

  function _twoStepBody(user) {
    if (!user) return _row('Off', 'Sign in to turn on two-step sign-in.');
    if (_twoStep.state === 'loading') return _row('Checking…', '');
    if (_twoStep.state === 'error') return _row('Could not check two-step sign-in', 'Reload the page to try again.');
    const f = _twoStep.factor;
    if (f) {
      const since = f.created_at ? ' Added ' + _esc(Utils.formatDate(f.created_at)) + '.' : '';
      return _row('<span class="status-dot dot-g" aria-hidden="true"></span> On', 'Each sign-in asks for a code from your authenticator app. Until you enter it, La Forge\'s servers keep your account\'s data locked, on every device.' + since, '<button class="btn btn-sm" id="sec-two-step-btn" data-action="off">Turn off</button>')
        + _codesRow();
    }
    return _row('Off', 'Ask for a code from an authenticator app each time you sign in, so a password alone can\'t open your account.', '<button class="btn btn-sm" id="sec-two-step-btn" data-action="on">Turn on</button>');
  }

  function _codesRow() {
    if (_codes.state === 'loading') return _row('Recovery codes', 'Checking…');
    if (_codes.state === 'error') return _row('Recovery codes', 'Could not check your recovery codes. Reload the page to try again.');
    if (!_codes.total) {
      return _row('<span class="status-dot dot-a" aria-hidden="true"></span> No recovery codes', 'Make recovery codes so a lost phone does not lock you out of your account.', '<button class="btn btn-sm" id="sec-codes-btn">Make codes</button>');
    }
    const low = _codes.left <= 2;
    const name = `${low ? '<span class="status-dot dot-a" aria-hidden="true"></span> ' : ''}${_codes.left} of ${_codes.total} recovery codes left`;
    const desc = (_codes.left ? 'Each code works once if you lose your phone. ' : 'You have used every code. ') + 'New codes replace the old ones.';
    return _row(name, desc, '<button class="btn btn-sm" id="sec-codes-btn" data-replace="1">New codes</button>');
  }

  function _connectionsBody(user) {
    const rows = State.get(State.KEYS.mcpConnections);
    if (!Array.isArray(rows)) {
      if (!user) return _row('Sign in to connect apps', 'Sign in to keep connections with your account.');
      return typeof McpBridge !== 'undefined' && McpBridge.failed()
        ? _row('Your connections did not load', '', '<button class="btn btn-sm" id="sec-apps-again">Try again</button>')
        : _row('Loading your connections…', '');
    }
    if (!rows.length) {
      return user
        ? _row('No apps connected', 'When you connect an app, La Forge\'s server keeps its sign-in for your account. You can disconnect it at any time.')
        : _row('Sign in to connect apps', 'Sign in to keep connections with your account.');
    }
    return rows.map(c => {
      const name = _esc(c.name || 'App');
      if (c.status === 'connected') {
        const since = c.created_at ? 'Connected ' + _esc(Utils.formatDate(c.created_at)) + '.' : 'Connected.';
        return _row(`<span class="status-dot dot-g" aria-hidden="true"></span> ${name}`, since);
      }
      if (c.status === 'error') return _row(`<span class="status-dot dot-r" aria-hidden="true"></span> ${name}`, 'Stopped working. Reconnect it in Connectors.');
      return _row(name, 'Not connected.');
    }).join('');
  }

  function _keysBody() {
    if (!_keysLoaded) return _row('Checking your keys…', '');
    const groups = [...OwnKeys.groups()];
    if (!groups.length) return _row('No keys saved', 'Add a key to use your own account with a provider.');
    // A server the user added may have no key: say what is saved for it.
    const server = (id) => (typeof OwnKeys.isCustom === 'function' && OwnKeys.isCustom(id)
      ? (OwnKeys.providerList().find(p => p.id === id) || { keyed: false }) : null);
    return groups.map(([id, g]) => {
      const s = server(id);
      if (s) return _row(_esc(g.label), (g.error ? _esc(g.error.replace(/[.?!]?$/, '.')) + ' ' : 'Your server. ') + (s.keyed ? 'Its key is saved on this computer.' : 'No key saved.'));
      return _row(_esc(g.label), g.error ? 'The key no longer works: ' + _esc(g.error) : 'Key saved on this computer.');
    }).join('');
  }

  function _dataBody(user) {
    const route = _desktop()
      ? 'A message to one of La Forge\'s models goes through its servers to the provider; one on your own key or server goes straight there.'
      : 'To answer, a message goes through La Forge\'s servers to the model\'s provider.';
    const synced = typeof ChatSync !== 'undefined' && ChatSync.enabled();
    const where = Utils.here();
    // Said here too when the newest are not in the account yet.
    const behind = synced && ChatSync.behind ? ChatSync.behind() : '';
    return (synced
      ? _row('Chats sync with your account', (behind || 'Your projects, chats, memory notes and their files are saved in this ' + where + ' and in your account, for your other devices.') + ' You can turn this off in Settings. ' + route)
      : user
        ? _row('Chats stay in this ' + where, 'Your projects and chats are saved in this ' + where + ' only, under this account. They are not saved online, so your other devices don\'t have them. Turn on sync in Settings to have them there too. ' + route)
        : _row('Chats stay in this ' + where, 'Chats you make signed out are saved in this ' + where + ' only. When you sign in, they move to that account. ' + route))
      + _row('Export your data', 'Download this device\'s chats and settings as a JSON file.', '<button class="btn btn-sm" id="sec-export">Export</button>')
      + (user ? _row('Delete your account', 'You can delete your account in Settings.', '<a class="btn btn-sm btn-danger" href="#/settings">Open Settings</a>') : '');
  }

  /* ── Page shell: drawn once; the bodies repaint inside it ── */

  function _section(id, heading, inner) {
    return `<div class="settings-section" id="${id}"><h3 class="settings-section-title" aria-level="2">${heading}</h3>${inner}</div>`;
  }

  function _shell() {
    const desktop = _desktop();
    const keys = desktop
      ? `<p class="settings-row-desc">Keys are stored encrypted on this computer. The desktop app sends each one only to its provider or server, never to La Forge's servers.</p>
         <div data-body="keys"></div>
         <div class="settings-actions"><a class="btn btn-sm" href="${OwnKeys.KEYS_ROUTE}">Manage API keys</a></div>`
      : _row('Only in the desktop app', 'The desktop app can use your own API keys. It stores them encrypted on your computer and sends each one only to its provider.');
    const code = desktop ? _section('sec-code', 'Code',
      _row('What it asks about', 'Code reads and searches the folder you open, and reads the pages in its browser, on its own. It asks before it edits or writes a file, runs a command, or opens, clicks, types or presses keys on a web page, unless the permission mode you picked covers it. Full access covers everything.')
      + _row('Nothing carries over', 'The permission mode and every "Always allow" go back to Ask first when you open another folder.')) : '';
    _el.innerHTML = `
      <div class="settings-wrap">
        ${_section('sec-signin', 'Sign-in', '<div data-body="signin"></div>')}
        ${_section('sec-two-step', 'Two-step sign-in', '<div data-body="twostep"></div>')}
        ${_section('sec-connections', 'Connected apps', '<div data-body="connections"></div><div class="settings-actions"><a class="btn btn-sm" href="#/connections">Manage connectors</a></div>')}
        ${_section('sec-keys', 'Your API keys', keys)}
        ${code}
        ${_section('sec-data', 'Your data', '<div data-body="data"></div>')}
      </div>`;
  }

  // The rows are drawn again as answers arrive: a button the keyboard is on keeps it.
  function _fill(name, html) {
    const box = _el && _el.querySelector(`[data-body="${name}"]`);
    if (!box) return box;
    const on = box.contains(document.activeElement) && document.activeElement.id;
    box.innerHTML = html;
    if (on) document.getElementById(on)?.focus();
    return box;
  }

  // A button that was off meanwhile lost the keyboard: give it back, or to the one in its place.
  function _backOn(btn) {
    if (btn.isConnected) btn.disabled = false;
    if (document.activeElement === document.body) document.getElementById(btn.id)?.focus();
  }

  function _paintSignIn() {
    const box = _fill('signin', _signInBody(State.get(State.KEYS.user)));
    // Changing it draws these rows again: the keyboard goes back to the new button.
    box?.querySelector('#sec-password')?.addEventListener('click', () => AuthModal.openPasswordChange(State.get(State.KEYS.user).email, () => document.getElementById('sec-password')?.focus()));
    box?.querySelector('#sec-signout-everywhere')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!await Confirm.ask({ title: 'Sign out of all devices?', message: 'Every session on your account ends, including this one.', confirm: 'Sign out everywhere', danger: true })) return;
      btn.disabled = true;
      try {
        await NICE.signOut({ scope: 'global' });
      } catch (err) {
        btn.disabled = false;
        if (typeof Notify !== 'undefined') Notify.send({ title: 'Sign out failed', message: Utils.plainError(err, 'Could not sign out of all devices. Try again.'), type: 'error' });
      }
    });
  }

  function _paintTwoStep() {
    const box = _fill('twostep', _twoStepBody(State.get(State.KEYS.user)));
    box?.querySelector('#sec-two-step-btn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        if (btn.dataset.action === 'on') await TwoStep.openSetup(btn);
        else if (await Confirm.ask({ title: 'Turn off two-step sign-in?', message: 'La Forge will stop asking for a code when you sign in.', confirm: 'Turn off', danger: true })) await TwoStep.turnOff(_twoStep.factor.id);
      } catch (err) {
        if (typeof Notify !== 'undefined') Notify.send({ title: 'Two-step sign-in', message: Utils.plainError(err), type: 'error' });
      }
      _backOn(btn);
    });
    box?.querySelector('#sec-codes-btn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (btn.dataset.replace && !await Confirm.ask({ title: 'Make new recovery codes?', message: 'Your old codes stop working.', confirm: 'Make new codes', danger: true })) return;
      btn.disabled = true;
      try {
        await TwoStep.showCodes(await TwoStep.newCodes());
        _loadCodes();
      } catch (err) {
        if (typeof Notify !== 'undefined') Notify.send({ title: 'Recovery codes', message: Utils.plainError(err, 'Could not make recovery codes. Try again.'), type: 'error' });
      }
      _backOn(btn);
    });
  }

  function _loadCodes() {
    const mine = _el;
    if (!_twoStep.factor || typeof TwoStep === 'undefined') return;
    Promise.resolve().then(() => TwoStep.recoveryStatus())
      .then(r => { if (_el === mine) { _codes = { state: 'ready', left: r.left || 0, total: r.total || 0 }; _paintTwoStep(); } })
      .catch(() => { if (_el === mine) { _codes = { state: 'error', left: 0, total: 0 }; _paintTwoStep(); } });
  }

  function _loadTwoStep() {
    const mine = _el;
    _paintTwoStep();
    if (!State.get(State.KEYS.user) || typeof TwoStep === 'undefined') { _twoStep = { state: 'ready', factor: null }; _paintTwoStep(); return; }
    TwoStep.factor()
      .then(factor => { if (_el === mine) { _twoStep = { state: 'ready', factor }; _codes = { state: 'loading', left: 0, total: 0 }; _paintTwoStep(); _loadCodes(); } })
      .catch(() => { if (_el === mine) { _twoStep = { state: 'error', factor: null }; _paintTwoStep(); } });
  }

  let _again = false; // Try again had the focus: it has it back when that fails too
  function _paintConnections() {
    if (document.activeElement?.id === 'sec-apps-again') _again = true;
    const btn = _fill('connections', _connectionsBody(State.get(State.KEYS.user)))?.querySelector('#sec-apps-again');
    if (!btn) return;
    btn.addEventListener('click', () => { McpBridge.tryAgain(); _paintConnections(); });
    if (_again) btn.focus();
    _again = false;
  }
  function _paintKeys() { if (_desktop()) _fill('keys', _keysBody()); }
  function _paintData() {
    const box = _fill('data', _dataBody(State.get(State.KEYS.user)));
    box?.querySelector('#sec-export')?.addEventListener('click', () => DataIO.exportData());
  }

  /* ── Render ─────────────────────────────────────────────────── */
  function render(el) {
    // Connectors and Models moved to pages of their own, and Wallet was
    // always one (Ben, 2026-11-30): old ?tab= links land there.
    const query = (window.location.hash || '').split('?')[1] || '';
    const q = new URLSearchParams(query);
    const tabParam = q.get('tab');
    // A sign-in that started before Connections had its own page comes
    // back here with ?<provider>_connected=true: hand it over, query and all.
    if ([...q.keys()].some(k => k.endsWith('_connected'))) {
      location.replace('#/connections?' + query);
      return;
    }
    if (tabParam === 'integrations' || tabParam === 'models' || tabParam === 'vault') {
      location.replace(tabParam === 'integrations' ? '#/connections' : '#/models');
      return;
    }
    if (tabParam === 'wallet') { location.replace('#/billing'); return; }

    destroy();
    _el = el;
    _shell();
    const onUser = () => { _paintSignIn(); _loadTwoStep(); _paintConnections(); _paintData(); };
    State.on(State.KEYS.user, onUser);
    State.on(State.KEYS.mcpConnections, _paintConnections);
    _offs.push(() => State.off(State.KEYS.user, onUser), () => State.off(State.KEYS.mcpConnections, _paintConnections));
    const on = (event, fn) => { document.addEventListener(event, fn); _offs.push(() => document.removeEventListener(event, fn)); };
    if (typeof McpBridge !== 'undefined') on(McpBridge.FAILED, _paintConnections);
    if (typeof ChatSync !== 'undefined') on(ChatSync.EVENT, _paintData);
    if (typeof TwoStep !== 'undefined') {
      document.addEventListener(TwoStep.EVENT, _loadTwoStep);
      _offs.push(() => document.removeEventListener(TwoStep.EVENT, _loadTwoStep));
    }
    if (_desktop()) {
      document.addEventListener(OwnKeys.EVENT, _paintKeys);
      _offs.push(() => document.removeEventListener(OwnKeys.EVENT, _paintKeys));
      const mine = _el;
      OwnKeys.load().then(() => { if (_el === mine) { _keysLoaded = true; _paintKeys(); } });
    }
    onUser();
    _paintKeys();
  }

  function destroy() {
    _offs.forEach(off => off());
    _offs = [];
    _el = null;
    _again = false;
    _keysLoaded = false;
    _twoStep = { state: 'loading', factor: null };
    _codes = { state: 'loading', left: 0, total: 0 };
  }

  return { title, render, destroy };
})();
