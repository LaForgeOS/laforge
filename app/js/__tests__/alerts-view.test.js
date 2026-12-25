import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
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

  describe('without a mouse', () => {
    const at = new Date().toISOString();
    const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    // jsdom does no layout: a message over 100 characters stands for a long one.
    let tall;
    beforeEach(() => {
      tall = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function () { return this.textContent.length > 100 ? 200 : 0; });
      document.body.innerHTML = '<main id="app-view"></main>';
      el = document.getElementById('app-view');
    });
    afterEach(() => tall.mockRestore());

    it('opens a long alert, and marks an unread one read, with Enter or Space', () => {
      State.set('notifications', [
        { id: 'long', type: 'system', read: true, title: 'Long', message: 'x '.repeat(100), created_at: at },
        { id: 'new', type: 'system', read: false, title: 'New', message: 'm', created_at: at },
        { id: 'old', type: 'system', read: true, title: 'Old', message: 'm', created_at: at },
      ]);
      AlertsView.render(el);
      const [long, fresh, old] = el.querySelectorAll('.alerts-item');
      expect([long, fresh, old].map(i => [i.tabIndex, i.getAttribute('role'), i.getAttribute('aria-expanded')])).toEqual([[0, 'button', 'false'], [0, 'button', null], [-1, null, null]]);
      expect(key(long, 'Enter')).toBe(false);
      expect([long.classList.contains('open'), long.getAttribute('aria-expanded')]).toEqual([true, 'true']);
      key(long, ' ');
      expect([long.classList.contains('open'), long.getAttribute('aria-expanded')]).toEqual([false, 'false']);
      expect(key(fresh, 'Tab')).toBe(true);
      expect(Notify.markRead).not.toHaveBeenCalled();
      key(fresh, ' ');
      expect(Notify.markRead).toHaveBeenCalledWith('new');
      expect(fresh.classList.contains('unread')).toBe(false);
    });

    it('says in words which ones are unread', () => {
      State.set('notifications', [{ id: 'a', type: 'system', read: false, title: 'New', message: 'm', created_at: at }, { id: 'b', type: 'system', read: true, title: 'Old', message: 'm', created_at: at }]);
      AlertsView.render(el);
      const said = () => [...el.querySelectorAll('.alerts-item-title')].map(t => t.parentElement.textContent.trim().split('\n')[0].trim());
      expect(said()).toEqual(['Unread. New', 'Old']);
      el.querySelector('.alerts-item').click();
      expect(said()).toEqual(['New', 'Old']);
    });

    it('stays on the page after Mark all read, whose button goes', () => {
      // The page's box, as the app has it: only the router makes it take the keyboard.
      document.body.innerHTML = '<main id="app-view"></main>';
      el = document.getElementById('app-view');
      loadModule('lib/router.js');
      window.matchMedia = () => ({ matches: true });
      Router.init(el);
      State.set('notifications', [{ id: 'a', type: 'system', read: false, title: 'New', message: 'm', created_at: at }]);
      AlertsView.render(el);
      const all = document.getElementById('alerts-mark-all');
      Notify.markAllRead.mockImplementation(() => State.set('notifications', State.get('notifications').map(n => ({ ...n, read: true }))));
      all.focus();
      all.click();
      expect(document.getElementById('alerts-mark-all')).toBeNull();
      expect(document.activeElement).toBe(el);
    });
  });
});
