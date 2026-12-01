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
    expect(AlertCounts.GROUPS.settings).toEqual(['integrations', 'wallet', 'security']);
  });

  it('reports zero counts with empty state', () => {
    expect(AlertCounts.get()).toEqual({ integrations: 0, wallet: 0, security: 0 });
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

  describe('security', () => {
    it('projects the stashed open-checklist count, defaults to 0', () => {
      expect(AlertCounts.count('security')).toBe(0);
      State.set('compliance_open', 4);
      expect(AlertCounts.count('security')).toBe(4);
    });
  });

  describe('wallet', () => {
    it('is 0 with no pools (free tier)', () => {
      expect(AlertCounts.count('wallet')).toBe(0);
      State.set('token_balance', { pools: {} });
      expect(AlertCounts.count('wallet')).toBe(0);
    });

    it('ignores a full pool and flags a depleted one', () => {
      State.set('token_balance', { pools: {
        standard: { allowance: 1000, used: 0,   purchased: 0 },  // full → ok
        claude:   { allowance: 500,  used: 480, purchased: 0 },  // 20 left (<10%) → low
      } });
      expect(AlertCounts.count('wallet')).toBe(1);
    });

    it('counts purchased top-ups toward remaining', () => {
      State.set('token_balance', { pools: {
        standard: { allowance: 1000, used: 1000, purchased: 500 },  // 500 left → ok
        premium:  { allowance: 500,  used: 500,  purchased: 10 },   // 10 left → low
      } });
      expect(AlertCounts.count('wallet')).toBe(1);
    });

    it('ignores a pool with no monthly allowance', () => {
      State.set('token_balance', { pools: {
        legacy: { allowance: 0, used: 0, purchased: 0 },
      } });
      expect(AlertCounts.count('wallet')).toBe(0);
    });
  });

  describe('sum', () => {
    it('aggregates the settings group', () => {
      State.set('mcp_connections', [{ status: 'error' }]);
      State.set('compliance_open', 5);
      // integrations 1 + wallet 0 + security 5
      expect(AlertCounts.sum('settings')).toBe(6);
    });

    it('accepts an explicit key list', () => {
      State.set('mcp_connections', [{ status: 'error' }]);
      State.set('compliance_open', 2);
      expect(AlertCounts.sum(['integrations'])).toBe(1);
      expect(AlertCounts.sum(['security', 'wallet'])).toBe(2);
    });
  });

  it('count() returns 0 for an unknown key', () => {
    expect(AlertCounts.count('nope')).toBe(0);
  });
});
