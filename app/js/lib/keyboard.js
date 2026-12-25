/* ═══════════════════════════════════════════════════════════════════
   NICE — Keyboard Shortcuts
   Chord-style keyboard shortcuts for power users.
═══════════════════════════════════════════════════════════════════ */

const Keyboard = (() => {
  let _firstKey = null;
  let _timer = null;
  const CHORD_TIMEOUT = 500;
  let _release = null; // lets go of the keyboard when the shortcut list closes

  // The chord opens Alerts; only the sci-fi themes call that Comms. A
  // label factory picks up the active theme each time the help opens.
  const _goAlerts = () => Terminology.pick('Go to alerts', 'Go to comms');
  const SHORTCUTS = [
    // Navigation chords: G + letter
    { chord: ['g', 'h'], label: 'Go home', action: () => Router.navigate('#/') },
    { chord: ['g', 'c'], label: _goAlerts,         action: () => Router.navigate('#/alerts') },
    { chord: ['g', 'v'], label: 'Go to models',    action: () => Router.navigate('#/models') },
    { chord: ['g', 'p'], label: 'Go to profile',   action: () => Router.navigate('#/profile') },
    { chord: ['g', 't'], label: 'Go to settings',  action: () => Router.navigate('#/settings') },
    // Single key
    { chord: ['?'],      label: 'Show shortcuts',   action: () => Keyboard.showHelp() },
    // Modifier shortcuts (handled separately in _handleKey, listed here for help overlay).
    // Written with the Mac's signs; _sectionsHTML names the keys of the keyboard in use.
    { chord: ['⌘','K'],     label: 'Search',          held: true, action: () => {} },
    { chord: ['⌘',','],     label: 'Settings',        held: true, action: () => {} },
    { chord: ['⌘','/'],     label: 'Show shortcuts',  held: true, action: () => {} },
    { chord: ['⌘','⇧','O'], label: 'New chat',        held: true, action: () => {} },
  ];

  function init() {
    document.addEventListener('keydown', _handleKey);
    _createHelpOverlay();
  }

  const _covered = (at) => !!at.closest?.('[role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], dialog')
    || [...document.querySelectorAll('[aria-modal="true"], dialog[open]')].some(n => n.getClientRects().length);

  /* Code or a table too big for its place is a stop for Tab, where the arrow
     keys slide it. Chrome sees to that by itself, Safari doesn't. Asked at
     each Tab: what fits needs no stop. */
  function _stopAtWide() {
    document.querySelectorAll('.monitor-code-block, .nc-step-out, .monitor-table-wrap, .docs-table').forEach((box) => {
      const slides = box.scrollWidth - box.clientWidth > 1 || box.scrollHeight - box.clientHeight > 1;
      if (slides === box.hasAttribute('tabindex')) return;
      const is = { tabindex: 0, role: 'group', 'aria-label': box.matches('pre') ? 'Code' : 'Table' };
      for (const k in is) slides ? box.setAttribute(k, is[k]) : box.removeAttribute(k);
    });
  }

  function _handleKey(e) {
    if (e.key === 'Tab') _stopAtWide();

    // Cmd/Ctrl+Shift+O → new chat (Claude/ChatGPT convention)
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      if (typeof NICE !== 'undefined' && NICE.newChat) NICE.newChat();
      return;
    }

    // Cmd/Ctrl+, → Settings; Cmd/Ctrl+/ → this shortcut list (the account menu shows both)
    // Matched on the character typed, so layouts where that physical key is
    // "-" keep their browser zoom shortcut.
    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      const comma = e.key === ',' && !e.shiftKey;
      const slash = e.key === '/';
      if (comma || slash) {
        e.preventDefault();
        if (comma) window.location.hash = '#/settings';
        else showHelp();
        return;
      }
    }

    // Ignore when typing in inputs
    const tag = e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable) return;
    // Ignore if modifier held
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // An open menu, list or window has the letters: typed in it, or with it
    // over the page, they do not change the page behind it.
    if (_covered(e.target)) return;

    const key = e.key.toLowerCase();

    if (_firstKey) {
      clearTimeout(_timer);
      const match = SHORTCUTS.find(s => s.chord.length === 2 && s.chord[0] === _firstKey && s.chord[1] === key);
      _firstKey = null;
      if (match) {
        e.preventDefault();
        match.action();
        return;
      }
    }

    // Check single-key shortcuts
    const single = SHORTCUTS.find(s => s.chord.length === 1 && s.chord[0] === key);
    if (single) {
      e.preventDefault();
      single.action();
      return;
    }

    // Start chord
    const isChordStarter = SHORTCUTS.some(s => s.chord.length === 2 && s.chord[0] === key);
    if (isChordStarter) {
      _firstKey = key;
      _timer = setTimeout(() => { _firstKey = null; }, CHORD_TIMEOUT);
    }
  }

  // The overlay's sections, each with its rows. One with no rows is left
  // out. Code's keys come from Code, which knows the platform's own and
  // which of them this app has (none outside the desktop app).
  function _sectionsHTML() {
    const rows = (pick) => SHORTCUTS.filter(pick).map(_shortcutRow).join('');
    const code = typeof CodeView !== 'undefined' && typeof CodeView.shortcuts === 'function' ? CodeView.shortcuts() : [];
    // The handlers take ⌘ or Ctrl alike; the list names the one this keyboard
    // has. A Windows keyboard has no ⌘ or ⇧ on it, and Code's rows already
    // say Ctrl and Shift there. Read each time the list opens.
    const mac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || '');
    const names = { '⌘': 'Ctrl', '⇧': 'Shift' };
    const held = SHORTCUTS.filter(s => s.held)
      .map(s => mac ? s : Object.assign({}, s, { chord: s.chord.map(k => names[k] || k) }));
    return [
      ['Navigation', rows(s => s.chord[0] === 'g')],
      ['Actions', rows(s => s.chord[0] === 'n')],
      ['Code', code.map(_shortcutRow).join('')],
      ['Global', held.map(_shortcutRow).join('') + rows(s => s.chord[0] === '?')],
    ].filter(([, html]) => html).map(([title, html]) => '<div class="kb-section-title">' + title + '</div>' + html).join('');
  }

  function _createHelpOverlay() {
    const el = document.createElement('div');
    el.id = 'shortcut-help';
    el.className = 'modal-overlay';

    el.innerHTML = `
      <div class="modal-box" style="max-width:520px" role="dialog" aria-modal="true" aria-labelledby="shortcut-help-title">
        <div class="modal-hdr">
          <h3 class="modal-title" id="shortcut-help-title">Keyboard shortcuts</h3>
          <button class="modal-close kb-close" aria-label="Close">
            <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-x"/></svg>
          </button>
        </div>
        <div class="modal-body">
          <div class="kb-shortcut-grid">${_sectionsHTML()}</div>
        </div>
      </div>
    `;
    document.body.appendChild(el);
    el.querySelector('.kb-close').addEventListener('click', hideHelp);
    el.addEventListener('click', (e) => { if (e.target === el) hideHelp(); });
  }

  const _esc = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  function _shortcutRow(s) {
    // Modifier shortcuts (⌘/⇧/⌥/⌃, or Ctrl and Shift by name) are held together — join
    // with '+'. Sequential chords (g then h) keep the ' then ' separator.
    const isModifier = s.chord.some(k => ['⌘', '⇧', '⌥', '⌃', 'Ctrl', 'Shift'].includes(k));
    // A letter is shown as its key cap; a key's name (Esc, Ctrl) as it is written.
    const keys = s.chord.map(k => '<kbd>' + _esc(k.length === 1 ? k.toUpperCase() : k) + '</kbd>').join(isModifier ? '+' : ' then ');
    const label = typeof s.label === 'function' ? s.label() : s.label;
    return '<div class="kb-row">' + keys + '<span>' + _esc(label) + '</span></div>';
  }

  function showHelp() {
    const el = document.getElementById('shortcut-help');
    if (!el) return;
    // Repopulate the body so any theme-aware labels (e.g. Missions →
    // Assignments under Office) pick up the current theme's vocabulary.
    const grid = el.querySelector('.kb-shortcut-grid');
    if (grid) grid.innerHTML = _sectionsHTML();
    if (el.classList.contains('open')) return;
    el.classList.add('open');
    // The list has the keyboard while it is up: Tab stays in it, Escape
    // closes it, and focus goes back to where it was (Utils.holdFocus).
    _release = Utils.holdFocus(el.querySelector('.modal-box'), { onEscape: hideHelp, leaves: true });
  }

  function hideHelp() {
    const el = document.getElementById('shortcut-help');
    if (el) el.classList.remove('open');
    if (_release) { _release(); _release = null; }
  }

  return { init, showHelp, hideHelp, SHORTCUTS };
})();
