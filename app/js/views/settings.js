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
  };

  // Signed out, Settings asks for a sign-in instead of drawing the page.
  function _authPrompt(el) {
    const useModal = typeof AuthModal !== 'undefined';
    el.innerHTML = `
      <div class="app-empty">
        <svg class="app-empty-icon" fill="none" stroke="currentColor" stroke-width="1.2"><use href="#icon-profile"/></svg>
        <h2>Sign in to open Settings</h2>
        <div class="app-empty-acts">
          ${useModal
            ? '<button type="button" class="btn btn-primary btn-sm" data-auth-prompt>Sign in</button>'
            : '<a href="#/profile" class="btn btn-primary btn-sm">Sign in</a>'}
        </div>
      </div>
      ${_computerApi() ? '<div class="settings-wrap"><div class="settings-section" id="settings-computer" hidden></div></div>' : ''}
    `;
    // This computer's own switch, not the account's: Code works signed out.
    _bindComputer(el);
    el.querySelector('[data-auth-prompt]')?.addEventListener('click', () => {
      AuthModal.open('Sign in to open Settings');
    });
  }

  function render(el) {
    // Settings is always scrollable. Assert it on every render (not just the
    // router's route-change cleanup), so a post-sign-in re-render that skips
    // the router can't leave the scroll locked.
    el.classList.remove('view-no-scroll');
    _draw(el);
    // The account is read after a page opened by its address is drawn, and
    // can change. Told of the same one again, the page stays as it is.
    let who = _who(State.get('user'));
    State.onScoped('user', (u) => {
      if (_who(u) === who) return;
      who = _who(u);
      _draw(el);
    });
    State.onScoped('token_balance', _paintBalance);
  }

  const _who = (user) => (user ? user.id : user);

  function _draw(el) {
    const user = State.get('user');
    if (!user) {
      // Neither page while a sign-in kept here is still being read.
      if (user === undefined && Utils.hasAuthSession()) el.innerHTML = '<div class="settings-wrap"><p class="settings-sub">Loading…</p></div>';
      else _authPrompt(el);
      return;
    }

    const settings = _getSettings();

    el.innerHTML = `
      <div class="settings-wrap">
        <p class="settings-sub">App preferences, notifications, and defaults.</p>

        <!-- Appearance -->
        <div class="settings-section">
          <h3 class="settings-section-title" aria-level="2">Appearance</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Font</span>
              <span class="settings-row-desc">For every theme. One you made with fonts of its own keeps them.</span>
            </div>
            <button type="button" class="btn btn-sm" id="btn-font" aria-label="Font: ${_fontName()}. Choose another">${_fontName()}</button>
          </div>
        </div>

        <!-- Chats on every device (ChatSync) -->
        ${typeof ChatSync !== 'undefined' && State.get('user') ? `<div class="settings-section" id="settings-chats">
          <h3 class="settings-section-title" aria-level="2">Chats</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Sync chats with your account</span>
              <span class="settings-row-desc">Your projects, chats and memory notes are kept in your account too, so your other devices with this on have them, with the files you send, the pictures NICE makes and the files you add to a project. Off, new ones are kept only in this ${Utils.here()}, for this account, and your other devices don't have them.${ChatSync.clears ? ' ' + ChatSync.clears() : ''}</span>
              <span class="settings-row-desc settings-chat-behind" role="status"></span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-chat-sync" ${ChatSync.enabled() ? 'checked' : ''} aria-label="Sync chats with your account" />
              <span class="settings-slider"></span>
            </label>
          </div>
          <!-- Off, while the account still holds what was synced: _bindChatCopy -->
          <div class="settings-row" id="settings-chat-copy" hidden>
            <div class="settings-row-info">
              <span class="settings-row-name">Copy in your account</span>
              <span class="settings-row-desc">What you synced before is still there.</span>
            </div>
            <button type="button" class="btn btn-sm" aria-label="Remove the copy in your account">Remove</button>
          </div>
        </div>` : ''}

        <!-- Memory (MemoryStore) -->
        ${typeof MemoryStore !== 'undefined' ? `<div class="settings-section" id="settings-memory">
          <h3 class="settings-section-title" aria-level="2">Memory</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Use memory in chats</span>
              <span class="settings-row-desc">Your chats know these notes about you, except temporary and scheduled ones. They're kept on this device, and in your account if you sync chats. Ask NICE to remember or forget one, or add your own.</span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-memory" ${MemoryStore.enabled() ? 'checked' : ''} aria-label="Use memory in chats" />
              <span class="settings-slider"></span>
            </label>
          </div>
          <ul class="memory-list" id="memory-list" aria-label="Notes in memory">${_memoryItemsHTML()}</ul>
          <form class="memory-add" id="memory-add">
            <input type="text" id="memory-text" class="memory-input" maxlength="${MemoryStore.ITEM_MAX}" placeholder="For example: I write in UK English" aria-label="A note to remember" autocomplete="off" />
            <button type="submit" class="btn btn-sm">Add</button>
          </form>
        </div>` : ''}

        <!-- Code's computer control (desktop app, Mac): filled in by _bindComputer -->
        ${_computerApi() ? '<div class="settings-section" id="settings-computer" hidden></div>' : ''}

        <!-- Notifications -->
        <div class="settings-section">
          <h3 class="settings-section-title" aria-level="2">Notifications</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Push notifications</span>
              <span class="settings-row-desc">${PUSH_SAYS}</span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-notif" ${settings.notifications ? 'checked' : ''} aria-label="Push notifications" />
              <span class="settings-slider"></span>
            </label>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Notice length</span>
              <span class="settings-row-desc">How long a notice stays on screen.</span>
            </div>
            <select id="set-toast-duration" class="filter-select" aria-label="Notice length">
              ${[3,5,10].map(s => `<option value="${s}" ${(settings.toastDuration || 5) === s ? 'selected' : ''}>${s} seconds</option>`).join('')}
            </select>
          </div>
        </div>

        <!-- Display -->
        <div class="settings-section">
          <h3 class="settings-section-title" aria-level="2">Display</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">High contrast</span>
              <span class="settings-row-desc">Black, white and yellow, for text that is easier to read.</span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-high-contrast" ${document.documentElement.getAttribute('data-contrast') === 'high' ? 'checked' : ''} aria-label="High contrast" />
              <span class="settings-slider"></span>
            </label>
          </div>
        </div>

        <!-- Credit -->
        <div class="settings-section">
          <h3 class="settings-section-title" aria-level="2">Credit</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Balance</span>
              <span class="settings-row-desc" id="set-plan-name">The free models need no credit.</span>
            </div>
            ${typeof Subscription !== 'undefined' && Subscription.canBuy && !Subscription.canBuy()
              ? '<button class="btn btn-sm" id="btn-buy-tokens-settings">Open</button>'
              : '<button class="btn btn-sm btn-primary" id="btn-buy-tokens-settings">Add credit</button>'}
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Credit history</span>
              <span class="settings-row-desc">Credit you added, and any refunds.</span>
            </div>
            <div id="set-billing-history" style="font-size:.75rem;color:var(--text-muted);">Loading...</div>
          </div>
        </div>

        <!-- Shortcuts -->
        <div class="settings-section">
          <h3 class="settings-section-title" aria-level="2">Shortcuts</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Keyboard shortcuts</span>
              <span class="settings-row-desc">View all available keyboard shortcuts.</span>
            </div>
            <button class="btn btn-sm" id="btn-show-shortcuts">Show shortcuts</button>
          </div>
        </div>

        <!-- Privacy & Data: shown only to someone who already opted in, so
             they can opt out. The offer itself waits for wording that fits
             LaForge (it described missions). -->
        <div class="settings-section" id="set-privacy-section" hidden>
          <h3 class="settings-section-title" aria-level="2">Privacy & Data</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Help improve LaForge</span>
              <span class="settings-row-desc">You chose to let NICE SPACESHIP learn from your use to build faster, cheaper models. Turn it off anytime.</span>
            </div>
            <label class="settings-switch">
              <input type="checkbox" id="set-training-consent" aria-label="Help improve LaForge" />
              <span class="settings-slider"></span>
            </label>
          </div>
        </div>

        <!-- Data Management -->
        <div class="settings-section">
          <h3 class="settings-section-title" aria-level="2">Your data</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Export data</span>
              <span class="settings-row-desc">Download your chats and settings from this device as JSON. Files and pictures are not in it.</span>
            </div>
            <button class="btn btn-sm" id="btn-export-data">Export</button>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Import data</span>
              <span class="settings-row-desc">Restore LaForge data from a previously exported JSON file.</span>
            </div>
            <button type="button" class="btn btn-sm" id="btn-import-data">Import</button>
            <input type="file" id="btn-import-file" accept=".json" hidden />
          </div>
        </div>

        <!-- Danger Zone -->
        <div class="settings-section settings-danger">
          <h3 class="settings-section-title" aria-level="2">Danger zone</h3>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Reset notifications and display</span>
              <span class="settings-row-desc">Notifications, notice length and high contrast go back to their defaults. Chat sync, memory and the rest stay as they are.</span>
            </div>
            <button class="btn btn-sm btn-danger" id="btn-reset-settings">Reset</button>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Reset look and settings</span>
              <span class="settings-row-desc">The theme and font on this device go back to their defaults, with notifications and high contrast. The themes you made, your chats and account stay.</span>
            </div>
            <button class="btn btn-sm btn-danger" id="btn-clear-cache">Reset</button>
          </div>
          ${user ? `
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Sign out of all devices</span>
              <span class="settings-row-desc">End every session on your account, on every device and browser, including this one. Use it if you lose a device or forget to sign out somewhere.</span>
            </div>
            <button class="btn btn-sm btn-danger" id="btn-signout-everywhere">Sign out</button>
          </div>
          <div class="settings-row">
            <div class="settings-row-info">
              <span class="settings-row-name">Delete account</span>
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
          <div class="modal-box" role="dialog" aria-modal="true" aria-labelledby="delete-account-title">
            <div class="modal-hdr">
              <h3 class="modal-title" id="delete-account-title">Delete account</h3>
              <button class="modal-close" id="close-delete-account" aria-label="Close">
                <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-x"/></svg>
              </button>
            </div>
            <div class="modal-body">
              <p class="settings-row-desc">This permanently deletes your account and what is saved with it, including your chats, connections and billing records. <strong>This cannot be undone.</strong></p>
              <p class="settings-row-desc" id="delete-account-device">LaForge will also try to clear chats, files, pictures and settings for every account used in this ${Utils.here()}.${window.NiceDesktop && window.NiceDesktop.isDesktop ? ' Your own API keys stay in the app; remove them on Models &gt; Keys.' : ''}</p>
              <form id="delete-account-form" class="auth-form">
                <div class="auth-field">
                  <label for="delete-account-confirm">Type <strong>DELETE</strong> to confirm</label>
                  <input type="text" id="delete-account-confirm" autocomplete="off" placeholder="DELETE" aria-describedby="delete-account-error" />
                </div>
                <div class="auth-error" id="delete-account-error" role="alert"></div>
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
    _paintPush();
    _paintBalance();
    _loadSubscriptionData();
    _loadConsent();
  }

  function _fontName() {
    return typeof Font !== 'undefined' && Font.current() !== 'auto' ? Utils.esc(Font.name(Font.current())) : "The theme's own";
  }

  function _getSettings() {
    const saved = localStorage.getItem(Utils.KEYS.settings);
    if (saved) {
      try { return { ...DEFAULTS, ...JSON.parse(saved) }; } catch(e) {}
    }
    return { ...DEFAULTS };
  }

  // Keeps one of the settings on this device. False when there is no room,
  // even without what LaForge can do without: the user is told, and the
  // control goes back to what is kept.
  function _keep(key, value) {
    const write = () => { try { localStorage.setItem(key, value); return true; } catch { return false; } };
    if (write() || (Utils.makeRoom() && write())) return true;
    if (typeof Notify !== 'undefined') Notify.send({ title: 'Setting not saved', message: `This ${Utils.here()} is out of storage, so the change was not kept.`, type: 'error' });
    return false;
  }
  const _saveSettings = (settings) => _keep(Utils.KEYS.settings, JSON.stringify(settings));

  const _escM = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function _memoryItemsHTML() {
    const items = MemoryStore.list(), waiting = MemoryStore.waiting();
    const full = items.length >= MemoryStore.MAX_ITEMS;
    const row = (x, held) => {
      const id = _escM(x.id), text = _escM(x.text);
      const action = held
        ? `<button type="button" class="btn btn-sm" data-memory-keep="${id}" aria-label="Add ${text} to memory" ${full ? 'disabled' : ''}>Add</button>`
        : x.source === 'nice' ? '<span class="memory-from">from NICE</span>' : '';
      return `<li class="memory-item${held ? ' memory-waiting' : ''}"><span class="memory-text">${text}</span>${action}<button type="button" class="memory-x" data-memory-remove="${id}" aria-label="Forget: ${text}"><svg class="icon icon-xs" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-x"/></svg></button></li>`;
    };
    const active = items.map(x => row(x, false)).join('') || '<li class="memory-empty">Nothing yet.</li>';
    if (!waiting.length) return active;
    return `<li class="memory-empty">Waiting on this device only. Chats do not use these notes.${full ? ' Forget a note from memory below to make room.' : ''}</li>`
      + waiting.map(x => row(x, true)).join('') + '<li class="memory-empty">In memory</li>' + active;
  }

  let _onMemory = null;
  let _onSynced = null;
  function _bindMemory(el) {
    const box = el.querySelector('#settings-memory');
    if (!box) return;
    const paint = () => { const list = el.querySelector('#memory-list'); if (list) list.innerHTML = _memoryItemsHTML(); };
    box.querySelector('#set-memory')?.addEventListener('change', (e) => {
      if (!MemoryStore.setEnabled(e.target.checked)) e.target.checked = MemoryStore.enabled();
    });
    box.querySelector('#memory-add')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = box.querySelector('#memory-text');
      const r = MemoryStore.add(input.value, 'user');
      if (r.error === 'full' && typeof Notify !== 'undefined') Notify.send({ title: 'Memory is full', message: `It holds ${MemoryStore.MAX_ITEMS} notes. Forget one to add another.`, type: 'error' });
      if (r.item) input.value = '';
      input.focus();
    });
    box.addEventListener('click', (e) => {
      const keep = e.target.closest('[data-memory-keep]');
      if (keep) {
        const note = MemoryStore.waiting().find(x => x.id === keep.dataset.memoryKeep);
        if (note && MemoryStore.add(note.text, note.source).item) box.querySelector('#memory-text')?.focus();
        return;
      }
      const x = e.target.closest('[data-memory-remove]');
      if (!x || Utils.secondPress(e) === 2) return; // the next one moves into its place
      const items = [...box.querySelectorAll('[data-memory-remove]')];
      const at = items.indexOf(x);
      MemoryStore.remove(x.dataset.memoryRemove);
      // Focus stays in the list: the next note's button, or the box.
      const after = [...box.querySelectorAll('[data-memory-remove]')];
      (after[Math.min(at, after.length - 1)] || box.querySelector('#memory-text'))?.focus();
    });
    if (_onMemory) document.removeEventListener(MemoryStore.EVENT, _onMemory);
    _onMemory = () => paint();
    document.addEventListener(MemoryStore.EVENT, _onMemory);
  }

  /* ── Code: computer control (NiceDesktop.computer, Mac and Windows) ──
     Off until the user turns it on; turning it on asks again in a dialog
     of the desktop app's own, then macOS asks for its two permissions.
     Windows asks for none, but keeps LaForge out of apps run as
     administrator. */
  const _computerPlatform = () => (typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.platform) || '';
  const _computerApi = () => (['darwin', 'win32'].includes(_computerPlatform()) && window.NiceDesktop.computer) || null;
  const _permWord = (v) => (v === true || v === 'granted' ? 'Allowed' : v === 'not-determined' ? 'Not asked yet' : 'Not allowed');

  function _computerHTML(st) {
    if (!st.supported) {
      return `<h3 class="settings-section-title" aria-level="2">Code</h3>
        <div class="settings-row"><div class="settings-row-info">
          <span class="settings-row-name">Let Code use your computer</span>
          <span class="settings-row-desc">This build of LaForge doesn't have computer control.</span>
        </div></div>`;
    }
    const perm = (id, name, value, desc) => `
      <div class="settings-row">
        <div class="settings-row-info">
          <span class="settings-row-name">${name}: ${_permWord(value)}</span>
          <span class="settings-row-desc">${desc}</span>
        </div>
        <button type="button" class="btn btn-sm" data-computer-privacy="${id}">Open System Settings</button>
      </div>`;
    return `<h3 class="settings-section-title" aria-level="2">Code</h3>
      <div class="settings-row">
        <div class="settings-row-info">
          <span class="settings-row-name">Let Code use your computer</span>
          <span class="settings-row-desc">Code's agent sees your screen and uses the mouse and keyboard in apps you allow, one at a time. Browsers can only be seen, terminals and code editors only clicked, and it never types passwords or payment details. Screenshots are charged like any image. A bar shows while it works; Stop or ${_escM(st.hotkey || '⌘⇧Esc')} stops it. Starts with your next Code session.</span>
        </div>
        <label class="settings-switch">
          <input type="checkbox" id="set-computer" ${st.enabled ? 'checked' : ''} aria-label="Let Code use your computer" />
          <span class="settings-slider"></span>
        </label>
      </div>
      ${_computerPlatform() === 'win32' ? `
      <div class="settings-row">
        <div class="settings-row-info">
          <span class="settings-row-name">Apps run as administrator</span>
          <span class="settings-row-desc">Windows doesn't let LaForge control apps you run as administrator, or the User Account Control prompt. Code asks you to do those steps yourself.</span>
        </div>
      </div>` : st.enabled ? perm('accessibility', 'Accessibility', st.accessibility, 'Lets LaForge use the mouse and keyboard. Turn on LaForge in Privacy &amp; Security &gt; Accessibility.')
        + perm('screen', 'Screen Recording', st.screen, 'Lets LaForge see the screen. Turn on LaForge in Privacy &amp; Security &gt; Screen &amp; System Audio Recording, then quit and reopen LaForge.') : ''}`;
  }

  async function _bindComputer(el) {
    const api = _computerApi();
    const box = el.querySelector('#settings-computer');
    if (!api || !box) return;
    const paint = (st) => {
      if (!st || !box.isConnected) return;
      box.innerHTML = _computerHTML(st);
      box.hidden = false;
    };
    let st = null;
    try { st = await api.status(); } catch { st = null; }
    paint(st);
    box.addEventListener('change', async (e) => {
      if (e.target.id !== 'set-computer') return;
      const want = e.target.checked;
      e.target.disabled = true;
      let next = null;
      try { next = await api.setEnabled(want); } catch (err) { if (typeof Notify !== 'undefined') Notify.send({ title: 'Computer control', message: (err && err.message) || 'It could not be changed.', type: 'error' }); }
      try { next = next || await api.status(); } catch {}
      paint(next);
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-computer-privacy]');
      if (b) api.openPrivacy(b.dataset.computerPrivacy).catch(() => {});
    });
    // Back from System Settings: the permissions may have changed.
    const onFocus = async () => {
      if (!box.isConnected) { window.removeEventListener('focus', onFocus); return; }
      try { paint(await api.status()); } catch {}
    };
    window.addEventListener('focus', onFocus);
  }

  // With sync off, what was synced before stays in the account until it is
  // removed here.
  function _bindChatCopy(el) {
    const row = el.querySelector('#settings-chat-copy');
    if (!row || !ChatSync.hasCopy) return () => {};
    const show = async () => {
      const there = !ChatSync.enabled() && await ChatSync.hasCopy();
      row.hidden = !there || ChatSync.enabled();
    };
    row.querySelector('button').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!await Confirm.ask({ title: 'Remove the copy in your account?', message: 'Your chats stay on the devices that have them. Turn sync off on your other devices first, or they send theirs again.', confirm: 'Remove', danger: true })) return;
      btn.disabled = true;
      const gone = await ChatSync.removeCopy();
      btn.disabled = false;
      if (gone) row.hidden = true;
      else Notify.send({ title: 'Copy not removed', message: 'Some of it may be left. Try again.', type: 'error' });
    });
    show();
    return show;
  }

  function _bindEvents(el) {
    _bindMemory(el);
    _bindComputer(el);
    // The box shows what sync is: when the choice could not be saved
    // (ChatSync says so itself), it goes back.
    const showCopy = _bindChatCopy(el);
    // What sync could not copy yet: now, and after each of its rounds.
    const behind = el.querySelector('.settings-chat-behind');
    if (behind && ChatSync.behind) {
      _onSynced = () => { behind.textContent = ChatSync.behind(); };
      document.addEventListener(ChatSync.EVENT, _onSynced);
      _onSynced();
    }
    el.querySelector('#set-chat-sync')?.addEventListener('change', (e) => {
      if (!ChatSync.setEnabled(e.target.checked)) e.target.checked = ChatSync.enabled();
      showCopy();
    });
    // Done: settings save on change, so this just returns the user to the
    // NICE chat.
    document.getElementById('btn-settings-done')?.addEventListener('click', () => {
      if (typeof Router !== 'undefined') Router.navigate('#/');
      else location.hash = '#/';
    });

    // Push Notifications. (Sound Effects stood beside it; nothing in the
    // app ever played a sound, so that switch is gone.)
    document.getElementById('set-notif')?.addEventListener('change', async (e) => {
      const s = _getSettings();
      s.notifications = e.target.checked;
      // Turning Push Notifications on is a user gesture, the only moment we
      // may prompt for browser permission (auto-subscribe on auth never
      // prompts).
      if (_saveSettings(s) && s.notifications && typeof Notify !== 'undefined') {
        await Notify.requestPermission();
        Notify.subscribePush().catch(() => {});
      }
      _paintPush();
    });

    // High contrast toggle (Step 54)
    document.getElementById('set-high-contrast')?.addEventListener('change', (e) => {
      if (e.target.checked) {
        if (!_keep(Utils.KEYS.highContrast, '1')) { e.target.checked = false; return; }
        document.documentElement.setAttribute('data-contrast', 'high');
      } else {
        document.documentElement.removeAttribute('data-contrast');
        localStorage.removeItem(Utils.KEYS.highContrast);
      }
    });

    // Toast duration
    document.getElementById('set-toast-duration')?.addEventListener('change', (e) => {
      const s = _getSettings();
      s.toastDuration = parseInt(e.target.value, 10);
      if (!_saveSettings(s)) e.target.value = String(_getSettings().toastDuration || 5);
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
            title: on ? 'Thanks for helping improve LaForge' : 'Data sharing off',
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
    // Both redraw only if Settings is still the page showing: the question
    // can be answered after the user has gone elsewhere, and the router
    // draws every page into this same element. The keyboard stays on the
    // button, which is a new one then.
    const here = el.querySelector('.settings-wrap');
    const contrastOff = () => {
      document.documentElement.removeAttribute('data-contrast');
      localStorage.removeItem(Utils.KEYS.highContrast);
    };
    // It says what it puts back. It used to promise every setting on the
    // page and reset the notification ones only; chat sync, memory and
    // Code's computer control are not for one button to turn over.
    document.getElementById('btn-reset-settings')?.addEventListener('click', async () => {
      if (!await Confirm.ask({ title: 'Reset notifications and display?', message: 'Notifications, notice length and high contrast go back to their defaults.', confirm: 'Reset', danger: true })) return;
      localStorage.removeItem(Utils.KEYS.settings);
      contrastOff();
      if (here.isConnected) _draw(el);
      document.getElementById('btn-reset-settings')?.focus();
    });

    // Buy Tokens, shortcuts, export — dispatch the registered bus command so
    // chat, Cmd+K, and these buttons share one definition (command bus, Phase 4).
    document.getElementById('btn-buy-tokens-settings')?.addEventListener('click', () => _dispatch('open-wallet'));
    document.getElementById('btn-show-shortcuts')?.addEventListener('click', () => _dispatch('show-shortcuts'));
    document.getElementById('btn-export-data')?.addEventListener('click', () => _dispatch('export-data'));

    // The font for every theme.
    document.getElementById('btn-font')?.addEventListener('click', () => Font.pick(() => {
      const b = document.getElementById('btn-font');
      if (b) { b.textContent = _fontName(); b.setAttribute('aria-label', `Font: ${_fontName()}. Choose another`); }
    }));

    // Import data
    document.getElementById('btn-import-data')?.addEventListener('click', () => document.getElementById('btn-import-file').click());
    document.getElementById('btn-import-file')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file && typeof DataIO !== 'undefined') DataIO.importData(file);
      e.target.value = ''; // Reset for re-upload
    });

    // The look and the settings kept on this device, back to their defaults.
    document.getElementById('btn-clear-cache')?.addEventListener('click', async () => {
      if (!await Confirm.ask({ title: 'Reset the look and settings?', message: 'The theme, font, notifications and high contrast on this device go back to their defaults. The themes you made, your chats and account stay.', confirm: 'Reset', danger: true })) return;
      [Utils.KEYS.settings, Utils.KEYS.theme, Utils.KEYS.themeAuto, Utils.KEYS.font, Utils.KEYS.guiSettings].forEach(k => localStorage.removeItem(k));
      contrastOff();
      // Apply the defaults now, as the next start would. With only the keys
      // removed the old theme and font stayed on screen until then, while
      // Themes already named the default as the one in use.
      if (typeof Theme !== 'undefined' && Theme.init) Theme.init();
      if (typeof Font !== 'undefined' && Font.init) Font.init();
      if (here.isConnected) _draw(el);
      document.getElementById('btn-clear-cache')?.focus();
    });

    // Every other sign-out ends only this device's session. This one ends them
    // all, for a lost device or a shared computer left signed in.
    document.getElementById('btn-signout-everywhere')?.addEventListener('click', async (e) => {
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

    // Delete account — irreversible. Gated by a type-to-confirm dialog; the
    // delete-account edge function re-verifies the caller's JWT and deletes
    // only their own uid (DB FKs cascade personal rows / anonymize community
    // content). On success we wipe local state, sign out, and leave the app.
    const delModal = document.getElementById('modal-delete-account');
    const delInput = document.getElementById('delete-account-confirm');
    const delBtn = document.getElementById('confirm-delete-account');
    const delError = document.getElementById('delete-account-error');
    const onShut = () => {
      if (delInput) delInput.value = '';
      if (delBtn) delBtn.disabled = true;
      if (delError) delError.textContent = '';
    };
    // From the press to the answer the window stays: shut, it looked called
    // off, and the account was gone all the same.
    let deleting = false;
    const setDeleting = (on) => {
      deleting = on;
      delModal.querySelectorAll('button, input').forEach(x => { x.disabled = on; });
      delBtn.textContent = on ? 'Deleting…' : 'Delete my account';
      if (!on) delBtn.focus();
    };

    document.getElementById('btn-delete-account')?.addEventListener('click', () => Utils.openWindow(delModal, { first: delInput, onShut, busy: () => deleting }));
    document.getElementById('cancel-delete-account')?.addEventListener('click', () => Utils.shutWindow(delModal));
    delInput?.addEventListener('input', () => { if (delBtn) delBtn.disabled = deleting || delInput.value.trim() !== 'DELETE'; });

    document.getElementById('delete-account-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (deleting || delInput?.value.trim() !== 'DELETE') return;
      setDeleting(true);
      if (delError) delError.textContent = '';
      try {
        if (typeof SB === 'undefined' || !SB.isReady()) throw new Error('Not connected. Try again.');
        if (navigator.onLine === false) throw new Error("You're offline. Try again when you're back online.");
        // The server gives up after 150 seconds: past that no answer is coming.
        const { data, error } = await Promise.race([
          SB.functions.invoke('delete-account', { body: { confirm: 'DELETE' } }),
          new Promise(r => setTimeout(r, 180000, { error: {} })),
        ]);
        // Only the server's own "ok" counts: a web filter on the line may
        // answer in its place, and this browser's copy would be wiped for it.
        if (error || !data || data.ok !== true) throw new Error(await _whyNotDeleted(error));
        // Out of the page first: the account is gone, so the sign-out below
        // is the page's own doing and "Sign in again to see your chats" is
        // not what to tell someone who just deleted it.
        State.set('user', null);
        try { await SB.auth.signOut({ scope: 'global' }); } catch { /* already gone */ }
        const storageCleared = _clearDeviceSettings();
        // The chats' files and pictures too, as the dialog says. A tab
        // holding the store open would keep it until it closes: the page
        // doesn't wait more than two seconds for that.
        let filesCleared = false;
        if (typeof FileStore !== 'undefined' && FileStore.clearAll) {
          try {
            filesCleared = await Promise.race([FileStore.clearAll(), new Promise(r => setTimeout(r, 2000, false))]);
          } catch { /* say so below */ }
        }
        // Said where it was asked for, and the page leaves once it is read.
        Utils.shutWindow(delModal);
        const here = Utils.here();
        const message = storageCleared && filesCleared === true
          ? `Chats, files, pictures and settings were cleared from this ${here}.`
          : 'Some data may still be on this device. ' + (here === 'browser'
            ? 'Close all LaForge tabs, then clear this site’s data in your browser settings.'
            : 'Quit LaForge and contact hello@laforgeos.com for help clearing local data.');
        await Confirm.ask({ title: 'Your account is deleted', message, confirm: 'Close', cancel: '' });
        _clearDeviceSettings();
        location.href = '/';
      } catch (err) {
        const why = err.message || 'Could not delete your account. Try again.';
        if (delError) delError.textContent = why;
        // Gone to another page meanwhile: said there.
        if (!delModal.isConnected && typeof Notify !== 'undefined') Notify.send({ title: 'Delete account', message: why, type: 'error' });
        setDeleting(false);
      }
    });
  }

  // Only after confirmed deletion. The dialog covers every account used
  // here. If bulk removal failed, one protected key mustn't stop the rest.
  function _clearDeviceSettings() {
    try { localStorage.clear(); } catch { /* check for remaining keys */ }
    try {
      const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
      for (const key of keys) {
        if (key !== null && !Utils.isGuestClaim(key)) try { localStorage.removeItem(key); } catch { /* keep going */ }
      }
      Utils.clearGuestClaims();
      return localStorage.length === 0;
    } catch { return false; }
  }

  // Why the account was not deleted: what the server said, when it said
  // something. With no answer from it the account may be gone already.
  async function _whyNotDeleted(error) {
    const res = (error && error.context) || {};
    if (res.status === 401) return 'Your sign-in has ended. Sign in again, then delete your account.';
    if (!res.status || res.status > 500) return 'LaForge did not answer. Reload the page to see if your account is still there.';
    let said = '';
    try { said = (await res.json()).error; } catch { /* not the server's own words */ }
    return Utils.plainError(said, 'Your account was not deleted. Try again.');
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

  const PUSH_SAYS = "Alerts when you're in another app, as long as LaForge is open.";
  // On only when it is on here and the browser lets them through. The phone
  // apps have none, so the row goes.
  function _paintPush() {
    const box = document.getElementById('set-notif');
    if (!box) return;
    const row = box.closest('.settings-row');
    if (typeof Notification === 'undefined') { row.remove(); return; }
    box.checked = _getSettings().notifications && Notification.permission === 'granted';
    row.querySelector('.settings-row-desc').textContent = Notification.permission === 'denied'
      ? 'Your browser blocks these. Allow them in its site settings.' : PUSH_SAYS;
  }

  // The credit left, in dollars (billing by real tokens), once it is known:
  // it is read after a page opened by its address is drawn.
  function _paintBalance() {
    const el = document.getElementById('set-plan-name');
    if (!el || typeof TokenConfig === 'undefined') return;
    const balance = State.get('token_balance');
    el.textContent = balance
      ? `${TokenConfig.formatDollars(TokenConfig.availableMicros(balance))} of credit left. The free models need none.`
      : 'The free models need no credit.';
  }

  async function _loadSubscriptionData() {
    const user = State.get('user');
    if (!user) return;

    // Credit history lives on the Credit page (token_transactions is the SSOT);
    // the old hardcoded "No billing history yet." lied to paying users.
    const historyEl = document.getElementById('set-billing-history');
    if (historyEl) {
      historyEl.innerHTML = '<a href="#/billing" class="link">See your history on the Credit page</a>';
    }

  }

  function destroy() {
    if (_onMemory && typeof MemoryStore !== 'undefined') document.removeEventListener(MemoryStore.EVENT, _onMemory);
    _onMemory = null;
    if (_onSynced && typeof ChatSync !== 'undefined') document.removeEventListener(ChatSync.EVENT, _onSynced);
    _onSynced = null;
  }

  return { title, render, destroy };
})();
