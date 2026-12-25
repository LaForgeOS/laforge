/* ═══════════════════════════════════════════════════════════════════
   NICE — Alerts View
   Full-page notification list with mark-read and filtering.
═══════════════════════════════════════════════════════════════════ */

const AlertsView = (() => {
  const title = 'Alerts';

  const TYPES = {
    'mission_complete': { icon: '#icon-check',     color: 'var(--mono, #22c55e)', label: 'Mission' },
    'mission_failed':   { icon: '#icon-alert',     color: 'var(--mono, #ef4444)', label: 'Mission' },
    'agent_ready':      { icon: '#icon-agent',     color: 'var(--mono, #3b82f6)', label: 'Agent' },
    'fleet_deployed':   { icon: '#icon-spaceship', color: 'var(--mono, #6366f1)', label: 'Fleet' },
    'budget_alert':     { icon: '#icon-alert',     color: 'var(--mono, #f59e0b)', label: 'Budget' },
    'system':           { icon: '#icon-settings',  color: 'var(--accent)', label: 'System' },
    'broadcast':        { icon: '#icon-comms',     color: 'var(--mono, #06b6d4)', label: 'Broadcast' },
  };

  function render(el) {
    _draw(el);
    // They are read after a page opened by its address is drawn, and new
    // ones come while it is open.
    State.onScoped('notifications', () => { if (!_quiet) _draw(el); });
    State.onScoped('user', () => { if (State.get('notifications') === undefined) _draw(el); });
  }

  let _quiet = false; // up while an alert pressed here is marked read
  // Notify has them: undefined until they are read, null when they could not be.
  function _none() {
    const user = State.get('user');
    if (State.get('notifications') === null) return '<p>Alerts could not load.</p><p><button type="button" class="btn btn-sm" id="alerts-again">Try again</button></p>';
    if (State.get('notifications') === undefined && (user || (user === undefined && Utils.hasAuthSession()))) return '<p>Loading…</p>';
    return '<p>No alerts yet.</p><p class="text-muted">Alerts about your chats, scheduled chats and account show up here.</p>';
  }

  function _draw(el) {
    const notifs = State.get('notifications') || [];
    const open = [...el.querySelectorAll('.alerts-item.open')].map(i => i.dataset.id);

    el.innerHTML = `
      <div class="alerts-view">
        <div class="alerts-header">
          ${notifs.some(n => !n.read) ? '<button class="btn btn-sm" id="alerts-mark-all">Mark all read</button>' : ''}
        </div>
        <div class="alerts-list" id="alerts-list">
          ${notifs.length ? notifs.map(n => _renderItem(n)).join('') : `<div class="alerts-empty">${_none()}</div>`}
        </div>
      </div>
    `;

    // Mark all read — Notify owns the State + Supabase + badge update so the
    // read-state persists across reloads (the badge no longer re-lights).
    document.getElementById('alerts-mark-all')?.addEventListener('click', () => {
      if (typeof Notify !== 'undefined') Notify.markAllRead();
    });
    el.querySelector('#alerts-again')?.addEventListener('click', () => {
      State.set('notifications', undefined);
      Notify.load();
    });

    // A click opens a long alert in full and marks it read, and one about a
    // scheduled chat goes to Scheduled. The list isn't drawn again.
    el.querySelectorAll('.alerts-item').forEach(item => {
      const msg = item.querySelector('.alerts-item-msg');
      if (msg && msg.scrollHeight > msg.clientHeight + 1) item.classList.add('alerts-item--long');
      if (open.includes(item.dataset.id)) item.classList.add('alerts-item--long', 'open');
      item.addEventListener('click', () => {
        if (item.classList.contains('alerts-item--long')) item.classList.toggle('open');
        if (item.classList.contains('unread')) {
          item.classList.remove('unread');
          _quiet = true;
          if (typeof Notify !== 'undefined') Notify.markRead(item.dataset.id);
          _quiet = false;
          if (!el.querySelector('.alerts-item.unread')) document.getElementById('alerts-mark-all')?.remove();
        }
        if (item.querySelector('a.alerts-item-title')) Router.navigate('#/scheduled');
      });
    });
  }

  function _renderItem(n) {
    const t = TYPES[n.type] || TYPES.system;
    const time = _timeAgo(n.created_at);
    return `
      <div class="alerts-item ${n.read ? '' : 'unread'}" data-id="${Utils.escAttr(String(n.id ?? ''))}">
        <div class="alerts-item-icon" style="color:${t.color}">
          <svg class="icon icon-sm" fill="none" stroke="currentColor" stroke-width="1.5"><use href="${t.icon}"/></svg>
        </div>
        <div class="alerts-item-body">
          <div class="alerts-item-top">
            ${AlertCounts.aboutSchedule(n) ? `<a class="alerts-item-title" href="#/scheduled">${Utils.esc(n.title)}</a>` : `<span class="alerts-item-title">${Utils.esc(n.title || '')}</span>`}
            <span class="alerts-item-time">${time}</span>
          </div>
          <p class="alerts-item-msg">${Utils.esc(n.message || '')}</p>
        </div>
      </div>
    `;
  }

  const _timeAgo = Utils.timeAgo;

  return { title, render };
})();
