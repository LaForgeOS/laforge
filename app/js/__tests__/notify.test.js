import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Notify is loaded globally by setup.js

describe('Notify', () => {
  beforeEach(() => {
    localStorage.clear();
    // Clean up any toast containers
    document.getElementById('notify-container')?.remove();
  });

  it('should be defined with expected methods', () => {
    expect(globalThis.Notify).toBeDefined();
    expect(typeof Notify.init).toBe('function');
    expect(typeof Notify.send).toBe('function');
    expect(typeof Notify.requestPermission).toBe('function');
  });

  it('should show toast on send', () => {
    Notify.send({ title: 'Test', message: 'Hello', type: 'system' });
    const container = document.getElementById('notify-container');
    expect(container).toBeTruthy();
    const toasts = container.querySelectorAll('.notify-toast');
    expect(toasts.length).toBe(1);
    expect(toasts[0].querySelector('.notify-toast-title').textContent).toBe('Test');
    expect(toasts[0].querySelector('.notify-toast-msg').textContent).toBe('Hello');
  });

  it('should stack multiple toasts', () => {
    Notify.send({ title: 'First', message: 'msg1', type: 'system' });
    Notify.send({ title: 'Second', message: 'msg2', type: 'system' });
    const container = document.getElementById('notify-container');
    expect(container.querySelectorAll('.notify-toast').length).toBe(2);
  });

  it('shows over a window that is open, and stays on the page when that closes', () => {
    Notify.send({ title: 'Before', message: 'The window opened after this one.' });
    const box = document.createElement('dialog');
    box.setAttribute('open', '');
    document.body.appendChild(box);
    Notify.send({ title: 'Not added', message: 'You have 50 themes.' });
    const says = () => [...document.querySelectorAll('.notify-toast-title')].map(t => t.textContent);
    expect(box.querySelectorAll('.notify-toast')).toHaveLength(2);
    // The pages take their window away as they close it.
    box.removeAttribute('open');
    box.remove();
    box.dispatchEvent(new Event('close'));
    expect(says()).toEqual(['Before', 'Not added']);
    expect(document.getElementById('notify-container').parentNode).toBe(document.body);
    Notify.send({ title: 'After', message: 'And one more.' });
    expect(says()).toEqual(['Before', 'Not added', 'After']);
  });

  it('still shows the message in the app with Push Notifications off', () => {
    // The switch is about alerts from the system; a failed save must still be said.
    localStorage.setItem('nice-settings', JSON.stringify({ notifications: false }));
    Notify.send({ title: 'Could not save', message: 'Try again.', type: 'error' });
    const toasts = document.querySelectorAll('#notify-container .notify-toast');
    expect(toasts.length).toBe(1);
    expect(toasts[0].querySelector('.notify-toast-title').textContent).toBe('Could not save');
  });

  it('still says a message when the saved settings are damaged', () => {
    for (const broken of ['{"notif', 'null', '7']) {
      localStorage.setItem('nice-settings', broken);
      expect(() => Notify.send({ title: 'Could not save', message: 'Try again.', type: 'error' })).not.toThrow();
    }
    expect(document.querySelectorAll('#notify-container .notify-toast')).toHaveLength(3);
  });

  it('hands back a way to close a toast that stays, once what it says is over', () => {
    vi.useFakeTimers();
    try {
      const close = Notify.send({ title: 'Chats not saved', message: 'Full.', type: 'error', persistent: true });
      vi.advanceTimersByTime(60000);
      expect(document.querySelectorAll('.notify-toast')).toHaveLength(1);
      close();
      vi.advanceTimersByTime(1000);
      expect(document.querySelectorAll('.notify-toast')).toHaveLength(0);
      close(); // already gone: nothing happens
    } finally { vi.useRealTimers(); }
  });

  it('shows and records every notice, also where the switch for System notices was left off', () => {
    // Settings had that switch. Failures go out under that type too, so with
    // it off nothing said that voice had stopped or the page had broken.
    localStorage.setItem('nice-settings', JSON.stringify({ notifCategories: { system: false } }));
    State.set('notifications', []);
    Notify.send({ title: 'Voice unavailable', message: 'The voice service could not be reached.', type: 'system' });
    Notify.send({ title: 'Not saved', message: 'Try again.' });
    expect([...document.querySelectorAll('.notify-toast-title')].map(t => t.textContent)).toEqual(['Voice unavailable', 'Not saved']);
    expect(State.get('notifications')).toHaveLength(2);
  });

  it('should tag each type with its indicator kind', () => {
    const types = ['task_complete', 'success', 'task_failed', 'error', 'budget_alert', 'warning', 'fleet_deployed', 'info', 'system'];
    types.forEach(type => Notify.send({ title: type, message: 'm', type }));
    const toasts = [...document.querySelectorAll('.notify-toast')];
    expect(toasts.map(t => t.dataset.type)).toEqual(types);
    expect(toasts.map(t => t.dataset.kind)).toEqual(['go', 'go', 'stop', 'stop', 'busy', 'busy', 'info', 'info', undefined]);
  });

  it('should XSS-escape title and message', () => {
    Notify.send({ title: '<script>alert(1)</script>', message: '<img onerror=alert(1)>', type: 'system' });
    const title = document.querySelector('.notify-toast-title');
    expect(title.textContent).toBe('<script>alert(1)</script>');
    // innerHTML should be escaped
    expect(title.innerHTML).not.toContain('<script>');
  });

  it('should handle null/undefined message gracefully', () => {
    Notify.send({ title: 'Null test', message: null, type: 'system' });
    const msg = document.querySelector('.notify-toast-msg');
    expect(msg.textContent).toBe('');
  });

  it('close button should add dismiss class', () => {
    Notify.send({ title: 'Close Test', message: 'click me', type: 'system' });
    const closeBtn = document.querySelector('.notify-toast-close');
    expect(closeBtn).toBeTruthy();
    closeBtn.click();
    const toast = document.querySelector('.notify-toast');
    expect(toast.classList.contains('dismiss')).toBe(true);
  });

  it('init should not throw', () => {
    expect(() => Notify.init()).not.toThrow();
  });

  it('should render undo button when undo callback is provided', () => {
    const undoFn = vi.fn();
    Notify.send({ title: 'Undo Test', message: 'undoable', type: 'system', undo: undoFn });
    const undoBtn = document.querySelector('.toast-undo');
    expect(undoBtn).toBeTruthy();
    expect(undoBtn.textContent).toBe('Undo');
  });

  it('should call undo callback when undo button is clicked', () => {
    const undoFn = vi.fn();
    Notify.send({ title: 'Undo Click', message: 'click undo', type: 'system', undo: undoFn });
    const undoBtn = document.querySelector('.toast-undo');
    undoBtn.click();
    expect(undoFn).toHaveBeenCalledOnce();
  });

  it('should dismiss toast after undo button is clicked', () => {
    const undoFn = vi.fn();
    Notify.send({ title: 'Undo Dismiss', message: 'dismiss', type: 'system', undo: undoFn });
    const undoBtn = document.querySelector('.toast-undo');
    undoBtn.click();
    const toast = document.querySelector('.notify-toast');
    expect(toast.classList.contains('dismiss')).toBe(true);
  });

  it('should not render undo button when no undo callback is provided', () => {
    Notify.send({ title: 'No Undo', message: 'none', type: 'system' });
    const undoBtn = document.querySelector('.toast-undo');
    expect(undoBtn).toBeNull();
  });
});

// The system's own notification is for when the toast cannot be seen. The
// desktop app's page has the permission from the start (desktop/main.js), so
// without this every toast was also handed to Notification Center.
describe('Notify — the system notification', () => {
  let Sys;
  let focused;
  let hidden;
  const toasts = () => document.querySelectorAll('#notify-container .notify-toast').length;

  beforeEach(() => {
    localStorage.clear();
    document.getElementById('notify-container')?.remove();
    Sys = vi.fn(function () {});
    Sys.permission = 'granted';
    vi.stubGlobal('Notification', Sys);
    focused = true;
    hidden = false;
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    Notify.init();
  });
  afterEach(() => {
    // Back to no permission for the tests after these.
    Sys.permission = 'default';
    Notify.init();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete document.hidden;
  });

  it('is not raised while the app is in front: the toast is enough', () => {
    Notify.send({ title: 'Settings Saved', message: 'Done.', type: 'success' });
    expect(toasts()).toBe(1);
    expect(Sys).not.toHaveBeenCalled();
  });

  it('is raised when the window is not the one in use', () => {
    focused = false;
    Notify.send({ title: 'Task done', message: 'Your export is ready.', type: 'task_complete' });
    expect(toasts()).toBe(1);
    expect(Sys).toHaveBeenCalledTimes(1);
    expect(Sys.mock.calls[0][0]).toBe('Task done');
    expect(Sys.mock.calls[0][1]).toMatchObject({ body: 'Your export is ready.', tag: 'task_complete' });
  });

  it('is raised when the window is hidden or minimised', () => {
    hidden = true;
    Notify.send({ title: 'Task done', message: 'm', type: 'task_complete' });
    expect(Sys).toHaveBeenCalledTimes(1);
  });

  it('is not raised with Push Notifications off, wherever the window is', () => {
    localStorage.setItem('nice-settings', JSON.stringify({ notifications: false }));
    focused = false;
    hidden = true;
    Notify.send({ title: 'Could not save', message: 'Try again.', type: 'error' });
    expect(toasts()).toBe(1);
    expect(Sys).not.toHaveBeenCalled();
  });

  // Chrome on Android lets only the service worker raise one: a page's own
  // `new Notification()` throws there, and the notice was never seen.
  it('is raised through the service worker where the page may not', async () => {
    const no = vi.fn(function () { throw new TypeError('Illegal constructor'); });
    no.permission = 'granted';
    vi.stubGlobal('Notification', no);
    const showNotification = vi.fn(async () => {});
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { serviceWorker: { getRegistration: async () => ({ showNotification }) } }));
    focused = false;
    Notify.send({ title: 'Task done', message: 'Your export is ready.', type: 'task_complete' });
    await vi.waitFor(() => expect(showNotification).toHaveBeenCalledTimes(1));
    expect(showNotification.mock.calls[0]).toEqual(['Task done', expect.objectContaining({ body: 'Your export is ready.', tag: 'task_complete' })]);
    expect(toasts()).toBe(1);
  });

  it('is never raised without permission', () => {
    Sys.permission = 'default';
    Notify.init();
    focused = false;
    Notify.send({ title: 'x', message: 'y', type: 'system' });
    expect(toasts()).toBe(1);
    expect(Sys).not.toHaveBeenCalled();
  });
});

// One that offers a button went after five seconds with the pointer or the
// keyboard on that button.
describe('Notify — a notice someone is on', () => {
  const ways = [['pointer', 'pointerenter', 'pointerleave'], ['keyboard', 'focusin', 'focusout']];
  beforeEach(() => {
    localStorage.clear();
    document.getElementById('notify-container')?.remove();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it.each(ways)('stays while the %s is on it, and goes its time after', (_, on, off) => {
    Notify.send({ title: 'Out of credit', message: 'Add some to go on.', undo: () => {}, actionLabel: 'Add credit' });
    const toast = document.querySelector('.notify-toast');
    vi.advanceTimersByTime(4000);
    toast.dispatchEvent(new Event(on));
    vi.advanceTimersByTime(60000);
    expect(toast.classList.contains('dismiss')).toBe(false);
    toast.dispatchEvent(new Event(off));
    vi.advanceTimersByTime(4900);
    expect(toast.classList.contains('dismiss')).toBe(false);
    vi.advanceTimersByTime(500);
    expect(toast.isConnected).toBe(false);
  });

  it('stays when the pointer leaves and the keyboard is still on its button', () => {
    Notify.send({ title: 'Out of credit', message: 'Add some to go on.', undo: () => {}, actionLabel: 'Add credit' });
    const toast = document.querySelector('.notify-toast');
    toast.querySelector('.toast-undo').focus();
    toast.dispatchEvent(new Event('pointerenter'));
    toast.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(60000);
    expect(toast.isConnected).toBe(true);
    // Closing it is still closing it, with nothing left to go off.
    toast.querySelector('.notify-toast-close').click();
    vi.advanceTimersByTime(400);
    expect(toast.isConnected).toBe(false);
  });

  it('gives the keyboard back to where it came from when it is closed', () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="before">Send</button>');
    const before = document.getElementById('before');
    Notify.send({ title: 'Chat archived', message: 'It is under Archived.' });
    before.focus();
    const x = document.querySelector('.notify-toast-close');
    x.focus();
    x.click();
    expect(document.activeElement).toBe(before);
    // Not where it has gone on to since.
    Notify.send({ title: 'Out of credit', message: 'Add some to go on.', undo: () => document.getElementById('other').focus(), actionLabel: 'Add credit' });
    document.body.insertAdjacentHTML('beforeend', '<button id="other">Buy</button>');
    const go = document.querySelector('.toast-undo');
    go.focus();
    go.click();
    expect(document.activeElement.id).toBe('other');
    before.remove();
    document.getElementById('other').remove();
  });

  // With a mouse, what was pressed last may be far up the page by now.
  it('closed, it does not scroll the page to where the keyboard was', () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="before">Export</button>');
    const before = document.getElementById('before'), focus = vi.spyOn(before, 'focus');
    Notify.send({ title: 'Chat archived', message: 'It is under Archived.' });
    before.focus();
    const x = document.querySelector('.notify-toast-close');
    x.focus();
    x.click();
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    before.remove();
  });

  it('that stays until it is closed is not put on the clock by leaving it', () => {
    Notify.send({ title: 'You are offline', message: 'Changes wait here.', persistent: true });
    const toast = document.querySelector('.notify-toast');
    toast.dispatchEvent(new Event('pointerenter'));
    toast.dispatchEvent(new Event('pointerleave'));
    vi.advanceTimersByTime(60000);
    expect(toast.isConnected).toBe(true);
  });
});

describe('Notify — notification store + PWA badge', () => {
  beforeEach(() => {
    localStorage.clear();
    document.getElementById('notify-container')?.remove();
    State.set('notifications', []);
  });

  it('send() records the notification in State so Alerts and the badge can read it', () => {
    Notify.send({ title: 'Hi', message: 'there', type: 'system' });
    const notifs = State.get('notifications');
    expect(notifs.length).toBe(1);
    expect(notifs[0]).toMatchObject({ title: 'Hi', message: 'there', type: 'system', read: false });
    expect(notifs[0].id).toBeTruthy();
  });

  it('prepends newest-first and marks unread by default', () => {
    Notify.send({ title: 'First', message: '1', type: 'system' });
    Notify.send({ title: 'Second', message: '2', type: 'system' });
    const notifs = State.get('notifications');
    expect(notifs[0].title).toBe('Second');
    expect(notifs.filter(n => !n.read).length).toBe(2);
  });

  it('records it with Push Notifications off, as it shows it', () => {
    localStorage.setItem('nice-settings', JSON.stringify({ notifications: false }));
    Notify.send({ title: 'Kept', message: 'x', type: 'system' });
    expect(State.get('notifications').map(n => n.title)).toEqual(['Kept']);
  });

  it('updateBadge sets the badge to the true unread count and clears at zero (no phantom +1)', () => {
    const setBadge = vi.fn(() => Promise.resolve());
    const clearBadge = vi.fn(() => Promise.resolve());
    navigator.setAppBadge = setBadge;
    navigator.clearAppBadge = clearBadge;
    try {
      State.set('notifications', [{ read: false }, { read: false }, { read: true }]);
      Notify.updateBadge();
      expect(setBadge).toHaveBeenLastCalledWith(2);

      State.set('notifications', [{ read: true }, { read: true }]);
      Notify.updateBadge();
      expect(clearBadge).toHaveBeenCalled();
    } finally {
      delete navigator.setAppBadge;
      delete navigator.clearAppBadge;
    }
  });
});

describe('Notify — persistence (DB load + durable mark-read)', () => {
  let origDb;
  beforeEach(() => {
    localStorage.clear();
    document.getElementById('notify-container')?.remove();
    State.set('notifications', []);
    State.set('user', null);
    origDb = SB.db;
  });
  afterEach(() => { SB.db = origDb; });

  it('load() hydrates the store from Supabase and sets the badge to the unread count', async () => {
    const rows = [
      { id: 'r1', type: 'system', title: 'A', message: '1', read: false, created_at: '2026-06-04T00:00:00Z' },
      { id: 'r2', type: 'system', title: 'B', message: '2', read: true,  created_at: '2026-06-03T00:00:00Z' },
    ];
    SB.db = () => ({ list: async () => rows, create: async () => ({}), update: async () => ({}) });
    const setBadge = vi.fn(() => Promise.resolve());
    navigator.setAppBadge = setBadge;
    try {
      await Notify.load({ id: 'u1' });
      expect(State.get('notifications')).toEqual(rows);
      expect(setBadge).toHaveBeenLastCalledWith(1);
    } finally { delete navigator.setAppBadge; }
  });

  it('load() no-ops without a user and does not clobber the store', async () => {
    State.set('notifications', [{ id: 'x', read: false }]);
    await Notify.load(null);
    expect(State.get('notifications')).toEqual([{ id: 'x', read: false }]);
  });

  it('markRead() marks one read in State and persists that row to Supabase', () => {
    State.set('user', { id: 'u1' });
    State.set('notifications', [
      { id: 'r1', read: false, title: 'a', message: '', type: 'system', created_at: '' },
      { id: 'r2', read: false, title: 'b', message: '', type: 'system', created_at: '' },
    ]);
    const update = vi.fn(async () => ({}));
    SB.db = () => ({ list: async () => [], create: async () => ({}), update });
    Notify.markRead('r1');
    const notifs = State.get('notifications');
    expect(notifs.find(n => n.id === 'r1').read).toBe(true);
    expect(notifs.find(n => n.id === 'r2').read).toBe(false);
    expect(update).toHaveBeenCalledWith('r1', { read: true });
  });

  it('markAllRead() marks every unread row and persists only those that changed', () => {
    State.set('user', { id: 'u1' });
    State.set('notifications', [
      { id: 'r1', read: false }, { id: 'r2', read: true }, { id: 'r3', read: false },
    ]);
    const update = vi.fn(async () => ({}));
    SB.db = () => ({ list: async () => [], create: async () => ({}), update });
    Notify.markAllRead();
    expect(State.get('notifications').every(n => n.read)).toBe(true);
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledWith('r1', { read: true });
    expect(update).toHaveBeenCalledWith('r3', { read: true });
  });

  it('mark-read without a user updates State + badge but skips the DB call', () => {
    State.set('notifications', [{ id: 'r1', read: false }]);
    let called = false;
    SB.db = () => ({ list: async () => [], create: async () => ({}), update: async () => { called = true; return {}; } });
    Notify.markRead('r1');
    expect(State.get('notifications')[0].read).toBe(true);
    expect(called).toBe(false);
  });

  it('send() reconciles the optimistic client id with the server row id', async () => {
    State.set('user', { id: 'u1' });
    SB.db = () => ({
      list: async () => [],
      create: async () => ({ id: 'server-uuid', type: 'system', title: 'Hi', message: 'there', read: false }),
      update: async () => ({}),
    });
    Notify.send({ title: 'Hi', message: 'there', type: 'system' });
    const before = State.get('notifications')[0];
    expect(before.id).toBeTruthy();
    expect(before.id).not.toBe('server-uuid');
    // let the create() promise + its .then reconciliation flush
    await Promise.resolve(); await Promise.resolve();
    expect(State.get('notifications')[0].id).toBe('server-uuid');
  });
});

describe('Notify — realtime sync', () => {
  let origDb, origRealtime, captured, unsubArg;
  beforeEach(() => {
    localStorage.clear();
    document.getElementById('notify-container')?.remove();
    State.set('notifications', []);
    State.set('user', { id: 'u1' });
    origDb = SB.db;
    origRealtime = SB.realtime;
    captured = null; unsubArg = undefined;
    SB.db = () => ({ list: async () => [], create: async () => ({}), update: async () => ({}) });
    SB.realtime = {
      subscribe: (table, cb) => { captured = cb; return { __chan: table }; },
      unsubscribe: (ch) => { unsubArg = ch; },
    };
  });
  afterEach(() => { Notify.teardownRealtime(); SB.db = origDb; SB.realtime = origRealtime; });

  it('load() subscribes to the notifications channel', async () => {
    await Notify.load({ id: 'u1' });
    expect(typeof captured).toBe('function');
  });

  it('a realtime INSERT adds a new notification and bumps the badge', async () => {
    await Notify.load({ id: 'u1' });
    captured({ eventType: 'INSERT', new: { id: 's1', user_id: 'u1', type: 'system', title: 'Live', message: 'm', read: false, created_at: new Date().toISOString() } });
    const notifs = State.get('notifications');
    expect(notifs.length).toBe(1);
    expect(notifs[0].id).toBe('s1');
  });

  it('a realtime INSERT for a row already held is deduped', async () => {
    const row = { id: 's1', type: 'system', title: 'X', message: 'y', read: false, created_at: new Date().toISOString() };
    SB.db = () => ({ list: async () => [row], create: async () => ({}), update: async () => ({}) });
    await Notify.load({ id: 'u1' });
    captured({ eventType: 'INSERT', new: { ...row, user_id: 'u1' } });
    expect(State.get('notifications').length).toBe(1);
  });

  it('a realtime INSERT echoing an optimistic send adopts the server id instead of duplicating', async () => {
    const now = new Date().toISOString();
    const optimistic = { id: 'client-uuid', type: 'system', title: 'Hi', message: 'there', read: false, created_at: now };
    SB.db = () => ({ list: async () => [optimistic], create: async () => ({}), update: async () => ({}) });
    await Notify.load({ id: 'u1' });
    captured({ eventType: 'INSERT', new: { id: 'server-uuid', user_id: 'u1', type: 'system', title: 'Hi', message: 'there', read: false, created_at: now } });
    const notifs = State.get('notifications');
    expect(notifs.length).toBe(1);
    expect(notifs[0].id).toBe('server-uuid');
  });

  it('a realtime row for another user is ignored', async () => {
    await Notify.load({ id: 'u1' });
    captured({ eventType: 'INSERT', new: { id: 'x', user_id: 'OTHER', type: 'system', title: 'Nope', message: '', read: false, created_at: new Date().toISOString() } });
    expect(State.get('notifications').length).toBe(0);
  });

  it('a realtime UPDATE syncs read-state for a held row (cross-tab)', async () => {
    const row = { id: 's1', user_id: 'u1', type: 'system', title: 'X', message: '', read: false, created_at: new Date().toISOString() };
    SB.db = () => ({ list: async () => [row], create: async () => ({}), update: async () => ({}) });
    await Notify.load({ id: 'u1' });
    captured({ eventType: 'UPDATE', new: { ...row, read: true } });
    expect(State.get('notifications')[0].read).toBe(true);
  });

  it('says so when a scheduled chat has ended, with a way to it', async () => {
    const go = vi.spyOn(Router, 'navigate').mockImplementation(() => {});
    const row = (id, title, message) => ({ eventType: 'INSERT', new: { id, user_id: 'u1', type: 'system', title, message, read: false, created_at: new Date().toISOString() } });
    const says = () => [...document.querySelectorAll('.notify-toast')].map(t => [t.dataset.kind, t.querySelector('.notify-toast-title').textContent, t.querySelector('.notify-toast-msg').textContent]);
    await Notify.load({ id: 'u1' });
    // What another device of the account was told is not news on this one.
    captured(row('a', 'Could not save', 'Try again.'));
    expect(says()).toEqual([]);
    captured(row('b', "Scheduled chat didn't finish", 'Weekly review'));
    captured(row('c', 'Scheduled chat ready', 'Morning brief'));
    expect(says()).toEqual([['stop', "Scheduled chat didn't finish", 'Weekly review'], ['go', 'Scheduled chat ready', 'Morning brief']]);
    // Told again (another tab marked it read, the list was read again), it is no news.
    captured(row('c', 'Scheduled chat ready', 'Morning brief'));
    expect(says()).toHaveLength(2);
    document.querySelector('.toast-undo').click();
    expect(go).toHaveBeenCalledWith('#/scheduled');
    // On that page the list itself says it.
    window.location.hash = '#/scheduled';
    captured(row('d', 'Scheduled chat ready', 'Lunch'));
    expect(says().map(s => s[2])).not.toContain('Lunch');
    expect(State.get('notifications')[0].id).toBe('d');
    window.location.hash = '';
    go.mockRestore();
  });

  it('waits with that until the window is seen, and drops it once it is no news', async () => {
    const see = (on) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => !on }); if (on) document.dispatchEvent(new Event('visibilitychange')); };
    const row = (id, message) => ({ eventType: 'INSERT', new: { id, user_id: 'u1', type: 'system', title: 'Scheduled chat ready', message, read: false, created_at: new Date().toISOString() } });
    const says = () => [...document.querySelectorAll('.notify-toast-msg')].map(m => m.textContent);
    try {
      await Notify.load({ id: 'u1' });
      see(false);
      captured(row('a', 'Morning brief')); captured(row('b', 'Read on the phone')); captured({ eventType: 'UPDATE', new: { ...row('b', '').new, read: true } });
      expect(says()).toEqual([]);
      see(true);
      expect(says()).toEqual(['Morning brief']);
      see(false); captured(row('c', 'Of an account that went out')); Notify.forget(); see(true);
      expect(says()).toEqual(['Morning brief']);
    } finally { delete document.hidden; }
  });

  it('keeps nothing of an account that is out: not its alerts, nor their count on the app\'s icon', async () => {
    navigator.setAppBadge = vi.fn(async () => {}); navigator.clearAppBadge = vi.fn(async () => {});
    SB.db = () => ({ list: async () => [{ id: 's1', type: 'system', title: 'X', message: '', read: false, created_at: new Date().toISOString() }], create: async () => ({}), update: async () => ({}) });
    await Notify.load({ id: 'u1' });
    expect(navigator.setAppBadge).toHaveBeenCalledWith(1);
    Notify.forget();
    expect(State.get('notifications')).toBeUndefined();
    expect(navigator.clearAppBadge).toHaveBeenCalled();
    expect(unsubArg).toEqual({ __chan: 'notifications' });
    delete navigator.setAppBadge; delete navigator.clearAppBadge;
  });

  it('tells alerts that could not be read from none, and keeps what was said meanwhile', async () => {
    SB.db = () => ({ list: async () => { throw new Error('500'); }, create: async () => ({}), update: async () => ({}) });
    State.set('notifications', undefined);
    await Notify.load({ id: 'u1' });
    expect(State.get('notifications')).toBeNull();
    Notify.send({ title: 'Saved', message: '' });
    await Notify.load({ id: 'u1' });
    expect(State.get('notifications').map(n => n.title)).toEqual(['Saved']);
  });

  it('teardownRealtime unsubscribes the active channel', async () => {
    await Notify.load({ id: 'u1' });
    Notify.teardownRealtime();
    expect(unsubArg).toEqual({ __chan: 'notifications' });
  });
});

// Browsers block Notification.requestPermission() unless it's called from a
// user gesture. The auto-subscribe on auth must therefore NOT prompt; it may
// only (re)subscribe when permission is already granted. The interactive path
// (Settings toggle) is the one place we prompt.
describe('Notify — push permission gating (only prompt on a user gesture)', () => {
  let origNotification, hadSW, origPM;
  beforeEach(() => {
    origNotification = globalThis.Notification;
    origPM = globalThis.PushManager;
    hadSW = Object.prototype.hasOwnProperty.call(navigator, 'serviceWorker');
    globalThis.PushManager = function PushManager() {};
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => null } }) },
    });
  });
  afterEach(() => {
    globalThis.Notification = origNotification;
    globalThis.PushManager = origPM;
    if (!hadSW) delete navigator.serviceWorker;
  });

  it('non-interactive subscribePush does NOT prompt when permission is "default"', async () => {
    const requestPermission = vi.fn(async () => 'granted');
    globalThis.Notification = { permission: 'default', requestPermission };
    const res = await Notify.subscribePush();
    expect(requestPermission).not.toHaveBeenCalled();
    expect(res).toBeNull();
  });

  it('interactive subscribePush prompts when permission is "default"', async () => {
    const requestPermission = vi.fn(async () => 'denied');
    globalThis.Notification = { permission: 'default', requestPermission };
    await Notify.subscribePush({ interactive: true });
    expect(requestPermission).toHaveBeenCalledTimes(1);
  });
});
