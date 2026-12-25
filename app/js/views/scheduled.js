/* ═══════════════════════════════════════════════════════════════════
   NICE — Scheduled View
   The account menu's Scheduled: the chats La Forge sends for the account
   at set times (ChatSchedules). Each shows when it runs, its model, its
   connectors and how its latest run went, and can be turned off, run now,
   opened as a chat, changed or deleted. A run reads from the connectors it
   names and never sends, creates, changes or deletes anything; it costs
   what a chat's reply costs, up to the schedule's limit a month.
═══════════════════════════════════════════════════════════════════ */

const ScheduledView = (() => {
  const title = 'Scheduled';
  // While a run is on its way, the page looks again this often.
  const REFRESH_MS = 5000;

  let _el = null;
  let _items = [];
  let _runs = [];
  let _loaded = false;
  let _error = '';
  let _editing = null;   // null, 'new', or a schedule's id
  let _busy = false;
  let _refresh = 0;
  let _typed = null;     // the form something was typed in
  let _left = null;      // that form, when the page went with it open

  const _esc = (s) => Utils.esc(String(s == null ? '' : s));
  const _attr = (s) => Utils.escAttr(String(s == null ? '' : s));
  const _signedIn = () => !!(typeof State !== 'undefined' && State.get('user'));
  // The account's id; null signed out, undefined while a sign-in kept here is still being read.
  const _uid = () => { const u = State.get('user'); return u ? u.id : u; };
  const _models = () => { const l = LLMConfig.available(); return l.length ? l : ['gemini-2-5-flash']; };
  const _label = (id) => LLMConfig.label(id);
  const _connections = () => (State.get('mcp_connections') || []).filter(c => c && c.status === 'connected' && (typeof McpBridge !== 'undefined' && McpBridge.toolsOn ? McpBridge.toolsOn(c) : c.available_tools || []).length);
  const _connName = (c) => {
    const s = c.name || c.catalog_id || 'Connector';
    return s.charAt(0).toUpperCase() + s.slice(1);
  };
  const _dollars = (micros) => TokenConfig.formatDollars(micros);
  // One on the user's own key runs on their computer. The server that
  // answers a schedule can't.
  const _onOwnKey = (id) => String(id || '').startsWith('byo:');
  // So a model their key pays for in their chats takes credit here.
  const _paid = (id) => LLMConfig.listCost(id) > 0;

  // How each chat went is on this page, so the alerts about it are read
  // here. One that comes while it is open: a run has ended.
  function _followAlerts() {
    let open = false;
    State.onScoped('notifications', (all) => {
      const ended = (all || []).filter(n => !n.read && AlertCounts.aboutSchedule(n)).map(n => n.id);
      if (!ended.length) return;
      Notify.markRead(ended);
      if (open) _load();
    });
    open = true;
  }

  function render(el) {
    _el = el;
    const left = _left && _left.who === _uid() ? _left : null;
    _left = null;
    _editing = left ? left.editing : null;
    _followAlerts();
    _repaint(left && left.form);
    _load();
    // The account is read after a page opened by its address is drawn.
    let who = _uid();
    State.onScoped('user', () => {
      if (_uid() === who) return;
      who = _uid();
      _items = []; _runs = []; _loaded = false; _error = ''; _editing = null;
      _paint();
      _load();
    });
  }

  async function _load() {
    if (!_signedIn() || typeof ChatSchedules === 'undefined') { _loaded = true; _paint(); return; }
    try {
      const items = await ChatSchedules.list();
      const runs = await ChatSchedules.runs(items.map(s => s.id));
      _items = items; _runs = runs; _error = '';
    } catch (e) {
      _error = e.message || 'Scheduled chats could not load.';
    }
    _loaded = true;
    if (!_el) return;
    _repaint();
    // Answers finished since the page opened go into their chats.
    // Once it's there, Open chat shows.
    if (_runs.some(r => r.status === 'done' || r.status === 'error')) {
      ChatSchedules.deliver().then((n) => { if (n && _el && !_editing) _paint(); });
    }
    clearTimeout(_refresh);
    if (_runs.some(r => r.status === 'queued' || r.status === 'running')) _refresh = setTimeout(_load, REFRESH_MS);
  }

  /* ── Painting ── */
  /* Every change draws the page again. The keyboard stays on the button it
     was on, or goes to the next best one: Edit in the same row, or in the
     row that took its place, or New. The page stays where it is scrolled to:
     while a chat runs, the list is drawn again every few seconds. */
  function _at() {
    const on = document.activeElement;
    if (!_el.contains(on) || !on.dataset.act) return null;
    const row = on.closest('.sched-item');
    return { act: on.dataset.act, id: row ? row.dataset.id : '', nth: row ? [...row.parentNode.children].indexOf(row) : -1 };
  }
  function _focus({ act, id, nth }, still) {
    const rows = [..._el.querySelectorAll('.sched-item')];
    const row = id ? rows.find(r => r.dataset.id === id) || rows[nth] || rows.at(-1) : null;
    const same = !row || row.dataset.id === id ? (row || _el).querySelector(`[data-act="${act}"]:not(:disabled)`) : null;
    (same || (row || _el).querySelector(row ? '[data-act="edit"]' : '[data-act="new"]'))?.focus({ preventScroll: still });
  }

  function _paint(to) {
    if (!_el) return;
    const at = to || _at();
    const form = _editing ? _formHTML(_editing === 'new' ? null : _items.find(s => s.id === _editing)) : '';
    _el.innerHTML = `
      <div class="settings-wrap sched-wrap">
        <div class="sched-intro">
          <p class="settings-sub">La Forge sends these messages for you at the times you set, and puts each answer in its own chat. They can read from the connectors you pick, but never send, create, change or delete anything. Each costs what a chat's reply costs, from your credit, up to its limit a month.</p>
          ${_signedIn() && !_editing && _items.length < ChatSchedules.MAX ? '<button type="button" class="btn btn-primary btn-sm" data-act="new">New scheduled chat</button>' : ''}
        </div>
        ${form}
        ${_listHTML()}
      </div>`;
    _wire();
    if (at) _focus(at, !to);
  }

  /* A redraw the user did not ask for (the list loading or refreshing, a
     switch flipped, a run started) keeps an open form exactly as it is.
     The form used to come back as first drawn, with what was typed gone.
     So does the page drawn again (Match system changes the theme by itself)
     or left and opened again. */
  const _form = () => (_el && _editing ? _el.querySelector('#sched-form') : null);
  function _repaint(open = _form()) {
    const at = open && open.contains(document.activeElement) ? document.activeElement : null;
    _paint();
    const fresh = open && _el ? _el.querySelector('#sched-form') : null;
    if (!fresh) return;
    fresh.replaceWith(open);
    if (at) at.focus({ preventScroll: true });
  }

  function _listHTML() {
    if (!_signedIn() && !(_uid() === undefined && Utils.hasAuthSession())) {
      return `<div class="settings-section sched-empty"><p>Sign in to schedule chats.</p><div><button type="button" class="btn btn-sm btn-primary" data-act="sign-in">Sign in</button></div></div>`;
    }
    if (!_loaded || !_signedIn()) return '<div class="settings-section sched-empty"><p class="text-muted">Loading…</p></div>';
    if (_error) return `<div class="settings-section sched-empty"><p>${_esc(_error)}</p><div><button type="button" class="btn btn-sm" data-act="reload">Try again</button></div></div>`;
    if (!_items.length) {
      return _editing ? '' : '<div class="settings-section sched-empty"><p>No scheduled chats yet.</p><p class="text-muted">For example: every weekday at 8:00, "Summarise the issues opened in my GitHub repositories yesterday."</p></div>';
    }
    return `<div class="settings-section sched-list" role="list">${_items.map(_itemHTML).join('')}</div>`;
  }

  function _lastRun(id) {
    return _runs.find(r => r.schedule_id === id) || null;
  }

  function _runLine(run) {
    if (!run) return 'Not run yet';
    if (run.status === 'queued') return 'Starting…';
    if (run.status === 'running') return 'Running…';
    const when = Utils.timeAgo(run.finished_at || run.queued_at);
    // The server puts its own reason in brackets after the sentence.
    if (run.status === 'error') return `Didn't finish ${when}: ${Utils.plainError(String(run.error || '').replace(/ \((?:\d{3}|error sending request.*)\)/, ''), 'it failed')}`;
    // What it cost, when it cost anything: the month's line says the rest.
    const cost = Number(run.cost_micros) ? ` for ${_dollars(run.cost_micros)}` : '';
    return `Ran ${when}${cost}`;
  }

  function _monthSpend(id) {
    const from = ChatSchedules.monthStart();
    return _runs.filter(r => r.schedule_id === id && new Date(r.queued_at).getTime() >= from).reduce((n, r) => n + (Number(r.cost_micros) || 0), 0);
  }

  function _itemHTML(s) {
    const run = _lastRun(s.id);
    const open = run && (run.status === 'queued' || run.status === 'running');
    const conns = (s.connectors || []).map(id => _connections().find(c => c.id === id)).filter(Boolean).map(_connName);
    const missing = (s.connectors || []).length - conns.length;
    const bits = [ChatSchedules.describe(s.cron, s.tz), _label(s.model)];
    if (conns.length) bits.push(conns.join(', '));
    if (missing > 0) bits.push(`${missing} connector${missing === 1 ? '' : 's'} no longer connected`);
    const spent = _monthSpend(s.id);
    const cost = _paid(s.model) ? `${_dollars(spent)} of ${_dollars(s.monthly_cap_micros)} this month` : 'Free';
    const stuck = _onOwnKey(s.model);
    const hasChat = typeof ChatStore !== 'undefined' && ChatStore.chat(ChatStore.scheduleChatId(s.id));
    return `
      <div class="sched-item${s.enabled ? '' : ' is-off'}" role="listitem" data-id="${_attr(s.id)}">
        <div class="sched-main">
          <span class="settings-row-name">${_esc(s.title)}</span>
          <span class="settings-row-desc">${_esc(bits.join(' · '))}</span>
          <span class="settings-row-desc sched-run${stuck || (run && run.status === 'error') ? ' is-error' : ''}">${_esc(stuck ? "It can't run on your own key. Pick another model." : `${_runLine(run)} · ${cost}`)}</span>
        </div>
        <div class="sched-acts">
          <button type="button" class="btn btn-sm" data-act="run" ${open || _busy ? 'disabled' : ''}>${open ? 'Running…' : 'Run now'}</button>
          ${hasChat ? '<button type="button" class="btn btn-sm" data-act="open">Open chat</button>' : ''}
          <button type="button" class="btn btn-sm" data-act="edit">Edit</button>
          <button type="button" class="btn btn-sm btn-danger" data-act="delete">Delete</button>
          <label class="settings-switch" title="${s.enabled ? 'On' : 'Off'}">
            <input type="checkbox" data-act="toggle" ${s.enabled ? 'checked' : ''} aria-label="${_attr(s.title)}: ${s.enabled ? 'on' : 'off'}" />
            <span class="settings-slider"></span>
          </label>
        </div>
      </div>`;
  }

  function _formHTML(s) {
    const w = (s && ChatSchedules.whenOf(s.cron)) || { every: 'weekdays', day: 1, hour: 8, minute: 0 };
    const models = _models().filter(id => !_onOwnKey(id));
    const model = s && !_onOwnKey(s.model) ? s.model : (models.includes('gemini-2-5-flash') ? 'gemini-2-5-flash' : models[0]);
    const modelOpts = (models.includes(model) ? models : [model, ...models])
      .map(id => `<option value="${_attr(id)}" ${id === model ? 'selected' : ''}>${_esc(_label(id))} · ${_paid(id) ? 'Paid' : 'Free'}</option>`).join('');
    const picked = new Set(s ? s.connectors || [] : []);
    const conns = _connections();
    const connList = conns.length
      ? conns.map(c => `<label class="sched-conn"><input type="checkbox" name="connector" value="${_attr(c.id)}" ${picked.has(c.id) ? 'checked' : ''} /> <span>${_esc(_connName(c))}</span></label>`).join('')
      : '<p class="settings-row-desc">No connectors yet. Connect one on the <a href="#/connections">Connectors</a> page to let a schedule read from it.</p>';
    const time = `${String(w.hour).padStart(2, '0')}:${String(w.minute).padStart(2, '0')}`;
    // One made in another time zone keeps its hour there, unless it is moved here.
    const here = ChatSchedules.timeZone(), away = !!s && !ChatSchedules.sameClock(s.tz, here);
    const cap = ((s ? s.monthly_cap_micros : ChatSchedules.CAP_DEFAULT) / 1e6).toFixed(2);
    return `
      <form class="settings-section sched-form" id="sched-form" novalidate>
        <h3 class="settings-section-title" aria-level="2">${s ? 'Change scheduled chat' : 'New scheduled chat'}</h3>
        <label class="sched-field"><span>Name</span>
          <input type="text" name="title" class="memory-input" maxlength="${ChatSchedules.TITLE_MAX}" value="${_attr(s ? s.title : '')}" placeholder="Morning GitHub summary" required /></label>
        <label class="sched-field"><span>Message</span>
          <textarea name="prompt" class="memory-input sched-prompt" maxlength="${ChatSchedules.PROMPT_MAX}" rows="4" placeholder="Summarise the issues opened in my repositories since yesterday." required>${_esc(s ? s.prompt : '')}</textarea></label>
        <div class="sched-when">
          <label class="sched-field"><span>Repeats</span>
            <select name="every" class="filter-select">
              <option value="day" ${w.every === 'day' ? 'selected' : ''}>Every day</option>
              <option value="weekdays" ${w.every === 'weekdays' ? 'selected' : ''}>Weekdays</option>
              <option value="week" ${w.every === 'week' ? 'selected' : ''}>Every week</option>
            </select></label>
          <label class="sched-field" id="sched-day" ${w.every === 'week' ? '' : 'hidden'}><span>On</span>
            <select name="day" class="filter-select">${ChatSchedules.DAYS.map((d, i) => `<option value="${i}" ${i === w.day ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
          <label class="sched-field"><span>At</span>
            <input type="time" name="time" class="memory-input" value="${time}" required /></label>
          ${away ? `<label class="sched-field"><span>Time zone</span>
            <select name="tz" class="filter-select">${[s.tz, here].map(z => `<option value="${_attr(z)}">${_esc(ChatSchedules.zoneLabel(z))}</option>`).join('')}</select></label>` : ''}
        </div>
        ${away ? '' : `<p class="settings-row-desc">Times are in ${_esc(here)}.</p>`}
        <label class="sched-field"><span>Model</span>
          <select name="model" class="filter-select">${modelOpts}</select></label>
        <fieldset class="sched-field sched-conns"><legend>Connectors it may read</legend>${connList}</fieldset>
        <label class="sched-field sched-cap"><span>Limit a month, in dollars</span>
          <input type="number" name="cap" class="memory-input" min="0" max="${ChatSchedules.CAP_MAX / 1e6}" step="0.5" value="${cap}" /></label>
        <p class="settings-row-desc">It stops for the month once its runs cost this much. Free models cost nothing.</p>
        <p class="sched-form-err" id="sched-err" role="alert" hidden></p>
        <div class="sched-form-acts">
          <button type="button" class="btn btn-sm" data-act="cancel">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${s ? 'Save' : 'Schedule it'}</button>
        </div>
      </form>`;
  }

  /* ── Doing ── */
  function _wire() {
    const q = (sel) => _el.querySelector(sel);
    q('[data-act="new"]')?.addEventListener('click', () => { _editing = 'new'; _paint(); q('#sched-form [name="title"]')?.focus(); });
    q('[data-act="sign-in"]')?.addEventListener('click', () => { if (typeof AuthModal !== 'undefined' && AuthModal.open) AuthModal.open('Sign in to schedule chats'); });
    q('[data-act="reload"]')?.addEventListener('click', () => { _loaded = false; _paint(); _load(); });
    const form = q('#sched-form');
    if (form) {
      form.addEventListener('submit', (e) => { e.preventDefault(); _submit(form); });
      form.addEventListener('input', () => { _typed = form; });
      form.querySelector('[data-act="cancel"]').addEventListener('click', () => {
        const to = _editing === 'new' ? { act: 'new' } : { act: 'edit', id: _editing };
        _editing = null;
        _paint(to);
      });
      form.querySelector('[name="every"]').addEventListener('change', (e) => { form.querySelector('#sched-day').hidden = e.target.value !== 'week'; });
      // At most ten connectors.
      form.querySelectorAll('[name="connector"]').forEach(box => box.addEventListener('change', () => {
        const on = form.querySelectorAll('[name="connector"]:checked').length;
        form.querySelectorAll('[name="connector"]').forEach(b => { b.disabled = !b.checked && on >= 10; });
      }));
    }
    _el.querySelectorAll('.sched-item').forEach(row => {
      const id = row.dataset.id;
      row.querySelector('[data-act="run"]')?.addEventListener('click', () => _runNow(id));
      row.querySelector('[data-act="open"]')?.addEventListener('click', () => Router.navigate('#/chat/' + encodeURIComponent(ChatStore.scheduleChatId(id))));
      row.querySelector('[data-act="edit"]')?.addEventListener('click', () => { _editing = id; _paint(); _el.querySelector('#sched-form [name="title"]')?.focus(); });
      row.querySelector('[data-act="delete"]')?.addEventListener('click', () => _delete(id));
      row.querySelector('[data-act="toggle"]')?.addEventListener('change', (e) => _toggle(id, e.target.checked));
    });
  }

  function _formError(msg) {
    const p = _el && _el.querySelector('#sched-err');
    if (!p) return;
    p.textContent = msg || '';
    p.hidden = !msg;
  }

  async function _submit(form) {
    if (_busy) return;
    const f = new FormData(form);
    const title = String(f.get('title') || '').trim();
    const prompt = String(f.get('prompt') || '').trim();
    const [hh, mm] = String(f.get('time') || '').split(':').map(Number);
    if (!title) return _formError('Give it a name.');
    if (!prompt) return _formError('Write the message it sends.');
    if (!(hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59)) return _formError('Pick a time.');
    // In whole cents, as the form shows it. One left empty is not a limit of $0.
    const cap = String(f.get('cap') || '').trim(), capMicros = Math.round(Number(cap) * 100) * 1e4;
    if (!cap || !(capMicros >= 0 && capMicros <= ChatSchedules.CAP_MAX)) return _formError(`Set a limit from $0 to $${ChatSchedules.CAP_MAX / 1e6}.`);
    const was = _items.find(s => s.id === _editing);
    const fields = {
      title, prompt,
      model: String(f.get('model') || ''),
      cron: ChatSchedules.cronFor({ every: f.get('every'), day: Number(f.get('day')), hour: hh, minute: mm }),
      tz: String(f.get('tz') || (was ? was.tz : ChatSchedules.timeZone())),
      connectors: f.getAll('connector').map(String),
      monthly_cap_micros: capMicros,
    };
    _busy = true;
    _formError('');
    try {
      const id = _editing === 'new' ? null : _editing;
      const saved = await ChatSchedules.save(fields, id);
      _items = id ? _items.map(s => (s.id === id ? saved : s)) : [..._items, saved];
      _editing = null;
      _busy = false;
      _paint(form.contains(document.activeElement) ? { act: 'edit', id: saved.id } : null);
    } catch (e) {
      _busy = false;
      _formError(e.message || 'It could not be saved.');
    }
  }

  async function _toggle(id, on) {
    try {
      const saved = await ChatSchedules.save({ enabled: on }, id);
      _items = _items.map(s => (s.id === id ? saved : s));
    } catch (e) {
      _tell('Not changed', e.message);
    }
    _repaint();
  }

  async function _runNow(id) {
    if (_busy) return;
    _busy = true;
    _repaint();
    try {
      await ChatSchedules.runNow(id);
    } catch (e) {
      _tell('It could not start', e.message);
    }
    _busy = false;
    _load();
  }

  async function _delete(id) {
    const s = _items.find(x => x.id === id);
    if (!s) return;
    const ok = typeof Confirm !== 'undefined' && Confirm.ask
      ? await Confirm.ask({ title: `Delete "${s.title}"?`, message: 'It stops running, and its runs are deleted. Its chat stays.', confirm: 'Delete', danger: true })
      : true;
    if (!ok) return;
    try {
      await ChatSchedules.remove(id);
      _items = _items.filter(x => x.id !== id);
      _runs = _runs.filter(r => r.schedule_id !== id);
      if (_editing === id) _editing = null;
    } catch (e) {
      _tell('Not deleted', e.message);
    }
    _repaint();
  }

  function _tell(t, message) {
    if (typeof Notify !== 'undefined' && Notify.send) Notify.send({ title: t, message: message || '', type: 'error' });
  }

  function destroy() {
    clearTimeout(_refresh);
    _refresh = 0;
    const form = _form();
    _left = form && form === _typed ? { who: _uid(), editing: _editing, form } : null;
    _el = null;
  }

  function _resetForTest() {
    destroy();
    _items = []; _runs = []; _loaded = false; _error = ''; _editing = null; _busy = false;
  }

  return { title, render, destroy, _resetForTest };
})();

if (typeof window !== 'undefined') window.ScheduledView = ScheduledView;
if (typeof module !== 'undefined' && module.exports) module.exports = ScheduledView;
