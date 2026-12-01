/* ═══════════════════════════════════════════════════════════════════
   NICE — Settings View
   App preferences, notifications, and account settings.
═══════════════════════════════════════════════════════════════════ */

const SettingsView = (() => {
  const title = 'Settings';

  // Fire a registered bus command from a UI handler (command bus, Phase 4).
  function _dispatch(id, params) {
    if (typeof ToolRegistry !== 'undefined') ToolRegistry.execute(id, params || {}).catch(() => {});
  }

  const DEFAULTS = {
    notifications: true,
    sound: false,
  };

  // Signed out, Settings asks for a sign-in instead of drawing the page.
  function _authPrompt(el) {
    const useModal = typeof AuthModal !== 'undefined';
    el.innerHTML = `
      <div class="app-empty">
        <svg class="app-empty-icon" fill="none" stroke="currentColor" stroke-width="1.2"><use href="#icon-profile"/></svg>
        <h2>Sign In Required</h2>
        <p>Sign in to access settings.</p>
        <div class="app-empty-acts">
          ${useModal
            ? '<button type="button" class="btn btn-primary btn-sm" data-auth-prompt>Sign In</button>'
            : '<a href="#/profile" class="btn btn-primary btn-sm">Sign In</a>'}
        </div>
      </div>
    `;
    el.querySelector('[data-auth-prompt]')?.addEventListener('click', () => {
      AuthModal.open('Sign in to access settings');
    });
  }

  function render(el) {
    // Settings is always scrollable. Assert it on every render (not just the
    // router's route-change cleanup), so a post-sign-in re-render that skips
    // the router can't leave the scroll locked.
    el.classList.remove('view-no-scroll');

    const user = State.get('user');
    if (!user) return _authPrompt(el);

    const settings = _getSettings();

    el.innerHTML = `
      <div class="settings-wrap">
        <h1 class="settings-title">Settings</h1>
        <p class="settings-sub">App preferences, notifications, and defaults.</p>

        <!-- Appearance -->
        <div class="settings-section settings-collapsible">
          <h3 class="settings-section-title settings-collapse-toggle" data-collapsed="true">
            <span>Appearance</span>
            <svg class="icon icon-sm settings-chevron" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>
          </h3>
          <div class="settings-collapse-body" style="display:none" id="settings-theme-creator"></div>
        </div>

        <!-- Notifications -->
        <div class="settings-section">
          <h3 class="settings-section-title">Notifications</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Push Notifications</span>
              <span class="settings-row-desc">Receive La Forge's alerts on this device.</span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-notif" ${settings.notifications ? 'checked' : ''} />
              <span class="settings-slider"></span>
            </label>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Sound Effects</span>
              <span class="settings-row-desc">Play a sound for alerts and errors.</span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-sound" ${settings.sound ? 'checked' : ''} />
              <span class="settings-slider"></span>
            </label>
          </div>
        </div>

        <!-- Notification Categories -->
        <div class="settings-section">
          <h3 class="settings-section-title">Notification Categories</h3>
          ${[
            { key:'system', label:'System', desc:'General system notifications.' },
          ].map(cat => {
            const enabled = (settings.notifCategories || {})[cat.key] !== false;
            return `
              <div class="settings-row">
                <div class="settings-row-info">
                  <span class="settings-row-name">${cat.label}</span>
                  <span class="settings-row-desc">${cat.desc}</span>
                </div>
                <label class="settings-switch">
                  <input type="checkbox" class="set-notif-cat" data-cat="${cat.key}" ${enabled ? 'checked' : ''} />
                  <span class="settings-slider"></span>
                </label>
              </div>
            `;
          }).join('')}
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Toast Duration</span>
              <span class="settings-row-desc">How long toast notifications stay visible.</span>
            </div>
            <select id="set-toast-duration" class="filter-select">
              ${[3,5,10].map(s => `<option value="${s}" ${(settings.toastDuration || 5) === s ? 'selected' : ''}>${s} seconds</option>`).join('')}
            </select>
          </div>
        </div>

        <!-- Display -->
        <div class="settings-section">
          <h3 class="settings-section-title">Display</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">High Contrast Mode</span>
              <span class="settings-row-desc">Increase contrast for better readability (WCAG AAA).</span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-high-contrast" ${document.documentElement.getAttribute('data-contrast') === 'high' ? 'checked' : ''} />
              <span class="settings-slider"></span>
            </label>
          </div>
        </div>

        <!-- Subscription -->
        <div class="settings-section">
          <h3 class="settings-section-title">Subscription</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Current Plan</span>
              <span class="settings-row-desc" id="set-plan-name">Loading...</span>
            </div>
            <span class="settings-row-val" id="set-plan-badge" style="font-family:var(--font-m);font-size:.75rem;padding:4px 10px;border:1px solid var(--accent);border-radius:var(--radius);color:var(--accent);text-transform:uppercase;">—</span>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">AI Models</span>
              <span class="settings-row-desc" id="set-token-desc">Models enabled in the Vault</span>
            </div>
            <div style="width:180px;">
              <div class="cost-budget-bar" style="height:8px;margin-bottom:4px;">
                <div class="cost-budget-fill" id="set-token-bar" style="width:0%"></div>
              </div>
              <span style="font-size:.68rem;color:var(--text-muted);" id="set-token-label">0 / 1,000</span>
            </div>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Upgrade Plan</span>
              <span class="settings-row-desc">Get more tokens and more models.</span>
            </div>
            <button class="btn btn-sm btn-primary" id="btn-upgrade-plan">Upgrade</button>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Billing History</span>
              <span class="settings-row-desc">View past token purchases.</span>
            </div>
            <div id="set-billing-history" style="font-size:.75rem;color:var(--text-muted);">Loading...</div>
          </div>
        </div>

        <!-- Billing & Tokens -->
        <div class="settings-section">
          <h3 class="settings-section-title">Billing & Tokens</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Buy Tokens</span>
              <span class="settings-row-desc">Buy tokens for the paid models.</span>
            </div>
            <button class="btn btn-sm btn-buy-tokens" id="btn-buy-tokens-settings">Buy Tokens</button>
          </div>
        </div>

        <!-- Shortcuts -->
        <div class="settings-section">
          <h3 class="settings-section-title">Shortcuts</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Keyboard Shortcuts</span>
              <span class="settings-row-desc">View all available keyboard shortcuts.</span>
            </div>
            <button class="btn btn-sm" id="btn-show-shortcuts">View Shortcuts</button>
          </div>
        </div>

        <!-- Privacy & Data: shown only to someone who already opted in, so
             they can opt out. The offer itself waits for wording that fits
             La Forge (it described missions). -->
        <div class="settings-section" id="set-privacy-section" hidden>
          <h3 class="settings-section-title">Privacy & Data</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Help improve La Forge</span>
              <span class="settings-row-desc">You chose to let NICE SPACESHIP learn from your use to build faster, cheaper models. Turn it off anytime.</span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-training-consent" />
              <span class="settings-slider"></span>
            </label>
          </div>
        </div>

        <!-- Data Management -->
        <div class="settings-section">
          <h3 class="settings-section-title">Data Management</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Export Data</span>
              <span class="settings-row-desc">Download your chats and settings from this device as JSON.</span>
            </div>
            <button class="btn btn-sm" id="btn-export-data">Export</button>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Import Data</span>
              <span class="settings-row-desc">Restore La Forge data from a previously exported JSON file.</span>
            </div>
            <label class="btn btn-sm" for="btn-import-file" style="cursor:pointer">Import</label>
            <input type="file" id="btn-import-file" accept=".json" style="display:none" />
          </div>
        </div>

        <!-- Danger Zone -->
        <div class="settings-section settings-danger">
          <h3 class="settings-section-title">Danger Zone</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Reset All Settings</span>
              <span class="settings-row-desc">Restore all settings to defaults. This cannot be undone.</span>
            </div>
            <button class="btn btn-sm btn-danger" id="btn-reset-settings">Reset</button>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Clear Local Data</span>
              <span class="settings-row-desc">Remove cached data from this device. Account data is preserved.</span>
            </div>
            <button class="btn btn-sm btn-danger" id="btn-clear-cache">Clear</button>
          </div>
          ${user ? `
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Sign out of all devices</span>
              <span class="settings-row-desc">End every session on your account, on every device and browser, including nicespaceship.com. Use it if you lose a device or forget to sign out somewhere.</span>
            </div>
            <button class="btn btn-sm btn-danger" id="btn-signout-everywhere">Sign out</button>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Delete Account</span>
              <span class="settings-row-desc">Permanently delete your account and all your data. This cannot be undone. Export your data first if you want a copy.</span>
            </div>
            <button class="btn btn-sm btn-danger" id="btn-delete-account">Delete</button>
          </div>
          ` : ''}
        </div>

        <div class="settings-actions">
          <button class="btn btn-primary" id="btn-settings-done">Done</button>
        </div>

        ${user ? `
        <div class="modal-overlay" id="modal-delete-account">
          <div class="modal-box">
            <div class="modal-hdr">
              <h3 class="modal-title">Delete account</h3>
              <button class="modal-close" id="close-delete-account" aria-label="Close">
                <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-x"/></svg>
              </button>
            </div>
            <div class="modal-body">
              <p class="settings-row-desc">This permanently deletes your account and what is saved with it, including your connections and billing records. <strong>This cannot be undone.</strong> Chats saved in this browser stay in it.</p>
              <form id="delete-account-form" class="auth-form">
                <div class="auth-field">
                  <label for="delete-account-confirm">Type <strong>DELETE</strong> to confirm</label>
                  <input type="text" id="delete-account-confirm" autocomplete="off" placeholder="DELETE" />
                </div>
                <div class="auth-error" id="delete-account-error"></div>
                <div class="settings-danger-actions">
                  <button type="button" class="btn btn-sm" id="cancel-delete-account">Cancel</button>
                  <button type="submit" class="btn btn-sm btn-danger" id="confirm-delete-account" disabled>Delete my account</button>
                </div>
              </form>
            </div>
          </div>
        </div>
        ` : ''}
      </div>
    `;

    _bindEvents(el);
    _loadSubscriptionData();
    _loadConsent();

    // Collapsible Appearance section — render Theme Creator on first expand
    let _tcRendered = false;
    el.querySelector('.settings-collapse-toggle')?.addEventListener('click', function() {
      const body = this.nextElementSibling;
      const collapsed = this.dataset.collapsed === 'true';
      this.dataset.collapsed = collapsed ? 'false' : 'true';
      body.style.display = collapsed ? '' : 'none';
      this.querySelector('.settings-chevron')?.classList.toggle('settings-chevron--open', collapsed);
      if (collapsed && !_tcRendered) {
        _tcRendered = true;
        const tcContainer = document.getElementById('settings-theme-creator');
        if (tcContainer && typeof ThemeCreatorView !== 'undefined') {
          ThemeCreatorView.render(tcContainer);
        }
      }
    });
  }

  function _getSettings() {
    const saved = localStorage.getItem(Utils.KEYS.settings);
    if (saved) {
      try { return { ...DEFAULTS, ...JSON.parse(saved) }; } catch(e) {}
    }
    return { ...DEFAULTS };
  }

  function _saveSettings(settings) {
    localStorage.setItem(Utils.KEYS.settings, JSON.stringify(settings));
  }

  function _bindEvents(el) {
    // Done: settings save on change, so this just returns the user to the
    // NICE chat.
    document.getElementById('btn-settings-done')?.addEventListener('click', () => {
      if (typeof Router !== 'undefined') Router.navigate('#/');
      else location.hash = '#/';
    });

    // Toggles
    ['set-notif', 'set-sound'].forEach(id => {
      document.getElementById(id)?.addEventListener('change', (e) => {
        const s = _getSettings();
        const key = { 'set-notif': 'notifications', 'set-sound': 'sound' }[id];
        s[key] = e.target.checked;
        _saveSettings(s);
        // Turning Push Notifications on is a user gesture, the only moment we
        // may prompt for browser permission (auto-subscribe on auth never
        // prompts). If the user denies, the toggle stays on but unsubscribed.
        if (id === 'set-notif' && e.target.checked && typeof Notify !== 'undefined' && Notify.subscribePush) {
          Notify.subscribePush({ interactive: true }).catch(() => {});
        }
      });
    });

    // High contrast toggle (Step 54)
    document.getElementById('set-high-contrast')?.addEventListener('change', (e) => {
      if (e.target.checked) {
        document.documentElement.setAttribute('data-contrast', 'high');
        localStorage.setItem(Utils.KEYS.highContrast, '1');
      } else {
        document.documentElement.removeAttribute('data-contrast');
        localStorage.removeItem(Utils.KEYS.highContrast);
      }
    });

    // Notification category toggles
    document.querySelectorAll('.set-notif-cat').forEach(cb => {
      cb.addEventListener('change', () => {
        const s = _getSettings();
        if (!s.notifCategories) s.notifCategories = {};
        s.notifCategories[cb.dataset.cat] = cb.checked;
        _saveSettings(s);
      });
    });

    // Toast duration
    document.getElementById('set-toast-duration')?.addEventListener('change', (e) => {
      const s = _getSettings();
      s.toastDuration = parseInt(e.target.value, 10);
      _saveSettings(s);
    });

    // Training-data consent — write straight to the profiles row.
    document.getElementById('set-training-consent')?.addEventListener('change', async (e) => {
      const user = State.get('user');
      if (!user || typeof SB === 'undefined' || !SB.isReady()) return;
      const on = e.target.checked;
      try {
        const ok = (typeof ConsentPrompt !== 'undefined') ? await ConsentPrompt.setConsent(on) : false;
        if (!ok) throw new Error('consent-write-unavailable');
        if (typeof Notify !== 'undefined') {
          Notify.send({
            title: on ? 'Thanks for helping improve La Forge' : 'Data sharing off',
            message: on ? 'Sharing is back on.' : 'NICE SPACESHIP will no longer learn from your use.',
            type: 'system',
          });
        }
      } catch (err) {
        e.target.checked = !on; // revert on failure
        if (typeof Notify !== 'undefined') {
          Notify.send({ title: 'Update failed', message: 'Could not save preference. Try again.', type: 'agent_error' });
        }
      }
    });

    // Reset
    document.getElementById('btn-reset-settings')?.addEventListener('click', () => {
      if (!confirm('Reset all settings to defaults?')) return;
      localStorage.removeItem(Utils.KEYS.settings);
      render(el);
    });

    // Buy Tokens, shortcuts, export — dispatch the registered bus command so
    // chat, Cmd+K, and these buttons share one definition (command bus, Phase 4).
    document.getElementById('btn-buy-tokens-settings')?.addEventListener('click', () => _dispatch('open-wallet'));
    document.getElementById('btn-show-shortcuts')?.addEventListener('click', () => _dispatch('show-shortcuts'));
    document.getElementById('btn-export-data')?.addEventListener('click', () => _dispatch('export-data'));

    // Import data
    document.getElementById('btn-import-file')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file && typeof DataIO !== 'undefined') DataIO.importData(file);
      e.target.value = ''; // Reset for re-upload
    });

    // Clear cache
    document.getElementById('btn-clear-cache')?.addEventListener('click', () => {
      if (!confirm('Clear all cached data? This will not affect your account.')) return;
      [Utils.KEYS.settings, Utils.KEYS.theme, Utils.KEYS.font].forEach(k => localStorage.removeItem(k));
      render(el);
    });

    // Every other sign-out ends only this device's session. This one ends them
    // all, for a lost device or a shared computer left signed in.
    document.getElementById('btn-signout-everywhere')?.addEventListener('click', async (e) => {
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

    // Delete account — irreversible. Gated by a type-to-confirm dialog; the
    // delete-account edge function re-verifies the caller's JWT and deletes
    // only their own uid (DB FKs cascade personal rows / anonymize community
    // content). On success we wipe local state, sign out, and leave the app.
    const delModal = document.getElementById('modal-delete-account');
    const delInput = document.getElementById('delete-account-confirm');
    const delBtn = document.getElementById('confirm-delete-account');
    const delError = document.getElementById('delete-account-error');
    const closeDelModal = () => {
      delModal?.classList.remove('open');
      if (delInput) delInput.value = '';
      if (delBtn) delBtn.disabled = true;
      if (delError) delError.textContent = '';
    };

    document.getElementById('btn-delete-account')?.addEventListener('click', () => delModal?.classList.add('open'));
    document.getElementById('close-delete-account')?.addEventListener('click', closeDelModal);
    document.getElementById('cancel-delete-account')?.addEventListener('click', closeDelModal);
    delModal?.addEventListener('click', (e) => { if (e.target === delModal) closeDelModal(); });
    delInput?.addEventListener('input', () => { if (delBtn) delBtn.disabled = delInput.value.trim() !== 'DELETE'; });

    document.getElementById('delete-account-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (delInput?.value.trim() !== 'DELETE') return;
      delBtn.disabled = true;
      delBtn.textContent = 'Deleting…';
      if (delError) delError.textContent = '';
      try {
        if (typeof SB === 'undefined' || !SB.isReady()) throw new Error('Not connected. Try again.');
        const { error } = await SB.functions.invoke('delete-account', { body: { confirm: 'DELETE' } });
        if (error) throw new Error(typeof error === 'string' ? error : (error.message || 'Deletion failed'));
        try { await SB.auth.signOut({ scope: 'global' }); } catch { /* already gone */ }
        try { localStorage.clear(); } catch { /* ignore */ }
        State.set('user', null);
        if (typeof Notify !== 'undefined') Notify.send({ title: 'Account deleted', message: 'Your account and data have been permanently removed.', type: 'system' });
        location.href = '/';
      } catch (err) {
        if (delError) delError.textContent = err.message || 'Could not delete your account. Try again.';
        delBtn.disabled = false;
        delBtn.textContent = 'Delete my account';
      }
    });
  }

  // Training-data consent is persisted on the profiles row, not localStorage —
  // it is a server-enforced grant, so the DB is the source of truth.
  async function _loadConsent() {
    const cb = document.getElementById('set-training-consent');
    const user = State.get('user');
    if (!cb || !user || typeof SB === 'undefined' || !SB.isReady()) return;
    try {
      const profile = await SB.db('profiles').get(user.id);
      cb.checked = !!(profile && profile.training_consent);
      if (cb.checked) document.getElementById('set-privacy-section')?.removeAttribute('hidden');
    } catch (e) { /* leave unchecked (opt-in default) on read failure */ }
  }

  async function _loadSubscriptionData() {
    const user = State.get('user');
    if (!user) return;

    // Plan info from the Subscription SSOT. The old hardcoded tier map only
    // knew 'free' and the retired 'starpass', so paying Pro subscribers saw
    // "Free" on the one page they open to verify their plan.
    let plan = 'free';
    let addons = [];
    if (typeof Subscription !== 'undefined') {
      const loadedFor = State.get('user')?.id;
      await Subscription.init();
      document.dispatchEvent(new CustomEvent('nice:subscription-change', { detail: { userId: loadedFor } }));
      plan = Subscription.getCurrentPlan();
      addons = Subscription.getAddons();
    }

    const tier = typeof Subscription !== 'undefined' ? Subscription.getPlanTier(plan) : { label: 'Free', price: 0, color: '#94a3b8' };
    const addonNames = { claude: 'Claude add-on', premium: 'Premium add-on' };
    const planLabel = tier.label
      + (tier.price ? ` ($${tier.price}/mo)` : '')
      + (addons.length ? ' + ' + addons.map(a => addonNames[a] || a).join(' + ') : '');

    const planNameEl = document.getElementById('set-plan-name');
    const planBadgeEl = document.getElementById('set-plan-badge');
    if (planNameEl) planNameEl.textContent = planLabel;
    if (planBadgeEl) {
      planBadgeEl.textContent = tier.label;
      planBadgeEl.style.color = `var(--mono, ${tier.color})`;
      planBadgeEl.style.borderColor = `var(--mono, ${tier.color})`;
    }

    // LLM connections
    const tokenLabel = document.getElementById('set-token-label');
    const tokenBar = document.getElementById('set-token-bar');
    const enabledMdls = State.get('enabled_models') || {};
    const connections = Object.keys(enabledMdls).filter(k => enabledMdls[k]).length;
    const totalModels = typeof VaultView !== 'undefined' && VaultView.MODEL_CATALOG ? VaultView.MODEL_CATALOG.length : 10;
    if (tokenLabel) tokenLabel.textContent = `${connections} of ${totalModels} AI models enabled`;
    if (tokenBar) {
      const pct = (connections / totalModels) * 100;
      tokenBar.style.width = pct + '%';
      tokenBar.className = 'cost-budget-fill';
    }

    // Billing history lives in the Wallet (token_transactions is the SSOT);
    // the old hardcoded "No billing history yet." lied to paying users.
    const historyEl = document.getElementById('set-billing-history');
    if (historyEl) {
      historyEl.innerHTML = '<a href="#/wallet" class="link">View transactions in the Wallet</a>';
    }

    // Upgrade button — navigate to Wallet for plan management
    document.getElementById('btn-upgrade-plan')?.addEventListener('click', () => {
      if (typeof Router !== 'undefined') Router.navigate('#/wallet');
      else location.hash = '#/wallet';
    });
  }

  function destroy() {
    if (typeof ThemeCreatorView !== 'undefined' && ThemeCreatorView.destroy) {
      ThemeCreatorView.destroy();
    }
  }

  return { title, render, destroy };
})();
