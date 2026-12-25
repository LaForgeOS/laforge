/* ═══════════════════════════════════════════════════════════════════
   NICE — Command Palette (Cmd+K)
   Global fuzzy-search overlay for quick navigation and actions.
═══════════════════════════════════════════════════════════════════ */

const CommandPalette = (() => {
  let _isOpen = false;
  let _results = [];
  let _selectedIdx = 0;
  let _el = null;
  let _release = null; // lets go of the keyboard when the palette closes

  // Static commands (nav + UI actions) are defined once on the command bus
  // via NavCommands (command bus Phase 2); the palette projects them and
  // dispatches by id through ToolRegistry.execute() in _execute(). Theme-aware
  // labels re-resolve on every open because NavCommands.list() re-resolves
  // Terminology + Skin per call.
  function _staticCommands() {
    return (typeof NavCommands !== 'undefined') ? NavCommands.list() : [];
  }

  const _esc = Utils.esc;

  function init() {
    if (_el) return; // Prevent duplicate initialization
    _el = document.createElement('div');
    _el.id = 'cmd-palette';
    _el.className = 'cmd-palette';
    _el.innerHTML = `
      <div class="cmd-palette-backdrop"></div>
      <div class="cmd-palette-box" role="dialog" aria-modal="true" aria-label="Search and commands">
        <div class="cmd-palette-input-wrap">
          <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="#icon-search"/></svg>
          <input type="text" class="cmd-palette-input" id="cmd-input" placeholder="Search chats, projects and actions…" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="cmd-results" />
          <button type="button" class="cmd-palette-kbd" aria-label="Close search (Esc)"><span>ESC</span>${Utils.icon('x', 'icon-sm')}</button>
        </div>
        <div class="cmd-palette-results" id="cmd-results" role="listbox" aria-label="Results"></div>
        <div class="cmd-no-results" role="status"></div>
      </div>
    `;
    document.body.appendChild(_el);

    // Keyboard shortcut: Cmd+K / Ctrl+K
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        _isOpen ? close() : open();
      }
      if (e.key === 'Escape' && _isOpen) close();
    });

    // A press beside it, or on its Close: on a phone it covers the screen,
    // and there is no Esc key.
    _el.querySelector('.cmd-palette-backdrop')?.addEventListener('click', close);
    _el.querySelector('.cmd-palette-kbd')?.addEventListener('click', close);

    // Input
    const input = document.getElementById('cmd-input');
    if (input) {
      input.addEventListener('input', () => _search(input.value));
      input.addEventListener('keydown', _handleKeys);
    }

    // Delegated click handler for results (avoids listener accumulation)
    const results = document.getElementById('cmd-results');
    if (results) {
      results.addEventListener('click', (e) => {
        const el = e.target.closest('.cmd-result');
        if (el && el.dataset.idx != null) _execute(parseInt(el.dataset.idx));
      });
    }
  }

  function open() {
    if (_isOpen) return;
    _isOpen = true;
    _el.classList.add('open');
    const input = document.getElementById('cmd-input');
    input.value = '';
    // Tab stays in the palette, and closing it puts focus back where it
    // was (Utils.holdFocus).
    _release = Utils.holdFocus(_el.querySelector('.cmd-palette-box'), { onEscape: close, leaves: true, first: '#cmd-input' });
    _search('');
  }

  function close() {
    _isOpen = false;
    _el.classList.remove('open');
    if (_release) { _release(); _release = null; }
  }

  function _search(query) {
    const q = query.toLowerCase().trim();
    let items = [];

    _staticCommands().forEach(c => {
      // A command named exactly what was typed wins over any chat title.
      const exact = q && String(c.label || '').toLowerCase() === q ? 2 : 0;
      const score = _commandScore(q, c) + exact;
      if (score > 0 || !q) items.push({ id: c.id, label: c.label, icon: c.icon, score, type: c.kind });
    });

    _chatResults(q).forEach(r => items.push(r));

    items.sort((a, b) => b.score - a.score);
    _results = items.slice(0, 12);
    _renderResults();
    return _results;
  }

  // NICE's projects and chats (ChatStore). With no query, the most recent
  // chats come first, as in Claude. Titles must contain the typed text (no
  // scattered-letter matches); a title match ranks just above a command that
  // matches as well, unless the command is named exactly that. A match only
  // inside a chat's messages ranks below every whole-text match (scores of
  // 10 and up) but above scattered-letter matches.
  const RECENT = 5;
  const BODY_SCAN = 200;
  function _chatResults(q) {
    if (typeof ChatStore === 'undefined') return [];
    const out = [];
    const projects = ChatStore.projects();
    const nameOf = (id) => (projects.find(p => p.id === id) || {}).name || '';
    const chats = ChatStore.chats();
    const chatPath = (c) => '/chat/' + encodeURIComponent(c.id);
    if (!q) {
      return chats.slice(0, RECENT).map(c => ({
        label: c.title || 'New chat', path: chatPath(c), icon: '#icon-message',
        score: 2, type: 'chat', meta: nameOf(c.project_id) || 'Chat',
      }));
    }
    const titleScore = (t) => String(t || '').toLowerCase().includes(q) ? _fuzzyScore(q, t) : 0;
    projects.forEach(p => {
      const score = titleScore(p.name);
      if (score > 0) out.push({ label: p.name, path: '/project/' + encodeURIComponent(p.id), icon: '#icon-folder', score: score + 1, type: 'chat', meta: 'Project' });
    });
    chats.forEach((c, i) => {
      const meta = nameOf(c.project_id) || 'Chat';
      const title = titleScore(c.title);
      if (title > 0) { out.push({ label: c.title || 'New chat', path: chatPath(c), icon: '#icon-message', score: title + 1, type: 'chat', meta }); return; }
      if (i >= BODY_SCAN || q.length < 3) return;
      const hit = ChatStore.messages(c.id).some(m => String(m.text || '').toLowerCase().includes(q));
      if (hit) out.push({ label: c.title || 'New chat', path: chatPath(c), icon: '#icon-message', score: 9.5, type: 'chat', meta });
    });
    return out;
  }

  function _fuzzyScore(query, text) {
    if (!query) return 1;
    text = text.toLowerCase();
    // A whole word outranks the same letters inside a longer word, so "ship"
    // lists Ship above "spaceships" and "space" lists Space first.
    if (text.split(/[^a-z0-9]+/).includes(query)) return 15 + query.length;
    if (text.includes(query)) return 10 + query.length;
    let qi = 0;
    for (let i = 0; i < text.length && qi < query.length; i++) {
      if (text[i] === query[qi]) qi++;
    }
    return qi === query.length ? qi : 0;
  }

  // A command's score. Its name is matched the loose way: a whole word, part
  // of a word, or letters in order ("stg" finds Settings). Its keywords and
  // search words only count when the typed text is one of them or starts one,
  // and rank just under the same match in a name. Letters scattered through
  // the keywords used to list Billing (now Credit) for "code" and for "alerts".
  function _commandScore(q, c) {
    if (!q) return 1;
    const label = String(c.label || '');
    const named = _fuzzyScore(q, label);
    // Scattered letters must begin a word of the name, so "docs" does not
    // find Keyboard Shortcuts.
    const loose = named > 0 && named < 10;
    let inName = loose && !_startsWord(q.charAt(0), label) ? 0 : named;
    // Letters from the middle of a word come last: "edit" is Theme Editor
    // before it is Credit.
    if (inName >= 10 && !_wordScore(q, label)) inName = 9;
    return Math.max(inName, _wordScore(q, (c.keywords || '') + ' ' + (c.search || '')));
  }

  function _startsWord(ch, text) {
    return String(text).toLowerCase().split(/[^a-z0-9]+/).some(w => w.charAt(0) === ch);
  }

  // Whole words score as in _fuzzyScore less a half; the start of a word
  // scores as "part of a word" less a half. Anything else is no match.
  function _wordScore(query, text) {
    const words = (t) => String(t).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).join(' ');
    const q = words(query);
    if (!q) return 0;
    const hay = ' ' + words(text) + ' ';
    if (hay.includes(' ' + q + ' ')) return 14.5 + q.length;
    if (hay.includes(' ' + q)) return 9.5 + q.length;
    return 0;
  }

  function _renderResults() {
    const container = document.getElementById('cmd-results');
    if (!container) return;
    // Insert separator before data results
    let hasData = false;
    const html = _results.map((r, i) => {
      let sep = '';
      if (r.type === 'data' && !hasData) {
        hasData = true;
        sep = '<div class="cmd-result-sep">Data</div>';
      }
      const typeLabel = _esc(r.type === 'nav' ? 'Navigate' : r.type === 'action' ? 'Action' : (r.meta || 'Data'));
      return sep + `
        <div class="cmd-result" id="cmd-r-${i}" role="option" data-idx="${i}">
          <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="${r.icon}"/></svg>
          <span class="cmd-result-label">${_esc(r.label)}</span>
          <span class="cmd-result-type">${typeLabel}</span>
        </div>`;
    }).join('');
    container.innerHTML = html;
    _el.querySelector('.cmd-no-results').textContent = _results.length ? '' : 'No results found';
    document.getElementById('cmd-input').setAttribute('aria-expanded', String(!!_results.length));
    _select(0);
  }

  // The result Enter runs: marked, kept in sight, and named to a screen reader.
  function _select(idx) {
    _selectedIdx = idx;
    const rows = document.querySelectorAll('#cmd-results .cmd-result');
    rows.forEach((row, i) => {
      row.classList.toggle('selected', i === idx);
      row.setAttribute('aria-selected', String(i === idx));
    });
    document.getElementById('cmd-input').setAttribute('aria-activedescendant', rows[idx] ? rows[idx].id : '');
    rows[idx]?.scrollIntoView?.({ block: 'nearest' });
  }

  function _handleKeys(e) {
    if (Utils.composing(e)) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (_results.length) _select((_selectedIdx + 1) % _results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (_results.length) _select((_selectedIdx - 1 + _results.length) % _results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      _execute(_selectedIdx);
    }
  }

  function _execute(idx) {
    const item = _results[idx];
    if (!item) return;
    close();
    // Bus commands (nav + action) dispatch by id through the registry — one
    // definition, shared with chat and the LLM. Live data results still
    // navigate by their path.
    if (item.id && typeof ToolRegistry !== 'undefined') {
      Promise.resolve(ToolRegistry.execute(item.id)).catch(err =>
        console.warn('[CommandPalette] command "' + item.id + '" failed:', err));
    } else if (item.path) {
      Router.navigate('#' + item.path);
    }
  }

  return { init, open, close, _search, _fuzzyScore };
})();
