import { describe, it, expect, beforeEach, vi, onTestFinished } from 'vitest';

// AuditLog is loaded globally by setup.js

describe('AuditLog', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('should start with no entries', () => {
    const entries = AuditLog.getEntries();
    expect(entries).toHaveLength(0);
  });

  it('should log an entry', () => {
    AuditLog.log('navigation', { path: '/', description: 'Navigated to Home' });
    const entries = AuditLog.getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].action).toBe('navigation');
    expect(entries[0].details.path).toBe('/');
  });

  it('should log multiple entries', () => {
    AuditLog.log('navigation', { path: '/' });
    AuditLog.log('agent', { name: 'Nova' });
    AuditLog.log('mission', { title: 'Test Mission' });
    expect(AuditLog.getEntries()).toHaveLength(3);
  });

  it('should return entries in reverse chronological order', () => {
    AuditLog.log('navigation', { description: 'first' });
    AuditLog.log('agent', { description: 'second' });
    const entries = AuditLog.getEntries();
    expect(entries[0].details.description).toBe('second');
    expect(entries[1].details.description).toBe('first');
  });

  it('should filter by action category', () => {
    AuditLog.log('navigation', { path: '/' });
    AuditLog.log('agent', { name: 'Nova' });
    AuditLog.log('navigation', { path: '/agents' });
    const navEntries = AuditLog.getEntries({ action: 'navigation' });
    expect(navEntries).toHaveLength(2);
    const agentEntries = AuditLog.getEntries({ action: 'agent' });
    expect(agentEntries).toHaveLength(1);
  });

  it('should filter by search term', () => {
    AuditLog.log('agent', { description: 'Created agent Nova' });
    AuditLog.log('agent', { description: 'Created agent Atlas' });
    const results = AuditLog.getEntries({ search: 'Nova' });
    expect(results).toHaveLength(1);
    expect(results[0].details.description).toContain('Nova');
  });

  it('should respect limit parameter', () => {
    for (let i = 0; i < 10; i++) {
      AuditLog.log('navigation', { description: `Entry ${i}` });
    }
    const limited = AuditLog.getEntries({ limit: 5 });
    expect(limited).toHaveLength(5);
  });

  it('should enforce max 500 entries (FIFO)', () => {
    for (let i = 0; i < 510; i++) {
      AuditLog.log('navigation', { description: `Entry ${i}` });
    }
    const all = AuditLog.getEntries();
    expect(all.length).toBeLessThanOrEqual(500);
  });

  it('should clear all entries', () => {
    AuditLog.log('navigation', { path: '/' });
    AuditLog.log('agent', { name: 'test' });
    AuditLog.clearEntries();
    expect(AuditLog.getEntries()).toHaveLength(0);
  });

  it('should count entries correctly', () => {
    AuditLog.log('navigation', { path: '/' });
    AuditLog.log('agent', { name: 'test' });
    expect(AuditLog.count()).toBe(2);
  });

  it('should include timestamp and id on entries', () => {
    AuditLog.log('system', { description: 'Test' });
    const entries = AuditLog.getEntries();
    expect(entries[0]).toHaveProperty('id');
    expect(entries[0]).toHaveProperty('timestamp');
    expect(new Date(entries[0].timestamp).getTime()).toBeGreaterThan(0);
  });

  it('keeps the pages opened on the device, and sends a sign-in to the account', () => {
    const sent = [];
    vi.stubGlobal('SB', { isReady: () => true, db: () => ({ create: async (row) => { sent.push(row); } }) });
    State.set('user', { id: 'u1' });
    onTestFinished(() => { vi.unstubAllGlobals(); State.set('user', null); });
    AuditLog.log('navigation', { path: '/usage', description: 'Navigated to Usage' });
    AuditLog.log('auth', { description: 'Signed in' });
    expect(AuditLog.count()).toBe(2);
    expect(sent.map(r => [r.user_id, r.type, r.description])).toEqual([['u1', 'auth', 'Signed in']]);
  });

  it('goes without a line when the storage is full, and never throws', () => {
    AuditLog.log('navigation', { path: '/' });
    const real = localStorage.setItem;
    localStorage.setItem = () => { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; };
    try { expect(() => AuditLog.log('navigation', { path: '/billing' })).not.toThrow(); } finally { localStorage.setItem = real; }
    expect(AuditLog.getEntries()).toHaveLength(1);
  });

  // "null" parses, and has nowhere to add a line: every page is written
  // down before it is drawn, so the app was an empty page for good.
  it('starts again when what was kept is not a list', () => {
    for (const bad of ['null', '{}', '5', '"x"', '{cut off']) {
      localStorage.setItem(Utils.KEYS.auditLog, bad);
      expect(AuditLog.getEntries()).toEqual([]);
      expect(() => AuditLog.log('navigation', { path: '/' })).not.toThrow();
      expect(AuditLog.count()).toBe(1);
    }
  });

  it('leaves out what is no entry', () => {
    AuditLog.log('navigation', { path: '/usage' });
    localStorage.setItem(Utils.KEYS.auditLog, JSON.stringify([null, { action: 'navigation' }, ...JSON.parse(localStorage.getItem(Utils.KEYS.auditLog))]));
    expect(AuditLog.getEntries({ action: 'navigation', search: 'usage' })).toHaveLength(1);
  });
});
