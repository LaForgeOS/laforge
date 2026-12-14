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
