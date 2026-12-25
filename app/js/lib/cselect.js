/* ═══════════════════════════════════════════════════════════════════
   NICE — CSelect (custom dropdown component)

   Replacement for native <select> that we can actually style. Native
   <select> popups on macOS/iOS draw at the OS font size and ignore CSS
   — the reason the recurring "dropdown got huge again" reports kept
   landing. See feedback_native_select_macos.md.

   API:
     CSelect.html(id, ariaLabel, options, value, extra) — emit the markup
     CSelect.mount(id, onChange, { onHead })      — bind events
     CSelect.set(id, value)                        — programmatic update
     CSelect.setOptions(id, options, value)        — swap the options, open or not
     CSelect.setHead(id, value)                    — press one of the head buttons

   An option is { value, label } plus, optionally, `tag` (a small label
   after the name), `note` (a line under it) and `disabled` (shown, not
   pickable); { info } is a line of text shown above them. `extra.head` = { label, value, items: [{ value, label }] }
   puts a row of buttons above the options (a filter); pressing one calls
   onHead(value) and leaves the menu open.

   Originally lived as private helpers inside BlueprintsView; extracted
   2026-05-23 so Operations / Outbox / Missions / etc. can use it too.
═══════════════════════════════════════════════════════════════════ */

const CSelect = (() => {
  const _esc = (s) => (typeof Utils !== 'undefined' && Utils.esc) ? Utils.esc(s) : String(s == null ? '' : s);
  const _attr = (s) => (typeof Utils !== 'undefined' && Utils.escAttr) ? Utils.escAttr(s) : String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function _optionsHTML(options, value) {
    return options.filter(o => !o.info).map(o => {
      const extra = o.tag || o.note;
      const body = extra
        ? `<span class="bp-cselect-opt-label">${_esc(o.label)}</span>${o.tag ? `<span class="bp-cselect-tag">${_esc(o.tag)}</span>` : ''}${o.note ? `<span class="bp-cselect-note">${_esc(o.note)}</span>` : ''}`
        : _esc(o.label);
      return `<button type="button" class="bp-cselect-option${extra ? ' has-extra' : ''}" role="option" data-value="${_attr(o.value)}" aria-selected="${o.value === value}"${o.disabled ? ' aria-disabled="true"' : ''}>${body}</button>`;
    }).join('');
  }

  function _headHTML(head) {
    return `<div class="bp-cselect-head" role="group" aria-label="${_attr(head.label)}">${head.items.map(i =>
      `<button type="button" data-head="${_attr(i.value)}" aria-pressed="${i.value === head.value}">${_esc(i.label)}</button>`).join('')}</div>`;
  }

  // An { info } entry is a line of text, not an option: it sits between the
  // head row and the listbox, where screen readers read it.
  const _infoHTML = (options) => options.filter(o => o.info).map(o => `<p class="bp-cselect-info">${_esc(o.info)}</p>`).join('');

  const _optLabel = (opt) => (opt.querySelector('.bp-cselect-opt-label') || opt).textContent;

  function html(id, ariaLabel, options, value, extra = {}) {
    const current = options.find(o => !o.info && o.value === value) || options.find(o => !o.info) || { label: '' };
    const opts = _optionsHTML(options, value);
    // With a head row the menu holds two parts, and only the options are the listbox.
    // A line of text above the options without a head row (`info` entries)
    // takes the same two parts, so the line stays out of the listbox.
    const menu = extra.head
      ? `<div class="bp-cselect-menu has-head" hidden>${_headHTML(extra.head)}<div class="bp-cselect-infos">${_infoHTML(options)}</div><div class="bp-cselect-list" role="listbox" aria-label="${_attr(ariaLabel)}">${opts}</div></div>`
      : options.some(o => o.info)
        ? `<div class="bp-cselect-menu has-info" hidden><div class="bp-cselect-infos">${_infoHTML(options)}</div><div class="bp-cselect-list" role="listbox" aria-label="${_attr(ariaLabel)}">${opts}</div></div>`
        : `<div class="bp-cselect-menu" role="listbox" aria-label="${_attr(ariaLabel)}" hidden>${opts}</div>`;
    return `<div id="${id}" class="bp-cselect" data-value="${_attr(value)}">
      <button type="button" class="bp-cselect-trigger" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="${id}-name ${id}-label">
        <span id="${id}-name" class="sr-only">${_esc(ariaLabel)}</span>
        <span id="${id}-label" class="bp-cselect-label">${_esc(current.label)}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4.5l3 3 3-3"/></svg>
      </button>
      ${menu}
    </div>`;
  }

  function setOptions(id, options, value) {
    const root = document.getElementById(id);
    if (!root) return;
    const list = root.querySelector('.bp-cselect-list') || root.querySelector('.bp-cselect-menu');
    if (!list) return;
    const wasIn = list.contains(document.activeElement);
    list.innerHTML = _optionsHTML(options, value);
    const infos = root.querySelector('.bp-cselect-infos');
    if (infos) infos.innerHTML = _infoHTML(options);
    root.dataset.value = value;
    const opt = [...list.querySelectorAll('.bp-cselect-option')].find(o => o.dataset.value === value);
    const label = root.querySelector('.bp-cselect-label');
    if (label && opt) label.textContent = _optLabel(opt);
    if (typeof root._cselectReflow === 'function') root._cselectReflow();
    if (wasIn) (opt || list.querySelector('.bp-cselect-option'))?.focus();
  }

  function setHead(id, value) {
    const root = document.getElementById(id);
    if (!root) return;
    root.querySelectorAll('.bp-cselect-head [data-head]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.head === value)));
  }

  function set(id, value) {
    const root = document.getElementById(id);
    if (!root) return;
    root.dataset.value = value;
    const opt = root.querySelector(`.bp-cselect-option[data-value="${CSS.escape(value)}"]`);
    root.querySelectorAll('.bp-cselect-option').forEach(o => o.setAttribute('aria-selected', String(o === opt)));
    const label = root.querySelector('.bp-cselect-label');
    if (label && opt) label.textContent = _optLabel(opt);
  }

  function mount(id, onChange, { onHead } = {}) {
    const root = document.getElementById(id);
    if (!root || root._cselectBound) return;
    root._cselectBound = true;
    const trigger = root.querySelector('.bp-cselect-trigger');
    const menu = root.querySelector('.bp-cselect-menu');
    const labelEl = root.querySelector('.bp-cselect-label');
    const opts = () => [...menu.querySelectorAll('.bp-cselect-option')];

    // Inside the mobile filter bottom-sheet the menu renders inline via CSS
    // (position:static). The sheet animates with a transform, which becomes the
    // containing block for the menu's position:fixed and breaks the viewport
    // math below — leaving it mispositioned and twitching on the focus-scroll.
    const _sheetMQ = window.matchMedia('(max-width:640px)');
    const _inSheet = !!trigger.closest('.bp-filter-controls');

    const reposition = () => {
      if (menu.hidden) return;
      if (_inSheet && _sheetMQ.matches) {
        // Let CSS place it; drop any inline coords a prior desktop layout set,
        // since the stale min-width forced the sheet body to overflow.
        menu.style.top = menu.style.left = menu.style.right = menu.style.minWidth = menu.style.maxHeight = '';
        return;
      }
      const r = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      menu.style.minWidth = r.width + 'px';
      const list = menu.querySelector('.bp-cselect-list') || menu;
      const at = list.scrollTop;
      menu.style.maxHeight = '';
      const menuW = Math.max(r.width, menu.offsetWidth || r.width);
      // Below the trigger, unless it would run off the bottom and fits above
      // (a prompt bar at the foot of the screen). On a screen too short for
      // it either way (a phone on its side) it takes the side with more
      // room and scrolls there: off the screen no option could be reached.
      const h = menu.offsetHeight || 0;
      const below = window.innerHeight - 8 - (r.bottom + 4);
      const above = Utils.roomAbove(r.top - 4) - 8;
      const up = h > below && (h <= above || above > below);
      const tall = Math.min(h, Math.max(96, Math.floor(up ? above : below)));
      if (tall < h) menu.style.maxHeight = tall + 'px';
      if (list.scrollTop !== at) list.scrollTop = at;
      menu.style.top = (up ? r.top - 4 - tall : r.bottom + 4) + 'px';
      // Lined up with the trigger's left edge, or its right edge when that
      // runs off the screen, and always kept on screen: a menu wider than
      // the room beside its trigger (a phone) slides in rather than off.
      let left = r.left + menuW > vw - 8 ? r.right - menuW : r.left;
      left = Math.max(8, Math.min(left, vw - menuW - 8));
      menu.style.right = 'auto';
      menu.style.left = Math.round(left) + 'px';
    };
    const hide = () => { menu.hidden = true; trigger.setAttribute('aria-expanded', 'false'); };
    const show = () => {
      // Shown first, so its height is known when it is placed.
      menu.hidden = false;
      reposition();
      trigger.setAttribute('aria-expanded', 'true');
      const pickable = opts().filter(o => o.getAttribute('aria-disabled') !== 'true');
      (pickable.find(o => o.getAttribute('aria-selected') === 'true') || pickable[0] || opts()[0])?.focus();
    };

    trigger.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden ? show() : hide(); });
    trigger.addEventListener('keydown', (e) => { if (['ArrowDown', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); } });

    // Document/window listeners self-remove once the root leaves the DOM
    // (the view re-renders via innerHTML), so re-renders never stack leaks.
    // A press anywhere else shuts it: on a touch screen a tap on blank page
    // sends no click to the document (iOS), so the press is what counts.
    const onDocClick = (e) => {
      if (!root.isConnected) { document.removeEventListener('click', onDocClick); document.removeEventListener('pointerdown', onDocClick, true); return; }
      if (!menu.hidden && !root.contains(e.target)) hide();
    };
    const onKey = (e) => {
      if (!root.isConnected) return document.removeEventListener('keydown', onKey);
      if (menu.hidden) return;
      if (e.key === 'Escape') { e.preventDefault(); hide(); trigger.focus(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        // Greyed options aren't pickable, so the arrows pass over them.
        const list = opts().filter(o => o.getAttribute('aria-disabled') !== 'true' || o === document.activeElement);
        const i = list.indexOf(document.activeElement);
        list[e.key === 'ArrowDown' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1)]?.focus();
      }
      else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        opts().filter(o => o.getAttribute('aria-disabled') !== 'true').at(e.key === 'Home' ? 0 : -1)?.focus();
      }
      // Tab goes on from its button, as from a native list. The buttons
      // above the options are a stop of their own on the way back.
      else if (e.key === 'Tab') {
        const heads = [...menu.querySelectorAll('[data-head]')], i = heads.indexOf(document.activeElement);
        if (e.shiftKey && i < 0 && heads.length) { e.preventDefault(); heads.at(-1).focus(); }
        else if (i < 0 || (e.shiftKey && !i)) { hide(); trigger.focus(); }
      }
    };
    const onReflow = (e) => {
      if (!root.isConnected) { window.removeEventListener('scroll', onReflow, true); window.removeEventListener('resize', onReflow); return; }
      // Its own options scrolling move nothing.
      if (!menu.hidden && !(e && e.target instanceof Node && menu.contains(e.target))) reposition();
    };
    root._cselectReflow = reposition;
    document.addEventListener('click', onDocClick);
    document.addEventListener('pointerdown', onDocClick, true);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onReflow, true);
    window.addEventListener('resize', onReflow);

    // One listener for the whole menu, so options swapped in by setOptions work.
    menu.addEventListener('click', (e) => {
      const head = e.target.closest('[data-head]');
      if (head && menu.contains(head)) {
        if (onHead) onHead(head.dataset.head);
        return;
      }
      const opt = e.target.closest('.bp-cselect-option');
      if (!opt || !menu.contains(opt) || opt.getAttribute('aria-disabled') === 'true') return;
      const v = opt.dataset.value;
      if (root.dataset.value !== v) {
        root.dataset.value = v;
        labelEl.textContent = _optLabel(opt);
        opts().forEach(o => o.setAttribute('aria-selected', String(o === opt)));
        onChange(v);
      }
      hide();
      trigger.focus();
    });
  }

  return { html, mount, set, setOptions, setHead };
})();
