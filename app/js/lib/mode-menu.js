/* ═══════════════════════════════════════════════════════════════════
   NICE — ModeMenu (a prompt bar's mode menu)

   A button that names the current mode and opens a small menu of them:
   a heading, then one row per mode with its name, a line saying what it
   does and a check mark on the current one. Number keys pick a mode
   while the menu is open. Code's permission mode uses it; the NICE chat
   can use the same one.

   API:
     ModeMenu.html(id, { label, heading, modes, value, keys, compact })  — the markup
     ModeMenu.mount(id, onChange, onAction)                     — bind events
     ModeMenu.set(id, value)                                    — set it from code
     ModeMenu.update(id, { modes, value })                      — new rows, same menu
     ModeMenu.value(id)                                         — the current mode

   A mode is { id, label, note } plus, optionally, `risk`: a red dot
   after its name, in the menu and on the button, for a mode that lets
   the agent act without asking. The note is also the button's tooltip,
   so what the current mode does is there without opening the menu.

   A longer list (Code's models) can also hold, among its modes:
     { group: 'Name', about }   a heading; the modes after it are its group,
                                and `about` a line said of them all
     { info: 'A line of text' } a line that only says something
     { id, label, action: true } a row that does something (onAction(id))
                                 and is never the current mode
   and passes `keys: false`, since number keys suit a short fixed list,
   and `compact: true` for one line a row: the name, with its note beside it.
═══════════════════════════════════════════════════════════════════ */

const ModeMenu = (() => {
  const _esc = Utils.esc;
  const _attr = Utils.escAttr;
  const CHEVRON = '<svg class="mode-menu-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>';
  const CHECK = '<svg class="icon mode-menu-tick" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><use href="#icon-check"/></svg>';
  const TYPE_MS = 700;   // how long letters typed in the menu count as one word
  const GAP = 4;         // between the button and its menu
  const EDGE = 8;        // between the menu and the window's edge
  const LEAST = 120;     // the least height worth scrolling a menu in
  const RISK = '<span class="status-dot dot-r mode-menu-risk" aria-hidden="true"></span>';

  // The modes that can be the current one: not a heading, a line of text or an action.
  const _real = (modes) => modes.filter(m => m && m.id != null && !m.action);
  const _pick = (modes, value) => { const real = _real(modes); return real.find(m => m.id === value) || real[0] || { id: '', label: '', note: '' }; };

  function _itemHTML(m, i, on, keys) {
    return `<button type="button" class="mode-menu-item" role="menuitemradio" data-value="${_attr(m.id)}" data-risk="${m.risk ? '1' : ''}" aria-checked="${on}"${keys ? ` aria-keyshortcuts="${i + 1}"` : ''}>
        <span class="mode-menu-check">${CHECK}</span>
        <span class="mode-menu-text">
          <span class="mode-menu-name"><span class="mode-menu-name-text">${_esc(m.label)}</span>${m.risk ? RISK : ''}</span>
          <span class="mode-menu-note">${_esc(m.note || '')}</span>
        </span>
        ${keys ? `<kbd class="mode-menu-key" aria-hidden="true">${i + 1}</kbd>` : ''}
      </button>`;
  }

  // The rows under the heading. A group's modes sit in an element that
  // names the group to a screen reader.
  function _rowsHTML(id, modes, cur, keys) {
    let n = 0, g = 0, open = false, out = '';
    const close = () => { if (open) { out += '</div>'; open = false; } };
    for (const m of modes) {
      if (!m) continue;
      if (m.group != null) {
        close();
        // What is said of the whole group describes it, for a screen reader too.
        const about = m.about ? `${id}-about-${g++}` : '';
        out += `<div class="mode-menu-group" role="group" aria-label="${_attr(m.group)}"${about ? ` aria-describedby="${_attr(about)}"` : ''}><div class="mode-menu-group-name" aria-hidden="true">${_esc(m.group)}</div>${about ? `<div class="mode-menu-info" id="${_attr(about)}">${_esc(m.about)}</div>` : ''}`;
        open = true;
      }
      else if (m.info != null) { close(); out += `<div class="mode-menu-info">${_esc(m.info)}</div>`; }
      else if (m.action) { close(); out += `<button type="button" class="mode-menu-item mode-menu-action" role="menuitem" data-action="${_attr(m.id)}"><span class="mode-menu-check"></span><span class="mode-menu-text"><span class="mode-menu-name"><span class="mode-menu-name-text">${_esc(m.label)}</span></span></span></button>`; }
      else out += _itemHTML(m, n++, m.id === cur.id, keys);
    }
    close();
    return out;
  }

  function html(id, { label, heading = 'Mode', modes, value, keys = true, compact = false }) {
    const cur = _pick(modes, value);
    return `<div id="${_attr(id)}" class="mode-menu${compact ? ' mode-menu-compact' : ''}" data-value="${_attr(cur.id)}" data-label="${_attr(label)}" data-keys="${keys ? '1' : ''}">
      <button type="button" class="mode-menu-trigger" aria-haspopup="menu" aria-expanded="false" aria-label="${_attr(label + ': ' + cur.label)}" title="${_attr(cur.note || '')}">
        <span class="mode-menu-label">${_esc(cur.label)}</span>
        <span class="mode-menu-trigger-risk"${cur.risk ? '' : ' hidden'}>${RISK}</span>
        ${CHEVRON}
      </button>
      <div class="mode-menu-pop" role="menu" aria-label="${_attr(heading)}" hidden>
        <div class="mode-menu-heading" aria-hidden="true">${_esc(heading)}</div>
        <div class="mode-menu-rows">${_rowsHTML(id, modes, cur, keys)}</div>
      </div>
    </div>`;
  }

  const _root = (id) => document.getElementById(id);
  // Every row the keyboard reaches, and the ones that can be the current mode.
  const _items = (root) => [...root.querySelectorAll('.mode-menu-item')];
  const _modes = (root) => _items(root).filter(o => o.dataset.value !== undefined);

  function value(id) {
    const root = _root(id);
    return root ? root.dataset.value : null;
  }

  // Paints a mode as the current one. False when the menu has no such mode.
  function set(id, v) {
    const root = _root(id);
    if (!root) return false;
    const item = _modes(root).find(o => o.dataset.value === v);
    if (!item) return false;
    root.dataset.value = v;
    _modes(root).forEach(o => o.setAttribute('aria-checked', String(o === item)));
    const name = item.querySelector('.mode-menu-name-text').textContent;
    root.querySelector('.mode-menu-label').textContent = name;
    root.querySelector('.mode-menu-trigger-risk').hidden = !item.dataset.risk;
    const trigger = root.querySelector('.mode-menu-trigger');
    trigger.setAttribute('aria-label', root.dataset.label + ': ' + name);
    // What the mode does, as the button's tooltip and description.
    trigger.title = item.querySelector('.mode-menu-note').textContent;
    return true;
  }

  /* New rows for a menu that is on the page (a list that changes, like
     the models). The menu stays open or closed as it was; open, the
     keyboard stays in it, on the current mode. False when there is no
     such menu. */
  function update(id, { modes, value }) {
    const root = _root(id);
    if (!root) return false;
    const cur = _pick(modes, value);
    const pop = root.querySelector('.mode-menu-pop');
    // The row the keyboard is on, to find it again among the new ones.
    const on = pop.contains(document.activeElement) ? document.activeElement : null;
    const same = (o) => on.dataset.action !== undefined ? o.dataset.action === on.dataset.action : o.dataset.value !== undefined && o.dataset.value === on.dataset.value;
    root.querySelector('.mode-menu-rows').innerHTML = _rowsHTML(id, modes, cur, !!root.dataset.keys);
    set(id, cur.id);
    // More rows or fewer: an open menu is placed again for its new height.
    if (root._modeMenuPlace) root._modeMenuPlace();
    if (on) (_items(root).find(same) || _modes(root).find(o => o.getAttribute('aria-checked') === 'true') || _items(root)[0] || root.querySelector('.mode-menu-trigger')).focus();
    return true;
  }

  function mount(id, onChange, onAction) {
    const root = _root(id);
    if (!root || root._modeMenuBound) return;
    root._modeMenuBound = true;
    const trigger = root.querySelector('.mode-menu-trigger');
    const pop = root.querySelector('.mode-menu-pop');
    let typed = '', typedAt = 0, spaceTyped = false;

    // Above the button when there is no room under it (a prompt bar at the
    // foot of the window), and always kept on screen.
    const place = () => {
      if (pop.hidden) return;
      const r = trigger.getBoundingClientRect();
      // Its own height again, not what a smaller room last left it.
      const at = pop.scrollTop;
      pop.style.maxHeight = '';
      const w = pop.offsetWidth;
      let h = pop.offsetHeight;
      // Under the banners above the app (signed out, offline), not behind them.
      const head = (parseFloat(document.documentElement.style.getPropertyValue('--app-banner-height')) || 0) + EDGE;
      const below = window.innerHeight - EDGE - (r.bottom + GAP), above = r.top - GAP - head;
      let up = h > below && h <= above;
      // Room for it whole on neither side (a long list, a button mid-window):
      // the roomier side, scrolled, so it does not lie over its own button.
      if (h > below && h > above && Math.max(below, above) >= LEAST) {
        up = above > below;
        h = Math.max(below, above);
        pop.style.maxHeight = h + 'px';
      }
      const top = up ? r.top - GAP - h : r.bottom + GAP;
      pop.style.top = Math.round(Math.max(head, Math.min(top, window.innerHeight - h - EDGE))) + 'px';
      pop.style.left = Math.round(Math.max(EDGE, Math.min(r.left, window.innerWidth - w - EDGE))) + 'px';
      if (at) pop.scrollTop = at;
    };
    root._modeMenuPlace = place;
    const close = (refocus) => {
      if (pop.hidden) return;
      // What was being typed ends with the menu: a Space held as it closes
      // must not be owed to the next one pressed in it.
      typed = '';
      spaceTyped = false;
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
      // A row that does something leaves the mode as it is.
      if (item.dataset.action !== undefined) { close(true); if (onAction) onAction(item.dataset.action); return; }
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
      const n = root.dataset.keys && /^[1-9]$/.test(e.key) ? Number(e.key) : 0;
      const modes = _modes(root);
      if (e.key.length !== 1) return;
      // A character typed in the menu is the menu's: the page's own keys
      // (its "g then p" chords, "?") must not act on it as well.
      e.stopPropagation();
      if (n && modes[n - 1]) { e.preventDefault(); choose(modes[n - 1]); return; }
      // A letter goes to the next row whose name starts with what is being
      // typed, as a list does. The same letter again goes on to the next.
      const now = Date.now();
      const typing = !!typed && now - typedAt <= TYPE_MS;
      // Space is part of a name while one is being typed ("claude s");
      // otherwise it presses the row, as it does any button.
      if (e.key === ' ') {
        if (!typing) return;
        e.preventDefault();
        spaceTyped = true;
      }
      typed = typing ? typed + e.key : e.key;
      typedAt = now;
      const want = typed.toLowerCase();
      const again = want !== ' ' && [...want].every(ch => ch === want[0]);
      const name = (o) => o.querySelector('.mode-menu-name-text').textContent.trim().toLowerCase();
      const from = again ? at + 1 : at;
      const hit = [...items.slice(from), ...items.slice(0, from)].find(o => name(o).startsWith(again ? want[0] : want));
      if (hit) { e.preventDefault(); hit.focus(); }
    });

    // A Space that was typed into a name does not press the row as it comes up.
    pop.addEventListener('keyup', (e) => {
      if (e.key !== ' ' || !spaceTyped) return;
      spaceTyped = false;
      e.preventDefault();
      e.stopPropagation();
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
    // Scrolling the menu's own rows moves nothing it is placed by.
    const onReflow = (e) => { if (!gone() && !(e && e.target && e.target.nodeType === 1 && pop.contains(e.target))) place(); };
    document.addEventListener('click', onDocClick);
    window.addEventListener('resize', onReflow);
    window.addEventListener('scroll', onReflow, true);
  }

  return { html, mount, set, update, value };
})();
