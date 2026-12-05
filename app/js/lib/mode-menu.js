/* ═══════════════════════════════════════════════════════════════════
   NICE — ModeMenu (a prompt bar's mode menu)

   A button that names the current mode and opens a small menu of them:
   a heading, then one row per mode with its name, a line saying what it
   does and a check mark on the current one. Number keys pick a mode
   while the menu is open. Code's permission mode uses it; the NICE chat
   can use the same one.

   API:
     ModeMenu.html(id, { label, heading, modes, value })  — the markup
     ModeMenu.mount(id, onChange)                         — bind events
     ModeMenu.set(id, value)                              — set it from code
     ModeMenu.value(id)                                   — the current mode

   A mode is { id, label, note } plus, optionally, `risk`: a red dot
   after its name, in the menu and on the button, for a mode that lets
   the agent act without asking. The note is also the button's tooltip,
   so what the current mode does is there without opening the menu.
═══════════════════════════════════════════════════════════════════ */

const ModeMenu = (() => {
  const _esc = Utils.esc;
  const _attr = Utils.escAttr;
  const CHEVRON = '<svg class="mode-menu-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';
  const CHECK = '<svg class="icon mode-menu-tick" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><use href="#icon-check"/></svg>';
  const RISK = '<span class="status-dot dot-r mode-menu-risk" aria-hidden="true"></span>';

  const _pick = (modes, value) => modes.find(m => m.id === value) || modes[0];

  function _itemHTML(m, i, on) {
    return `<button type="button" class="mode-menu-item" role="menuitemradio" data-value="${_attr(m.id)}" data-risk="${m.risk ? '1' : ''}" aria-checked="${on}" aria-keyshortcuts="${i + 1}">
        <span class="mode-menu-check">${CHECK}</span>
        <span class="mode-menu-text">
          <span class="mode-menu-name"><span class="mode-menu-name-text">${_esc(m.label)}</span>${m.risk ? RISK : ''}</span>
          <span class="mode-menu-note">${_esc(m.note || '')}</span>
        </span>
        <kbd class="mode-menu-key" aria-hidden="true">${i + 1}</kbd>
      </button>`;
  }

  function html(id, { label, heading = 'Mode', modes, value }) {
    const cur = _pick(modes, value);
    return `<div id="${_attr(id)}" class="mode-menu" data-value="${_attr(cur.id)}" data-label="${_attr(label)}">
      <button type="button" class="mode-menu-trigger" aria-haspopup="menu" aria-expanded="false" aria-label="${_attr(label + ': ' + cur.label)}" title="${_attr(cur.note || '')}">
        <span class="mode-menu-label">${_esc(cur.label)}</span>
        <span class="mode-menu-trigger-risk"${cur.risk ? '' : ' hidden'}>${RISK}</span>
        ${CHEVRON}
      </button>
      <div class="mode-menu-pop" role="menu" aria-label="${_attr(heading)}" hidden>
        <div class="mode-menu-heading" aria-hidden="true">${_esc(heading)}</div>
        ${modes.map((m, i) => _itemHTML(m, i, m.id === cur.id)).join('')}
      </div>
    </div>`;
  }

  const _root = (id) => document.getElementById(id);
  const _items = (root) => [...root.querySelectorAll('.mode-menu-item')];

  function value(id) {
    const root = _root(id);
    return root ? root.dataset.value : null;
  }

  // Paints a mode as the current one. False when the menu has no such mode.
  function set(id, v) {
    const root = _root(id);
    if (!root) return false;
    const item = _items(root).find(o => o.dataset.value === v);
    if (!item) return false;
    root.dataset.value = v;
    _items(root).forEach(o => o.setAttribute('aria-checked', String(o === item)));
    const name = item.querySelector('.mode-menu-name-text').textContent;
    root.querySelector('.mode-menu-label').textContent = name;
    root.querySelector('.mode-menu-trigger-risk').hidden = !item.dataset.risk;
    const trigger = root.querySelector('.mode-menu-trigger');
    trigger.setAttribute('aria-label', root.dataset.label + ': ' + name);
    // What the mode does, as the button's tooltip and description.
    trigger.title = item.querySelector('.mode-menu-note').textContent;
    return true;
  }

  function mount(id, onChange) {
    const root = _root(id);
    if (!root || root._modeMenuBound) return;
    root._modeMenuBound = true;
    const trigger = root.querySelector('.mode-menu-trigger');
    const pop = root.querySelector('.mode-menu-pop');

    // Above the button when there is no room under it (a prompt bar at the
    // foot of the window), and always kept on screen.
    const place = () => {
      if (pop.hidden) return;
      const r = trigger.getBoundingClientRect();
      const w = pop.offsetWidth, h = pop.offsetHeight;
      const up = r.bottom + 4 + h > window.innerHeight - 8 && r.top - 4 - h >= 8;
      const top = up ? r.top - 4 - h : r.bottom + 4;
      pop.style.top = Math.round(Math.max(8, Math.min(top, window.innerHeight - h - 8))) + 'px';
      pop.style.left = Math.round(Math.max(8, Math.min(r.left, window.innerWidth - w - 8))) + 'px';
    };
    const close = (refocus) => {
      if (pop.hidden) return;
      pop.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (refocus) trigger.focus();
    };
    const open = () => {
      pop.hidden = false;
      place();
      trigger.setAttribute('aria-expanded', 'true');
      const items = _items(root);
      (items.find(o => o.getAttribute('aria-checked') === 'true') || items[0]).focus();
    };
    const choose = (item) => {
      const v = item.dataset.value;
      const changed = root.dataset.value !== v;
      set(id, v);
      close(true);
      if (changed) onChange(v);
    };

    trigger.addEventListener('click', () => { pop.hidden ? open() : close(); });
    trigger.addEventListener('keydown', (e) => {
      if (pop.hidden && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); open(); }
    });
    pop.addEventListener('click', (e) => {
      const item = e.target.closest('.mode-menu-item');
      if (item && pop.contains(item)) choose(item);
    });
    pop.addEventListener('keydown', (e) => {
      const items = _items(root);
      const at = items.indexOf(document.activeElement);
      const to = { ArrowDown: Math.min(items.length - 1, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: items.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); items[to].focus(); return; }
      if (e.key === 'Tab') { close(); return; }
      // Kept here, not on the document: the page's own Escape handlers
      // (a panel, a dialog) must not also act on it.
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const n = /^[1-9]$/.test(e.key) ? Number(e.key) : 0;
      if (n && items[n - 1]) { e.preventDefault(); choose(items[n - 1]); }
    });

    // The document and window listeners remove themselves once the menu has
    // left the page (views repaint with innerHTML), so repaints never stack them.
    const gone = () => {
      if (root.isConnected) return false;
      document.removeEventListener('click', onDocClick);
      window.removeEventListener('resize', onReflow);
      window.removeEventListener('scroll', onReflow, true);
      return true;
    };
    const onDocClick = (e) => { if (!gone() && !root.contains(e.target)) close(); };
    const onReflow = () => { if (!gone()) place(); };
    document.addEventListener('click', onDocClick);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
  }

  return { html, mount, set, value };
})();
