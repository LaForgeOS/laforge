import { describe, it, expect, beforeEach } from 'vitest';

// AlertCounts + State loaded globally by setup.js.

describe('AlertCounts', () => {
  beforeEach(() => {
    State._reset();
  });

  it('exposes get, count, sum, GROUPS', () => {
    expect(typeof AlertCounts.get).toBe('function');
    expect(typeof AlertCounts.count).toBe('function');
    expect(typeof AlertCounts.sum).toBe('function');
    expect(AlertCounts.GROUPS.settings).toEqual(['integrations', 'wallet']);
  });

  it('reports zero counts with empty state', () => {
    expect(AlertCounts.get()).toEqual({ integrations: 0, wallet: 0 });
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
    it('is 0 for someone who never bought tokens', () => {
      expect(AlertCounts.count('wallet')).toBe(0);
      State.set('token_balance', { pools: { standard: { allowance: 0, used: 0, purchased: 0 } } });
      expect(AlertCounts.count('wallet')).toBe(0);
    });

    it('flags a bought balance running low, and not a healthy one', () => {
      State.set('token_balance', { lifetime_purchased: 1100, pools: { standard: { allowance: 0, used: 0, purchased: 30 } } });
      expect(AlertCounts.count('wallet')).toBe(1);
      State.set('token_balance', { lifetime_purchased: 1100, pools: { standard: { allowance: 0, used: 0, purchased: 600 } } });
      expect(AlertCounts.count('wallet')).toBe(0);
    });

    it('flags an emptied balance', () => {
      State.set('token_balance', { lifetime_purchased: 400, pools: { standard: { allowance: 0, used: 0, purchased: 0 } } });
      expect(AlertCounts.count('wallet')).toBe(1);
    });
  });

  describe('sum', () => {
    it('aggregates the settings group', () => {
      State.set('mcp_connections', [{ status: 'error' }, { status: 'error' }]);
      State.set('token_balance', { lifetime_purchased: 400, pools: { standard: { allowance: 0, used: 0, purchased: 10 } } });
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
