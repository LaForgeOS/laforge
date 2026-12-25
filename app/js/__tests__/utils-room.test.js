/**
 * Utils and the browser's storage (lib/utils.js). Pinned: what the app can
 * do without goes one kind at a time, chats last; a little room is held
 * back while the app is open, and let go as it starts, so the sign-in can
 * be read however full the storage is; trying for room leaves nothing.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { loadModule } from './helpers/view-harness.js';

const real = localStorage.setItem;
const keys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).sort();
function full(most) {
  localStorage.setItem = function (k, v) { if (String(v).length > most) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } return real.call(localStorage, k, v); };
}
beforeEach(() => { localStorage.setItem = real; localStorage.clear(); });
afterEach(() => { localStorage.setItem = real; });

describe('Utils.makeRoom', () => {
  it('lets go of tool lists and the log first, then of a damaged copy, never of chats', () => {
    for (const k of ['nice-mcp-defs-u1-a', 'nice-mcp-defs-u1-b', Utils.KEYS.auditLog, 'nice-chats-u1', 'nice-chats-u1-damaged', 'nice-memory-u1', 'nice-auth']) localStorage.setItem(k, 'x');
    expect(Utils.makeRoom()).toBe(true);
    expect(keys()).toEqual(['nice-auth', 'nice-chats-u1', 'nice-chats-u1-damaged', 'nice-memory-u1']);
    expect(Utils.makeRoom()).toBe(true);
    expect(keys()).toEqual(['nice-auth', 'nice-chats-u1', 'nice-memory-u1']);
    expect(Utils.makeRoom()).toBe(false);
  });
});

describe('Utils.holdRoom', () => {
  it('holds a little back, less when there is less, and lets it go as the app starts', () => {
    Utils.holdRoom();
    expect(localStorage.getItem(Utils.KEYS.room)).toHaveLength(2000);
    loadModule('lib/utils.js');
    expect(localStorage.getItem(Utils.KEYS.room)).toBeNull();
    full(600);
    Utils.holdRoom();
    expect(localStorage.getItem(Utils.KEYS.room)).toHaveLength(500);
    Utils.freeRoom();
    full(10);
    Utils.holdRoom();
    expect(localStorage.getItem(Utils.KEYS.room)).toBeNull();
  });

  it('can say whether something would fit, and leaves nothing behind', () => {
    full(100);
    expect(Utils.hasRoom(50)).toBe(true);
    expect(Utils.hasRoom(500)).toBe(false);
    expect(keys()).toEqual([]);
  });
});
