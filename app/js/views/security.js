/* ═══════════════════════════════════════════════════════════════════
   La Forge — Security View
   What La Forge holds for this account and where it keeps it: how you
   sign in, the apps you connected, your own API keys, what Code may do
   and where your chats are saved. Everything here is read from the
   account or this device; nothing is a sample or a self-reported score.
   Connections and Models are ConnectionsView; Wallet is WalletView.
═══════════════════════════════════════════════════════════════════ */

const SecurityView = (() => {
  const title = 'Security';

  const SIGN_IN_METHODS = { email: 'Email', google: 'Google', github: 'GitHub', azure: 'Microsoft', apple: 'Apple' };

  let _el = null;
  let _offs = [];

  const _esc = (s) => Utils.esc(s);
  const _desktop = () => typeof OwnKeys !== 'undefined' && OwnKeys.available();

  function _methods(user) {
    const meta = user.app_metadata || {};
    const ids = Array.isArray(meta.providers) ? meta.providers : (meta.provider ? [meta.provider] : []);
    const names = ids.map(id => SIGN_IN_METHODS[id] || id);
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

  function _signInSection(user) {
    if (!user) {
      return `
        <div class="settings-section" id="sec-signin">
          <h3 class="settings-section-title">Sign-in</h3>
          ${_row('Not signed in', 'Sign in to use La Forge\'s models and connect your apps.', '<a class="btn btn-sm" href="#/profile">Sign in</a>')}
        </div>`;
    }
    const last = user.last_sign_in_at ? Utils.formatDateTime(user.last_sign_in_at) : '';
    return `
      <div class="settings-section" id="sec-signin">
        <h3 class="settings-section-title">Sign-in</h3>
        ${_row(_esc(user.email || 'Your account'), 'Signed in with ' + _esc(_methods(user)) + (last ? '. Last sign-in ' + _esc(last) + '.' : '.'))}
        ${_row('Sign out of all devices', 'End every session on your account, on every device and browser, including this one. Use it if you lose a device or forget to sign out somewhere.', '<button class="btn btn-sm btn-danger" id="sec-signout-everywhere">Sign out</button>')}
      </div>`;
  }

  function _connectionsSection(user) {
    let body;
    if (!user) {
      body = _row('Sign in to connect apps', 'Connections belong to your account.');
    } else {
      const rows = State.get('mcp_connections');
      if (!Array.isArray(rows)) {
        body = _row('Loading your connections…', '');
      } else if (!rows.length) {
        body = _row('No apps connected', 'When you connect an app, La Forge\'s server keeps its sign-in for your account. You can disconnect it at any time.');
      } else {
        body = rows.map(c => {
          const broken = c.status === 'error';
          const since = c.created_at ? 'Connected ' + _esc(Utils.formatDate(c.created_at)) : 'Connected';
          return _row(
            `<span class="status-dot ${broken ? 'dot-r' : 'dot-g'}" aria-hidden="true"></span> ${_esc(c.name || 'App')}`,
            broken ? 'Stopped working. Reconnect it in Connections.' : since + '.'
          );
        }).join('');
      }
    }
    return `
      <div class="settings-section" id="sec-connections">
        <h3 class="settings-section-title">Connected apps</h3>
        ${body}
        <div class="settings-actions"><a class="btn btn-sm" href="#/connections">Manage connections</a></div>
      </div>`;
  }

  function _keysSection() {
    if (!_desktop()) {
      return `
        <div class="settings-section" id="sec-keys">
          <h3 class="settings-section-title">Your API keys</h3>
          ${_row('Only in the desktop app', 'The desktop app can use your own API keys. It stores them encrypted on your computer and sends each one only to its provider.')}
        </div>`;
    }
    const groups = [...OwnKeys.groups()];
    const body = groups.length
      ? groups.map(([, g]) => _row(_esc(g.label), g.error ? 'The key no longer works: ' + _esc(g.error) : 'Key saved on this computer.')).join('')
      : _row('No keys saved', 'Add a key to use your own account with a provider.');
    return `
      <div class="settings-section" id="sec-keys">
        <h3 class="settings-section-title">Your API keys</h3>
        <p class="settings-row-desc">Keys are stored encrypted on this computer. The desktop app sends each one only to its provider, never to La Forge's servers.</p>
        ${body}
        <div class="settings-actions"><button class="btn btn-sm" id="sec-manage-keys">Manage API keys</button></div>
      </div>`;
  }

  function _codeSection() {
    if (!_desktop()) return '';
    return `
      <div class="settings-section" id="sec-code">
        <h3 class="settings-section-title">Code</h3>
        ${_row('Asks before it changes anything', 'Code reads and searches the folder you open on its own. It asks before it edits a file, runs a command or uses a web page, unless the permission mode you picked covers it.')}
        ${_row('Nothing carries over', 'The permission mode and every "Always allow" go back to Ask when you open another folder.')}
      </div>`;
  }

  function _dataSection(user) {
    return `
      <div class="settings-section" id="sec-data">
        <h3 class="settings-section-title">Your data</h3>
        ${_row('Chats stay on this device', 'Your projects and chats are saved in this ' + (_desktop() ? 'app' : 'browser') + ' only. La Forge\'s servers keep no copy of them.')}
        ${_row('Export your data', 'Download your chats and settings as a JSON file.', '<button class="btn btn-sm" id="sec-export">Export</button>')}
        ${user ? _row('Delete your account', 'You can delete your account in Settings.', '<a class="btn btn-sm btn-danger" href="#/settings">Open Settings</a>') : ''}
      </div>`;
  }

  function _paint() {
    if (!_el) return;
    const user = State.get('user');
    _el.innerHTML = `
      <div class="settings-wrap">
        ${_signInSection(user)}
        ${_connectionsSection(user)}
        ${_keysSection()}
        ${_codeSection()}
        ${_dataSection(user)}
      </div>`;
    _bind();
  }

  function _bind() {
    _el.querySelector('#sec-signout-everywhere')?.addEventListener('click', async (e) => {
      if (!confirm('Sign out of all devices? Every session on your account ends, including this one.')) return;
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await NICE.signOut({ scope: 'global' });
      } catch (err) {
        btn.disabled = false;
        if (typeof Notify !== 'undefined') Notify.send({ title: 'Sign out failed', message: err?.message || 'Could not sign out of all devices. Try again.', type: 'error' });
      }
    });
    _el.querySelector('#sec-manage-keys')?.addEventListener('click', (e) => { OwnKeys.load(); OwnKeys.openKeys(e.currentTarget); });
    _el.querySelector('#sec-export')?.addEventListener('click', () => DataIO.exportData());
  }

  /* ── Render ─────────────────────────────────────────────────── */
  function render(el) {
    // Connections and Models moved to their own page, and Wallet was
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
      location.replace('#/connections?tab=' + (tabParam === 'integrations' ? 'integrations' : 'models'));
      return;
    }
    if (tabParam === 'wallet') { location.replace('#/wallet'); return; }

    destroy();
    _el = el;
    const repaint = () => _paint();
    State.on('user', repaint);
    State.on('mcp_connections', repaint);
    _offs.push(() => State.off('user', repaint), () => State.off('mcp_connections', repaint));
    if (_desktop()) {
      document.addEventListener(OwnKeys.EVENT, repaint);
      _offs.push(() => document.removeEventListener(OwnKeys.EVENT, repaint));
      OwnKeys.load();
    }
    _paint();
  }

  function destroy() {
    _offs.forEach(off => off());
    _offs = [];
    _el = null;
  }

  return { title, render, destroy };
})();
