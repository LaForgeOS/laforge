import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

// AlertCounts + State loaded globally by setup.js.

describe('AlertCounts', () => {
  beforeEach(() => {
    State._reset();
  });

  it('exposes get, count, sum, GROUPS', () => {
    expect(typeof AlertCounts.get).toBe('function');
    expect(typeof AlertCounts.count).toBe('function');
    expect(typeof AlertCounts.sum).toBe('function');
    expect(AlertCounts.GROUPS.settings).toEqual(['integrations', 'wallet', 'scheduled']);
  });

  it('reports zero counts with empty state', () => {
    expect(AlertCounts.get()).toEqual({ integrations: 0, wallet: 0, scheduled: 0 });
    expect(AlertCounts.sum('settings')).toBe(0);
  });

  describe('integrations', () => {
    it('counts only error connections, not disconnected or connected', () => {
      State.set('mcp_connections', [
        { id: 'm1', status: 'error' },
        { id: 'm2', status: 'disconnected' },
        { id: 'm3', status: 'connected' },
        { id: 'm4', status: 'error' },
      ]);
      expect(AlertCounts.count('integrations')).toBe(2);
    });
  });

  describe('wallet', () => {
    it('is 0 for someone who never bought credit', () => {
      expect(AlertCounts.count('wallet')).toBe(0);
      State.set('token_balance', { balance_micros: 0, held_micros: 0, lifetime_purchased_micros: 0 });
      expect(AlertCounts.count('wallet')).toBe(0);
    });

    it('flags a bought balance under $1 available, and not a healthy one', () => {
      State.set('token_balance', { balance_micros: 600_000, held_micros: 0, lifetime_purchased_micros: 25_000_000 });
      expect(AlertCounts.count('wallet')).toBe(1);
      State.set('token_balance', { balance_micros: 12_000_000, held_micros: 0, lifetime_purchased_micros: 25_000_000 });
      expect(AlertCounts.count('wallet')).toBe(0);
    });

    it('counts what replies in progress hold against the balance', () => {
      State.set('token_balance', { balance_micros: 1_500_000, held_micros: 800_000, lifetime_purchased_micros: 10_000_000 });
      expect(AlertCounts.count('wallet')).toBe(1);
    });

    it('flags an emptied balance', () => {
      State.set('token_balance', { balance_micros: 0, held_micros: 0, lifetime_purchased_micros: 10_000_000 });
      expect(AlertCounts.count('wallet')).toBe(1);
    });
  });

  describe('scheduled', () => {
    const alert = (title, over = {}) => ({ id: title, type: 'system', title, message: 'Morning brief', read: false, ...over });

    it('counts the scheduled chats that didn\'t finish and nobody has looked at', () => {
      State.set('notifications', [alert("Scheduled chat didn't finish"), alert('Scheduled chat ready'), alert('Could not save'), alert("Scheduled chat didn't finish", { read: true })]);
      expect(AlertCounts.count('scheduled')).toBe(1);
      State.set('notifications', null);
      expect(AlertCounts.count('scheduled')).toBe(0);
    });
  });

  it('has a dot in the account menu for everything it counts', () => {
    const at = (p) => readFileSync(resolve(__dirname, '..', '..', p), 'utf-8');
    AlertCounts.GROUPS.settings.forEach((key) => {
      expect(at('index.html')).toContain(`<span class="nav-alert-dot" id="alert-dot-${key}" hidden></span>`);
      expect(at('js/nice.js')).toMatch(new RegExp(`_setDot\\('alert-dot-${key}', +AlertCounts\\.count\\('${key}'\\)\\)`));
    });
  });

  describe('sum', () => {
    it('aggregates the settings group', () => {
      State.set('mcp_connections', [{ status: 'error' }, { status: 'error' }]);
      State.set('token_balance', { balance_micros: 200_000, held_micros: 0, lifetime_purchased_micros: 10_000_000 });
      expect(AlertCounts.sum('settings')).toBe(3);
    });

    it('accepts an explicit key list', () => {
      State.set('mcp_connections', [{ status: 'error' }]);
      expect(AlertCounts.sum(['integrations'])).toBe(1);
      expect(AlertCounts.sum(['wallet'])).toBe(0);
    });
  });

  it('count() returns 0 for an unknown key, including the old security checklist', () => {
    expect(AlertCounts.count('nope')).toBe(0);
    State.set('compliance_open', 4);
    expect(AlertCounts.count('security')).toBe(0);
  });
});
