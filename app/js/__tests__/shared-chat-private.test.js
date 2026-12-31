/**
 * A shared chat is the rest of its own address (#/shared/<the chat>), and the
 * share box says it isn't kept on LaForge's servers. Pinned here: opening
 * one leaves none of it in the activity log or the error log, on the device
 * or on the server, and neither keeps the keys a sign-in comes back with.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (f) => readFileSync(resolve(here, '..', f), 'utf-8');
const Router = new Function(read('lib/router.js').replace(/^const Router\s*=/m, 'return'))();
const AuditLog = new Function(read('lib/audit-log.js').replace(/^const AuditLog\s*=/m, 'return'))();
const CHAT = 'zWhatTheySaidToEachOther';

describe('What a log keeps of the page\'s address', () => {
  let saved, host;
  Router.on('/shared/:data', { title: 'Shared chat', render: (el, params) => { if (params.data.endsWith('Broken')) throw new Error('no'); } });
  beforeEach(() => {
    saved = [];
    window.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('AuditLog', AuditLog);
    vi.stubGlobal('SB', { isReady: () => true, db: (table) => ({ create: (row) => { saved.push([table, row]); return Promise.resolve(); } }) });
    vi.spyOn(State, 'get').mockImplementation((k) => (k === 'user' ? { id: 'u1' } : undefined));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); host.remove(); history.replaceState(null, '', '#/'); });

  it('is the page alone for a shared chat, in both logs', () => {
    history.replaceState(null, '', '#/shared/' + CHAT);
    Router.init(host);
    expect(AuditLog.getEntries().map(e => e.details.path)).toEqual(['/shared']);
    expect(saved).toEqual([]);
    history.replaceState(null, '', '#/shared/' + CHAT + 'Broken');
    Router.refresh();
    expect(saved.map(s => s[0])).toEqual(['error_log']);
    expect(saved[0][1].url).toBe(location.origin + location.pathname + '#/shared');
    expect(JSON.stringify([saved, { ...localStorage }])).not.toContain('WhatTheySaid');
  });

  it('is the route without what follows it, and never a sign-in\'s keys', () => {
    const says = (hash) => Utils.loggedPath(hash);
    expect(says('#/project/p1')).toBe('/project/p1');
    expect(says('#/control/approve/private-ticket')).toBe('/control');
    expect(says('#/control/local-private-thread')).toBe('/control');
    expect(says('#/docs?s=voice')).toBe('/docs');
    expect(says('#/shared/' + CHAT)).toBe('/shared');
    expect(says('#access_token=secret&refresh_token=more')).toBe('/');
    expect(says('')).toBe('/');
  });

  it('holds for the app\'s own error log too', () => {
    expect(read('nice.js')).not.toMatch(/url: *location\.href/);
    expect(read('lib/router.js')).not.toMatch(/url: *location\.href/);
  });

  it('is told to no other account: the app has no list of who is here and what they read', () => {
    expect(read('nice.js')).not.toMatch(/\.track\(|presence/i);
  });
});
