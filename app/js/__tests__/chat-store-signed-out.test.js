/**
 * Chats made signed out (lib/chat-store.js): at sign-in they join the
 * account that signed in, instead of staying behind in the guest's record
 * where the account never sees them. Pinned:
 *   - the guest's projects, chats and messages join the account's list,
 *     and the guest's record goes, so a second account doesn't get them,
 *   - a chat or project the account already has (same id) stays the account's,
 *   - the guest's messages with the conductor join the account's conversation,
 *   - it happens even when a view read the account's record first,
 *   - with storage full, the guest's record stays for a later sign-in,
 *   - their files follow (FileStore.takeSignedOut),
 *   - with sync on, the moved chats go up as new chats do (ChatSync).
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/chat-sync.js');

const GUEST = 'nice-chats-guest';
const stored = (key) => JSON.parse(localStorage.getItem(key) || 'null');

// Signed out, the page loads, and chats are made.
function signedOutChats() {
  State.set('user', null);
  ChatStore.init();
  const p = ChatStore.createProject('Trip');
  const a = ChatStore.createChat({ projectId: p.id });
  ChatStore.addMessage(a.id, { role: 'user', text: 'Plan a week in Lisbon' });
  ChatStore.addMessage(a.id, { role: 'assistant', text: 'Day one…' });
  const b = ChatStore.createChat();
  ChatStore.addMessage(b.id, { role: 'user', text: 'Loose one' });
  return { p, a, b };
}

beforeEach(() => {
  localStorage.clear();
  ChatStore._reset();
  ChatSync._reset();
  delete globalThis.FileStore;
  delete globalThis.SB;
});

describe('ChatStore: chats made signed out', () => {
  it('keeps the guest claim until app storage transfers, and retries only for the claiming account', async () => {
    const { a } = signedOutChats();
    const reply = ChatStore.addMessage(a.id, { role: 'assistant', text: 'App' });
    const files = { 'schema.sql': 'CREATE TABLE notes(title TEXT)' };
    ChatStore.updateMessage(a.id, reply.id, { appBuild: { passed: true, files } });
    const source = ChatStore.appStorageScope(a.id, reply.id);
    const target = JSON.stringify(['u1', a.id, reply.id]);
    const move = vi.fn().mockRejectedValueOnce(new Error('offline storage blocked')).mockResolvedValue(undefined);
    vi.stubGlobal('AppData', { key: async (_, __, scope) => scope, move });
    try {
      State.set('user', { id: 'u1' });
      await ChatStore.pending();
      expect(move).toHaveBeenCalledWith(source, target);
      expect(Utils.guestOwner(GUEST)).toBe('u1');
      expect(() => ChatStore.appStorageScope(a.id, reply.id)).toThrow(/reload/);
      State.set('user', { id: 'u2' });
      expect(ChatStore.chat(a.id)).toBeNull();
      State.set('user', { id: 'u1' });
      await ChatStore.pending();
      expect(move.mock.calls).toEqual([[source, target], [source, target]]);
      expect(ChatStore.appStorageScope(a.id, reply.id)).toBe(target);
      expect(localStorage.getItem(GUEST)).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('moves them into the account that signs in, and clears the guest copy', () => {
    const { p, a, b } = signedOutChats();
    State.set('user', { id: 'u1' });
    expect(ChatStore.projects().map(x => x.id)).toEqual([p.id]);
    expect(ChatStore.chats().map(c => c.id).sort()).toEqual([a.id, b.id].sort());
    expect(ChatStore.chats(p.id).map(c => c.id)).toEqual([a.id]);
    expect(ChatStore.messages(a.id).map(m => m.text)).toEqual(['Plan a week in Lisbon', 'Day one…']);
    // Saved under the account, gone from the guest.
    expect(stored('nice-chats-u1').chats.map(c => c.id).sort()).toEqual([a.id, b.id].sort());
    expect(localStorage.getItem(GUEST)).toBeNull();
    // Signed out again, and a second account signs in: it gets none of them.
    State.set('user', null);
    expect(ChatStore.chats()).toEqual([]);
    State.set('user', { id: 'u2' });
    expect(ChatStore.chats()).toEqual([]);
    expect(ChatStore.projects()).toEqual([]);
    // The first account still has them.
    State.set('user', { id: 'u1' });
    expect(ChatStore.chats()).toHaveLength(2);
  });

  it('adds them to the chats the account already has, keeping the account\'s copy of the same id', () => {
    State.set('user', { id: 'u1' });
    ChatStore.init();
    const mine = ChatStore.createChat({ title: 'Account chat' });
    ChatStore.addMessage(mine.id, { role: 'user', text: 'account text' });
    const accountRecord = stored('nice-chats-u1');
    // A guest record holding a new chat and one with the account chat's id.
    localStorage.setItem(GUEST, JSON.stringify({
      v: 1, projects: [],
      chats: [
        { id: 'g1', project_id: null, title: 'Guest chat', model: null, created_at: '2026-12-20T10:00:00Z', updated_at: '2026-12-20T10:00:00Z' },
        { id: mine.id, project_id: null, title: 'Same id, guest', model: null, created_at: '2026-12-20T10:00:00Z', updated_at: '2026-12-20T10:00:00Z' },
      ],
      messages: { g1: [{ id: 'm1', role: 'user', text: 'guest text', created_at: '2026-12-20T10:00:00Z' }], [mine.id]: [{ id: 'm2', role: 'user', text: 'overwrite?' }] },
    }));
    State.set('user', null);
    State.set('user', { id: 'u1' });
    expect(ChatStore.chat('g1').title).toBe('Guest chat');
    expect(ChatStore.messages('g1').map(m => m.text)).toEqual(['guest text']);
    expect(ChatStore.chat(mine.id).title).toBe('Account chat');
    expect(ChatStore.messages(mine.id).map(m => m.text)).toEqual(['account text']);
    expect(stored('nice-chats-u1').chats).toHaveLength(accountRecord.chats.length + 1);
    expect(localStorage.getItem(GUEST)).toBeNull();
  });

  it('puts the guest\'s talk with the conductor into the account\'s one conversation', () => {
    State.set('user', { id: 'u1' });
    ChatStore.init();
    const own = ChatStore.conductorChat(true);
    ChatStore.addMessage(own.id, { role: 'user', text: 'earlier, signed in' });
    State.set('user', null);
    const guestOwn = ChatStore.conductorChat(true);
    ChatStore.addMessage(guestOwn.id, { role: 'user', text: 'signed out' });
    State.set('user', { id: 'u1' });
    expect(ChatStore.chats()).toEqual([]);
    expect(stored('nice-chats-u1').chats.filter(c => c.conductor)).toHaveLength(1);
    expect(ChatStore.conductorChat().id).toBe(own.id);
    expect(ChatStore.messages(own.id).map(m => m.text)).toEqual(['earlier, signed in', 'signed out']);
  });

  it('leaves the account\'s messages in their order, though one is from a device with a slow clock', () => {
    State.set('user', { id: 'u1' });
    ChatStore.init();
    const own = ChatStore.conductorChat(true);
    const say = (id, text, min) => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-10T09:00:00Z') + min * 60000 });
      ChatStore.addMessage(id, { role: 'user', text });
      vi.useRealTimers();
    };
    say(own.id, '1 computer', 10); say(own.id, '2 phone', 1); say(own.id, '3 computer', 12);
    State.set('user', null);
    const guest = ChatStore.conductorChat(true);
    say(guest.id, 'signed out', 11); say(guest.id, 'and again', 20);
    State.set('user', { id: 'u1' });
    expect(ChatStore.messages(own.id).map(m => m.text)).toEqual(['1 computer', '2 phone', 'signed out', '3 computer', 'and again']);
  });

  it('moves them even when a view read the account\'s record before the store heard of the sign-in', () => {
    State.set('user', null);
    // A view listening before the store: it draws the account's chats first.
    let seen = null;
    State.on('user', (u) => { if (u) seen = ChatStore.chats().length; });
    const { a } = signedOutChats();
    State.set('user', { id: 'u1' });
    expect(seen).toBe(0);
    expect(ChatStore.chat(a.id)).toBeTruthy();
    expect(localStorage.getItem(GUEST)).toBeNull();
    // The same account again (a refreshed user object) changes nothing more.
    State.set('user', { id: 'u1', is_admin: false });
    expect(ChatStore.chats()).toHaveLength(2);
  });

  it('gives the account the conductor\'s name and voice chosen signed out, only when it has none', () => {
    State.set('user', null);
    ChatStore.init();
    ChatStore.setConductorName('Jarvis');
    ChatStore.setConductorVoice('Ava', 'nice');
    ChatStore.setConductorVoice('Leo', 'hal');
    State.set('user', { id: 'u1' });
    expect(ChatStore.conductorName()).toBe('Jarvis');
    expect(ChatStore.conductorVoice('nice')).toBe('Ava');
    expect(ChatStore.conductorVoice('hal')).toBe('Leo');
    expect(stored('nice-chats-u1').conductor_name).toBe('Jarvis');
    expect(localStorage.getItem(GUEST)).toBeNull();
    // An account that chose its own keeps them.
    State.set('user', null);
    ChatStore.setConductorName('Friday');
    ChatStore.setConductorVoice('Zoe', 'hal');
    State.set('user', { id: 'u1' });
    expect(ChatStore.conductorName()).toBe('Jarvis');
    expect(ChatStore.conductorVoice('hal')).toBe('Leo');
    expect(localStorage.getItem(GUEST)).toBeNull();
    // A second account gets none of the first guest's choices.
    State.set('user', { id: 'u2' });
    expect(ChatStore.conductorName()).toBe('');
    expect(ChatStore.conductorVoice('nice')).toBe('');
  });

  it('keeps the guest copy while the account\'s record cannot be saved (storage full)', () => {
    const { a } = signedOutChats();
    const real = localStorage.setItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => {
      if (k === 'nice-chats-u1') throw new Error('QuotaExceededError');
      return real(k, v);
    });
    try {
      State.set('user', { id: 'u1' });
      // Shown for this visit, and the guest's record is still there.
      expect(ChatStore.chat(a.id)).toBeTruthy();
      expect(stored(GUEST).chats.map(c => c.id)).toContain(a.id);
    } finally { spy.mockRestore(); }
    // A later sign-in, with room again, moves them and clears the guest's.
    ChatStore._reset();
    State.set('user', null);
    State.set('user', { id: 'u1' });
    expect(stored('nice-chats-u1').chats.map(c => c.id)).toContain(a.id);
    expect(localStorage.getItem(GUEST)).toBeNull();
  });

  it('keeps a pending guest transfer with the same account across restart', () => {
    const { a } = signedOutChats();
    const draft = Utils.KEYS.chatUnsent(null);
    localStorage.setItem(draft, JSON.stringify({ 'home:': { text: 'Draft', at: 2 } }));
    const set = localStorage.setItem;
    try {
      localStorage.setItem = (k, v) => {
        if ([Utils.KEYS.chats('first'), Utils.KEYS.chatUnsent('first')].includes(k)) throw new Error('Full');
        set(k, v);
      };
      State.set('user', { id: 'first' });
    } finally { localStorage.setItem = set; }
    ChatStore._reset();
    State.set('user', null);
    expect(ChatStore.chats()).toEqual([]);
    State.set('user', { id: 'second' });
    expect(ChatStore.chat(a.id)).toBeFalsy();
    expect(localStorage.getItem(Utils.KEYS.chatUnsent('second'))).toBeNull();
    State.set('user', { id: 'first' });
    expect(ChatStore.chat(a.id)).toBeTruthy();
    expect(stored(Utils.KEYS.chatUnsent('first'))['home:'].text).toBe('Draft');
    expect(localStorage.getItem(GUEST)).toBeNull();
    expect(localStorage.getItem(draft)).toBeNull();
  });

  it('asks FileStore to move their files, and leaves it be when nothing was signed out', () => {
    globalThis.FileStore = { takeSignedOut: vi.fn(async () => []) };
    State.set('user', { id: 'u1' });
    ChatStore.init();
    expect(globalThis.FileStore.takeSignedOut).not.toHaveBeenCalled();
    signedOutChats();
    State.set('user', { id: 'u1' });
    expect(globalThis.FileStore.takeSignedOut).toHaveBeenCalledTimes(1);
  });

  it('moves the guest\'s chats on a page load that is already signed in', () => {
    const { a } = signedOutChats();
    ChatStore._reset();
    State.set('user', { id: 'u1' });
    ChatStore.init();
    expect(ChatStore.chat(a.id)).toBeTruthy();
    expect(localStorage.getItem(GUEST)).toBeNull();
  });

  it('with sync on, sends the moved chats to the account as new chats', async () => {
    // The account syncs on this device; the table takes what is sent.
    const sent = [];
    const api = {
      select: () => api, order: () => api, limit: () => api, gte: () => api, gt: () => api,
      then: (ok, bad) => Promise.resolve({ data: [], error: null }).then(ok, bad),
      upsert: (list) => ({ select: async () => { sent.push(...list); return { data: list.map(r => ({ kind: r.kind, item_id: r.item_id, updated_at: '2026-12-20T12:00:00Z' })), error: null }; } }),
    };
    globalThis.SB = { client: { from: () => api }, isOnline: () => true };
    localStorage.setItem(Utils.KEYS.chatSync('u1'), JSON.stringify({ pulled: null, items: {}, on: true }));
    const { p, a, b } = signedOutChats();
    State.set('user', { id: 'u1' });
    await ChatSync.sync();
    const ids = sent.map(r => r.kind + ':' + r.item_id);
    expect(ids).toEqual(expect.arrayContaining(['project:' + p.id, 'chat:' + a.id, 'chat:' + b.id]));
    expect(sent.every(r => r.user_id === 'u1')).toBe(true);
  });
});
