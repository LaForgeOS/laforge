import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();

beforeAll(() => {
  loadModule('views/alerts.js');
});

describe('AlertsView', () => {
  let el;
  beforeEach(() => {
    State._reset();
    globalThis.Notify.markRead = vi.fn();
    globalThis.Notify.markAllRead = vi.fn();
    Router.navigate.mockClear();
    el = document.createElement('div');
    document.body.innerHTML = '';
    document.body.append(el);
  });

  it('shows an alert\'s title and message as text, never as page code', () => {
    State.set('notifications', [{ id: 'n1', type: 'system', read: false, created_at: new Date().toISOString(),
      title: '<img src=x onerror="window.__pwned=1">', message: '<script>window.__pwned=1</script>gpt-9 (new)' }]);
    AlertsView.render(el);
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('script')).toBeNull();
    expect(el.querySelector('.alerts-item-title').textContent).toBe('<img src=x onerror="window.__pwned=1">');
    expect(el.querySelector('.alerts-item-msg').textContent).toBe('<script>window.__pwned=1</script>gpt-9 (new)');
  });

  it('marks an alert read on click without drawing the list again, and drops Mark all read with the last one', () => {
    State.set('notifications', [{ id: 'n1', type: 'system', read: false, title: 'One', message: 'm', created_at: new Date().toISOString() }]);
    AlertsView.render(el);
    const item = el.querySelector('.alerts-item');
    expect(document.getElementById('alerts-mark-all')).not.toBeNull();
    item.click();
    expect(Notify.markRead).toHaveBeenCalledWith('n1');
    expect(item.isConnected).toBe(true);
    expect(item.classList.contains('unread')).toBe(false);
    expect(document.getElementById('alerts-mark-all')).toBeNull();
    item.click();
    expect(Notify.markRead).toHaveBeenCalledTimes(1);
  });

  const alert = (id, over = {}) => ({ id, type: 'system', read: true, title: 'Alert ' + id, message: 'm', created_at: new Date().toISOString(), ...over });
  const titles = () => [...el.querySelectorAll('.alerts-item-title')].map(t => t.textContent);

  it('says Loading… until they are read, and shows one that comes while it is open', () => {
    State.set('user', { id: 'u1' });
    AlertsView.render(el);
    expect(el.textContent.trim()).toBe('Loading…');
    State.set('notifications', [alert('1')]);
    expect(titles()).toEqual(['Alert 1']);
    // The one being read stays open.
    el.querySelector('.alerts-item').classList.add('alerts-item--long', 'open');
    State.set('notifications', [alert('2'), alert('1')]);
    expect(titles()).toEqual(['Alert 2', 'Alert 1']);
    expect([...el.querySelectorAll('.alerts-item')].map(i => i.classList.contains('open'))).toEqual([false, true]);
    expect(el.querySelectorAll('.alerts-item')[1].classList.contains('alerts-item--long')).toBe(true);
    State.set('notifications', []);
    expect(el.textContent).toContain('No alerts yet.');
  });

  it('waits for the account too when it is opened by its address, and for nothing signed out', () => {
    const session = vi.spyOn(Utils, 'hasAuthSession').mockReturnValue(true);
    AlertsView.render(el);
    expect(el.textContent.trim()).toBe('Loading…');
    State.set('user', null);
    expect(el.textContent).toContain('No alerts yet.');
    session.mockRestore();
  });

  it('says so when they could not be read, and tries again', () => {
    State.set('user', { id: 'u1' });
    globalThis.Notify.load = vi.fn();
    State.set('notifications', null);
    AlertsView.render(el);
    expect(el.querySelector('.alerts-empty').textContent.trim()).toMatch(/^Alerts could not load\.\s*Try again$/);
    el.querySelector('#alerts-again').click();
    expect(el.textContent.trim()).toBe('Loading…');
    expect(Notify.load).toHaveBeenCalledTimes(1);
  });

  it('opens Scheduled from an alert about a scheduled chat', () => {
    State.set('notifications', [alert('1', { title: "Scheduled chat didn't finish", read: false }), alert('2')]);
    AlertsView.render(el);
    const [about, other] = el.querySelectorAll('.alerts-item');
    other.click();
    expect(Router.navigate).not.toHaveBeenCalled();
    about.click();
    expect(Notify.markRead).toHaveBeenCalledWith('1');
    expect(Router.navigate).toHaveBeenCalledWith('#/scheduled');
  });

  it('opens a long alert in full on click, and closes it on the next', () => {
    State.set('notifications', [{ id: 'n2', type: 'system', read: true, title: 'Long', message: 'x '.repeat(500), created_at: new Date().toISOString() }]);
    AlertsView.render(el);
    const item = el.querySelector('.alerts-item');
    // jsdom does no layout, so mark it long the way a real overflow would.
    item.classList.add('alerts-item--long');
    item.click();
    expect(item.classList.contains('open')).toBe(true);
    item.click();
    expect(item.classList.contains('open')).toBe(false);
  });
});
