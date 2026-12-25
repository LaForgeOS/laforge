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
    const notifs = State.get('notifications') || [];

    el.innerHTML = `
      <div class="alerts-view">
        <div class="alerts-header">
          ${notifs.some(n => !n.read) ? '<button class="btn btn-sm" id="alerts-mark-all">Mark all read</button>' : ''}
        </div>
        <div class="alerts-list" id="alerts-list">
          ${notifs.length ? notifs.map(n => _renderItem(n)).join('') : '<div class="alerts-empty"><p>No alerts yet.</p><p class="text-muted">Alerts about your chats, scheduled chats and account show up here.</p></div>'}
        </div>
      </div>
    `;

    // Mark all read — Notify owns the State + Supabase + badge update so the
    // read-state persists across reloads (the badge no longer re-lights).
    document.getElementById('alerts-mark-all')?.addEventListener('click', () => {
      if (typeof Notify !== 'undefined') Notify.markAllRead();
      render(el);
      // The button is gone: the keyboard goes to the page, not to nothing.
      document.getElementById('app-view')?.focus({ preventScroll: true });
    });

    // A click, Enter or Space opens a long alert in full and marks it read.
    // The list isn't drawn again, so the alert stays open.
    el.querySelectorAll('.alerts-item').forEach(item => {
      const msg = item.querySelector('.alerts-item-msg');
      const long = msg && msg.scrollHeight > msg.clientHeight + 1;
      if (long) { item.classList.add('alerts-item--long'); item.setAttribute('aria-expanded', 'false'); }
      if (long || item.classList.contains('unread')) { item.tabIndex = 0; item.setAttribute('role', 'button'); }
      const press = () => {
        if (item.classList.contains('alerts-item--long')) item.setAttribute('aria-expanded', String(item.classList.toggle('open')));
        if (!item.classList.contains('unread')) return;
        item.classList.remove('unread');
        item.querySelector('.alerts-item-top .sr-only')?.remove();
        if (typeof Notify !== 'undefined') Notify.markRead(item.dataset.id);
        if (!el.querySelector('.alerts-item.unread')) document.getElementById('alerts-mark-all')?.remove();
      };
      item.addEventListener('click', press);
      item.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        press();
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
            ${n.read ? '' : '<span class="sr-only">Unread. </span>'}<span class="alerts-item-title">${Utils.esc(n.title || '')}</span>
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
