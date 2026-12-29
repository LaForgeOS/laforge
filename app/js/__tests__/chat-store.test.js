/**
 * ChatStore (lib/chat-store.js): the NICE chat app's projects, chats and
 * messages. Pinned here:
 *   - each account on the device has its own record (and guests theirs),
 *   - chats sit in a project or loose, newest first; a project goes with its chats,
 *   - a chat takes its first prompt as its title, names are trimmed and capped,
 *   - a reply left pending by a closed page reads as stopped on the next load,
 *   - a broken record starts empty instead of throwing,
 *   - every change fires the event.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-store.js');

beforeEach(() => {
  localStorage.clear();
  State.set('user', { id: 'u1' });
  ChatStore._reset();
});

describe('ChatStore', () => {
  it('uses browser randomness for new chat and tab IDs without randomUUID', () => {
    let n = 0;
    vi.stubGlobal('crypto', { getRandomValues: bytes => bytes.fill(++n) });
    sessionStorage.removeItem(Utils.KEYS.chatTab);
    try {
      const c = ChatStore.createChat();
      const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
      ChatStore.saveDraft(c.id, m.id, 'Partial');
      ChatStore._flushDrafts();
      const tab = sessionStorage.getItem(Utils.KEYS.chatTab);
      const ids = [c.id, m.id, tab];
      expect(new Set(ids).size).toBe(3);
      for (const id of ids) expect(id).toMatch(/^c(0[1-9])\1{15}$/);
      ChatStore._reset();
      ChatStore.init();
      expect(ChatStore.messages(c.id)[0]).toMatchObject({ id: m.id, text: 'Partial' });
      expect(sessionStorage.getItem(Utils.KEYS.chatTab)).toBe(tab);
    } finally {
      ChatStore._reset();
      sessionStorage.removeItem(Utils.KEYS.chatTab);
      vi.unstubAllGlobals();
    }
  });

  it('has the desktop app put each change on disk, so a crash takes no answer', () => {
    const flush = vi.fn(async () => true);
    window.NiceDesktop = { isDesktop: true, code: { flush } };
    try {
      const c = ChatStore.createChat();
      const n = flush.mock.calls.length;
      ChatStore.addMessage(c.id, { role: 'user', text: 'Hi' });
      expect(flush).toHaveBeenCalledTimes(n + 1);
    } finally { delete window.NiceDesktop; }
    // In a browser there is nobody to ask.
    expect(() => ChatStore.createChat()).not.toThrow();
  });

  it('keeps each account in its own record', () => {
    ChatStore.createProject('Mine');
    expect(JSON.parse(localStorage.getItem('nice-chats-u1')).projects).toHaveLength(1);
    State.set('user', { id: 'u2' });
    expect(ChatStore.projects()).toEqual([]);
    State.set('user', null);
    expect(ChatStore.projects()).toEqual([]);
    ChatStore.createChat();
    expect(JSON.parse(localStorage.getItem('nice-chats-guest')).chats).toHaveLength(1);
    State.set('user', { id: 'u1' });
    expect(ChatStore.projects().map(p => p.name)).toEqual(['Mine']);
  });

  it('lists a project’s chats apart from the loose ones, newest first', () => {
    const p = ChatStore.createProject('Launch');
    const a = ChatStore.createChat({ projectId: p.id });
    const b = ChatStore.createChat();
    const c = ChatStore.createChat({ projectId: p.id });
    ChatStore.addMessage(a.id, { role: 'user', text: 'later' });
    expect(ChatStore.chats(p.id).map(x => x.id)).toEqual([a.id, c.id]);
    expect(ChatStore.chats(null).map(x => x.id)).toEqual([b.id]);
    expect(ChatStore.chats()).toHaveLength(3);
  });

  it('puts a chat for a project that is gone with the loose chats', () => {
    const c = ChatStore.createChat({ projectId: 'nope' });
    expect(c.project_id).toBeNull();
  });

  it('lists a chat with the loose ones once its project was deleted on another device', () => {
    const p = ChatStore.createProject('Launch');
    const kept = ChatStore.createChat({ projectId: p.id, title: 'Changed here since' });
    const loose = ChatStore.createChat({ title: 'Loose' });
    // The other device's delete arrives (ChatSync): the project goes, and
    // the chat this device changed stays.
    ChatStore.applySync([{ kind: 'project', id: p.id, deleted: true }]);
    expect(ChatStore.projects()).toEqual([]);
    expect(ChatStore.chat(kept.id)).toBeTruthy();
    expect(ChatStore.chats(null).map(c => c.id).sort()).toEqual([kept.id, loose.id].sort());
    expect(ChatStore.chats(p.id)).toEqual([]);
    expect(ChatStore.chats().map(c => c.id)).toContain(kept.id);
    // The chat itself is as it was: if the project comes back, so does its place.
    expect(ChatStore.chat(kept.id).project_id).toBe(p.id);
    ChatStore.applySync([{ kind: 'project', id: p.id, data: p }]);
    expect(ChatStore.chats(p.id).map(c => c.id)).toEqual([kept.id]);
    expect(ChatStore.chats(null).map(c => c.id)).toEqual([loose.id]);
  });

  it('deletes a project with its chats and their messages', () => {
    const p = ChatStore.createProject('Launch');
    const a = ChatStore.createChat({ projectId: p.id });
    const b = ChatStore.createChat();
    ChatStore.addMessage(a.id, { role: 'user', text: 'hi' });
    expect(ChatStore.deleteProject(p.id)).toBe(true);
    expect(ChatStore.project(p.id)).toBeNull();
    expect(ChatStore.chat(a.id)).toBeNull();
    expect(ChatStore.messages(a.id)).toEqual([]);
    expect(ChatStore.chat(b.id)).toBeTruthy();
    expect(ChatStore.deleteProject(p.id)).toBe(false);
  });

  describe('saved app databases', () => {
    const files = { 'schema.sql': 'CREATE TABLE demo (id INTEGER)' };
    const packages = { sample: { version: '1.0.0' } };
    function reply(chat, build = {}) {
      const message = ChatStore.addMessage(chat.id, { role: 'assistant', text: 'App' });
      return ChatStore.updateMessage(chat.id, message.id, { appBuild: { passed: true, files, ...build } });
    }
    function storage() {
      const key = vi.fn(async (files, packages, scope) => scope);
      const clear = vi.fn(async () => {});
      const load = vi.fn(async () => {
        await Promise.resolve();
        vi.stubGlobal('AppData', { key, clear });
      });
      vi.stubGlobal('AppData', undefined);
      vi.stubGlobal('LazyViews', { load });
      return { key, clear, load };
    }

    it('clears only deleted projects and chats under the account that initiated deletion', async () => {
      const { key, clear, load } = storage();
      try {
        const project = ChatStore.createProject('Apps');
        const a = ChatStore.createChat({ projectId: project.id });
        const b = ChatStore.createChat({ projectId: project.id });
        const c = ChatStore.createChat();
        const one = reply(a, { packages }), two = reply(b), three = reply(c);
        expect(ChatStore.deleteProject(project.id)).toBe(true);
        State.set('user', { id: 'u2' });
        await ChatStore.pending();
        expect(load).toHaveBeenCalledWith('AppWorkbench');
        const first = JSON.stringify(['u1', a.id, one.id]);
        const second = JSON.stringify(['u1', b.id, two.id]);
        expect(key).toHaveBeenCalledWith(files, packages, first);
        expect(key).toHaveBeenCalledWith(files, {}, second);
        expect(clear.mock.calls).toEqual([[first], [second]]);
        State.set('user', { id: 'u1' });
        expect(ChatStore.deleteChat(c.id)).toBe(true);
        await ChatStore.pending();
        expect(clear).toHaveBeenLastCalledWith(JSON.stringify(['u1', c.id, three.id]));
      } finally { vi.unstubAllGlobals(); }
    });

    it('leaves archives alone and skips the workbench for chats without persistent apps', async () => {
      const { load } = storage();
      try {
        const saved = ChatStore.createChat();
        reply(saved);
        ChatStore.archiveChat(saved.id);
        const failed = ChatStore.createChat();
        reply(failed, { passed: false });
        ChatStore.deleteChat(failed.id);
        const temporary = ChatStore.createChat({ temporary: true });
        reply(temporary);
        ChatStore.deleteChat(temporary.id);
        State.set('user', null);
        const guest = ChatStore.createChat({ temporary: true });
        reply(guest);
        ChatStore.deleteChat(guest.id);
        await ChatStore.pending();
        expect(load).not.toHaveBeenCalled();
      } finally { vi.unstubAllGlobals(); }
    });

    it('keeps saved guests separate by local list and clears their database on deletion', async () => {
      const { clear } = storage();
      try {
        State.set('user', null);
        const chat = ChatStore.createChat();
        const app = reply(chat);
        const guest = ChatStore.appStorageScope(chat.id, app.id);
        expect(JSON.parse(guest)).toEqual([[null, ChatStore.born()], chat.id, app.id]);
        expect(ChatStore.appStorageScope('missing', app.id)).toBeNull();
        expect(ChatStore.appStorageScope(ChatStore.createChat({ temporary: true }).id, app.id)).toBeNull();
        ChatStore._reset();
        expect(ChatStore.appStorageScope(chat.id, app.id)).toEqual(guest);
        ChatStore.deleteChat(chat.id);
        State.set('user', { id: 'u2' });
        await ChatStore.pending();
        expect(clear.mock.calls).toEqual([[guest]]);
      } finally { vi.unstubAllGlobals(); }
    });

    it('clears removed replies, edited-away turns and chats deleted on another device', async () => {
      const { clear } = storage();
      try {
        const c = ChatStore.createChat();
        const one = reply(c), two = reply(c);
        const message = ChatStore.addMessage(c.id, { role: 'user', text: 'Build' });
        const three = reply(c);
        ChatStore.removeMessage(c.id, two.id);
        ChatStore.rewriteMessage(c.id, message.id, 'Build again');
        await ChatStore.pending();
        expect(clear.mock.calls).toEqual([two, three].map(m => [JSON.stringify(['u1', c.id, m.id])]));
        ChatStore.applySync([{ kind: 'chat', id: c.id, deleted: true }]);
        await ChatStore.pending();
        expect(clear).toHaveBeenLastCalledWith(JSON.stringify(['u1', c.id, one.id]));
      } finally { vi.unstubAllGlobals(); }
    });

    it('allows normal deletion and reports a storage failure', async () => {
      const { clear } = storage();
      try {
        clear.mockRejectedValueOnce(new Error('storage blocked'));
        const c = ChatStore.createChat();
        reply(c);
        expect(ChatStore.deleteChat(c.id)).toBe(true);
        await ChatStore.pending();
        expect(ChatStore.chat(c.id)).toBeNull();
        expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('App data may remain') }));
      } finally { vi.unstubAllGlobals(); }
    });
  });

  it('takes along what was typed in a deleted chat or project and not sent', () => {
    const p = ChatStore.createProject('Launch');
    const [a, b, c] = [p.id, null, null].map(projectId => ChatStore.createChat({ projectId }));
    // Code changed in a reply is kept by its message.
    const code = [a, b, c].map(x => `code:${ChatStore.addMessage(x.id, { role: 'assistant', text: 'Here' }).id}:0:1`);
    const places = ['home:', 'project:' + p.id, ...[a, b, c].map(x => 'chat:' + x.id), ...code];
    const key = Utils.KEYS.chatUnsent('u1');
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(places.map(at => [at, { text: 'Not sent', at: 1 }]))));
    ChatStore.deleteProject(p.id);
    ChatStore.deleteChat(b.id);
    expect(Object.keys(JSON.parse(localStorage.getItem(key)))).toEqual(['home:', 'chat:' + c.id, code[2]]);
  });

  it('titles a chat from its first prompt, trimmed and capped', () => {
    const c = ChatStore.createChat();
    ChatStore.addMessage(c.id, { role: 'user', text: '  Plan   the\nlaunch  ' + 'x'.repeat(100) });
    ChatStore.addMessage(c.id, { role: 'user', text: 'second' });
    const title = ChatStore.chat(c.id).title;
    expect(title.startsWith('Plan the launch')).toBe(true);
    expect(title).toHaveLength(ChatStore.TITLE_MAX);
  });

  it('ends a title it had to shorten at a word, with "…"', () => {
    const titled = (text) => { const c = ChatStore.createChat(); ChatStore.addMessage(c.id, { role: 'user', text }); return c.id; };
    const of = (id) => ChatStore.chat(id).title;
    expect(of(titled('Give me a three row table of the planets with their diameters and moons'))).toBe('Give me a three row table of the planets with their…');
    // One that fits is left whole, and one long word is cut where it must be.
    const full = titled('Give me a three row table of the planets, their sizes, moons');
    expect(of(full)).toBe('Give me a three row table of the planets, their sizes, moons');
    expect(of(full)).toHaveLength(ChatStore.TITLE_MAX);
    expect(of(titled('z'.repeat(80)))).toBe('z'.repeat(59) + '…');
    // A copy still says it is one.
    expect(ChatStore.forkChat(full).title).toBe('Give me a three row table of the planets, their… (fork)');
  });

  it('renames only to a real name', () => {
    const p = ChatStore.createProject('');
    expect(p.name).toBe('New project');
    ChatStore.renameProject(p.id, '   ');
    expect(ChatStore.project(p.id).name).toBe('New project');
    ChatStore.renameProject(p.id, ' Q1 "launch" ');
    expect(ChatStore.project(p.id).name).toBe('Q1 "launch"');
    const c = ChatStore.createChat();
    ChatStore.renameChat(c.id, 'Budget');
    expect(ChatStore.chat(c.id).title).toBe('Budget');
  });

  it('keeps a project\'s instructions with their line breaks, and clears them when empty', () => {
    const p = ChatStore.createProject('Roastery');
    const seen = [];
    const on = (e) => seen.push(e.detail);
    document.addEventListener(ChatStore.EVENT, on);
    ChatStore.setProjectInstructions(p.id, '  Write in UK English.  \r\n- Keep it short\n\n\n\n- No emoji  ');
    expect(ChatStore.project(p.id).instructions).toBe('Write in UK English.\n- Keep it short\n\n- No emoji');
    // The same text again changes nothing.
    ChatStore.setProjectInstructions(p.id, 'Write in UK English.\n- Keep it short\n\n- No emoji');
    expect(seen.filter(d => d.type === 'project')).toHaveLength(1);
    ChatStore.setProjectInstructions(p.id, 'x'.repeat(ChatStore.INSTRUCTIONS_MAX + 50));
    expect(ChatStore.project(p.id).instructions).toHaveLength(ChatStore.INSTRUCTIONS_MAX);
    ChatStore.setProjectInstructions(p.id, '   ');
    expect('instructions' in ChatStore.project(p.id)).toBe(false);
    expect(ChatStore.setProjectInstructions('nope', 'x')).toBeNull();
    document.removeEventListener(ChatStore.EVENT, on);
  });

  it('updates a reply in place and removes one', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', model: 'gemini-2-5-flash', status: 'pending' });
    ChatStore.updateMessage(c.id, m.id, { text: 'Done', status: null });
    expect(ChatStore.messages(c.id)[0]).toMatchObject({ text: 'Done', model: 'gemini-2-5-flash' });
    expect(ChatStore.messages(c.id)[0].status).toBeUndefined();
    expect(ChatStore.removeMessage(c.id, m.id)).toBe(true);
    expect(ChatStore.messages(c.id)).toEqual([]);
  });

  it('reads a reply a closed page left pending as stopped', () => {
    const c = ChatStore.createChat();
    ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    ChatStore._reset();
    ChatStore.init();
    expect(ChatStore.messages(c.id)[0].status).toBe('stopped');
  });

  it('keeps what a reply had streamed when the page reloads, as stopped', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    ChatStore.saveDraft(c.id, m.id, 'The first');
    ChatStore.saveDraft(c.id, m.id, 'The first paragraph');
    ChatStore._flushDrafts(); // the page is hidden
    ChatStore._reset();       // the same tab, reloaded
    ChatStore.init();
    expect(ChatStore.messages(c.id)[0]).toMatchObject({ status: 'stopped', text: 'The first paragraph' });
    expect(localStorage.getItem('nice-chat-drafts-u1')).toBeNull();
  });

  it('writes streamed text to its own small record: at once when a reply opens, then at most every half second', () => {
    vi.useFakeTimers();
    try {
      const c = ChatStore.createChat();
      const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
      const set = vi.spyOn(localStorage, 'setItem');
      ChatStore.saveDraft(c.id, m.id, '');
      expect(set.mock.calls.map(c => c[0])).toEqual(['nice-chat-drafts-u1']);
      for (let i = 1; i <= 50; i++) ChatStore.saveDraft(c.id, m.id, 'x'.repeat(i));
      expect(set).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(500);
      // Never the chats record itself.
      expect(set.mock.calls.map(c => c[0])).toEqual(['nice-chat-drafts-u1', 'nice-chat-drafts-u1']);
      expect(JSON.parse(localStorage.getItem('nice-chat-drafts-u1'))[m.id].text).toBe('x'.repeat(50));
      set.mockRestore();
    } finally { vi.useRealTimers(); }
  });

  it('drops the draft once the reply finishes, stops or fails', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    ChatStore.saveDraft(c.id, m.id, 'Half');
    ChatStore._flushDrafts();
    ChatStore.updateMessage(c.id, m.id, { status: null, text: 'Whole' });
    expect(localStorage.getItem('nice-chat-drafts-u1')).toBeNull();
    ChatStore._reset();
    ChatStore.init();
    expect(ChatStore.messages(c.id)[0]).toMatchObject({ text: 'Whole' });
    expect(ChatStore.messages(c.id)[0].status).toBeUndefined();
  });

  it("leaves a reply another tab is still streaming to that tab, then settles it once it goes quiet", () => {
    vi.useFakeTimers();
    try {
      const c = ChatStore.createChat();
      const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
      ChatStore.saveDraft(c.id, m.id, 'Streaming in the other tab');
      ChatStore._flushDrafts();
      // A new tab opens.
      sessionStorage.clear();
      ChatStore._reset();
      ChatStore.init();
      expect(ChatStore.messages(c.id)[0].status).toBe('pending');
      expect(ChatStore.messages(c.id)[0].text).toBe('');
      // The other tab never writes again (it was closed).
      vi.advanceTimersByTime(7000);
      expect(ChatStore.messages(c.id)[0]).toMatchObject({ status: 'stopped', text: 'Streaming in the other tab' });
    } finally { vi.useRealTimers(); }
  });

  it('settles a reply the last run left at once in the desktop app, which has one window', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    ChatStore.saveDraft(c.id, m.id, 'Streamed before the app quit');
    ChatStore._flushDrafts();
    // The app starts again: a new tab id, and no other tab there can be.
    sessionStorage.clear();
    window.NiceDesktop = { isDesktop: true };
    try {
      ChatStore._reset();
      ChatStore.init();
      expect(ChatStore.messages(c.id)[0]).toMatchObject({ status: 'stopped', text: 'Streamed before the app quit' });
    } finally { delete window.NiceDesktop; }
  });

  it('keeps a quiet reply in another tab open: its draft is refreshed while it thinks', () => {
    vi.useFakeTimers();
    try {
      const c = ChatStore.createChat();
      const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
      ChatStore.saveDraft(c.id, m.id, ''); // tab A opens the reply and thinks
      vi.advanceTimersByTime(10000);       // no text for 10s
      const at = JSON.parse(localStorage.getItem('nice-chat-drafts-u1'))[m.id].at;
      expect(Date.now() - at).toBeLessThan(2500);
    } finally { vi.useRealTimers(); }
  });

  it('drops the drafts of a deleted chat', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    ChatStore.saveDraft(c.id, m.id, 'Half');
    ChatStore.deleteChat(c.id);
    ChatStore._flushDrafts();
    expect(localStorage.getItem('nice-chat-drafts-u1')).toBeNull();
  });

  it('starts empty when the saved record is broken', () => {
    localStorage.setItem('nice-chats-u1', '{not json');
    expect(ChatStore.projects()).toEqual([]);
    ChatStore._reset();
    localStorage.setItem('nice-chats-u1', JSON.stringify({ v: 1, projects: 'x' }));
    expect(ChatStore.chats()).toEqual([]);
  });

  it('fires its event on every change', () => {
    const seen = vi.fn();
    document.addEventListener(ChatStore.EVENT, seen);
    const p = ChatStore.createProject('A');
    const c = ChatStore.createChat({ projectId: p.id });
    ChatStore.addMessage(c.id, { role: 'user', text: 'hi' });
    ChatStore.deleteChat(c.id);
    document.removeEventListener(ChatStore.EVENT, seen);
    expect(seen.mock.calls.map(([e]) => e.detail.type)).toEqual(['project', 'chat', 'message', 'chat']);
  });
});

describe('ChatStore web search and steps', () => {
  it('switches web search for a chat, off by default', () => {
    const c = ChatStore.createChat();
    expect(ChatStore.chat(c.id).browse).toBeUndefined();
    ChatStore.setChatBrowse(c.id, true);
    expect(ChatStore.chat(c.id).browse).toBe(true);
    ChatStore.setChatBrowse(c.id, false);
    expect(ChatStore.chat(c.id).browse).toBeUndefined();
  });

  it('keeps the chats a reply used, one entry each, with the last message asked there', () => {
    const c = ChatStore.createChat({});
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: 'ok' });
    ChatStore.updateMessage(c.id, m.id, { chats: [{ id: 'a' }, { id: 'b', asked: 'q1' }, null, { id: '' }, { id: 'a', asked: 'q2' }, { id: 'b' }] });
    expect(ChatStore.messages(c.id)[0].chats).toEqual([{ id: 'a', asked: 'q2' }, { id: 'b', asked: 'q1' }]);
    ChatStore.updateMessage(c.id, m.id, { chats: null });
    expect(ChatStore.messages(c.id)[0].chats).toBeUndefined();
  });

  it('keeps a reply\'s steps, dropping links that are not http or https', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    ChatStore.updateMessage(c.id, m.id, { steps: [{ kind: 'read', title: 'Read a', url: 'https://a.test/' }, { kind: 'read', title: 'Read b', url: 'javascript:alert(1)' }] });
    expect(ChatStore.messages(c.id)[0].steps).toEqual([{ kind: 'read', title: 'Read a', url: 'https://a.test/' }, { kind: 'read', title: 'Read b' }]);
    ChatStore.updateMessage(c.id, m.id, { steps: [] });
    expect(ChatStore.messages(c.id)[0].steps).toBeUndefined();
  });

  it('keeps the pages a message linked, http(s) only, three at most, their text cut', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'user', text: 'Read these' });
    ChatStore.updateMessage(c.id, m.id, { pages: [
      { url: 'https://a.test/', title: ' A ', text: 'x'.repeat(7000) },
      { url: 'https://b.test/', error: 'Timed out' },
      { url: 'javascript:alert(1)', title: 'bad', text: 'y' },
      { url: 'https://c.test/', title: 'C', text: 'c' }, { url: 'https://d.test/', title: 'D', text: 'd' },
    ] });
    const pages = ChatStore.messages(c.id)[0].pages;
    expect(pages.map(p => p.url)).toEqual(['https://a.test/', 'https://b.test/', 'https://c.test/']);
    expect(pages[0]).toMatchObject({ title: 'A' });
    expect(pages[0].text).toHaveLength(6000);
    expect(pages[1]).toEqual({ url: 'https://b.test/', error: 'Timed out' });
    ChatStore.updateMessage(c.id, m.id, { pages: [] });
    expect(ChatStore.messages(c.id)[0].pages).toBeUndefined();
  });

  it('drops the oldest kept page text once an account holds too much, keeping the address', () => {
    const c = ChatStore.createChat();
    const ids = [];
    for (let i = 0; i < 40; i++) {
      const m = ChatStore.addMessage(c.id, { role: 'user', text: 'm' + i });
      ids.push(m.id);
      ChatStore.updateMessage(c.id, m.id, { pages: [1, 2, 3].map(n => ({ url: 'https://s' + i + '-' + n + '.test/', title: 'T', text: 'x'.repeat(6000) })) });
    }
    const msgs = ChatStore.messages(c.id);
    const total = msgs.reduce((n, m) => n + (m.pages || []).reduce((k, p) => k + (p.text || '').length, 0), 0);
    expect(total).toBeLessThanOrEqual(600000);
    expect(msgs[0].pages[0].text).toBeUndefined();
    expect(msgs[0].pages[0].url).toBe('https://s0-1.test/');
    expect(msgs.at(-1).pages[0].text).toHaveLength(6000);
  });

  it('keeps a reply\'s search sources (http or https only), Google\'s suggestions and why it could not search', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    ChatStore.updateMessage(c.id, m.id, {
      sources: [{ url: 'https://a.test/', title: '  A  page ' }, { url: 'javascript:alert(1)', title: 'x' }, { title: 'no url' }],
      suggest: '<div>chips</div>', searchNote: 'limit',
    });
    const saved = ChatStore.messages(c.id)[0];
    expect(saved.sources).toEqual([{ url: 'https://a.test/', title: 'A page' }]);
    expect(saved.suggest).toBe('<div>chips</div>');
    expect(saved.searchNote).toBe('limit');
    ChatStore.updateMessage(c.id, m.id, { sources: [], suggest: null, searchNote: null });
    const cleared = ChatStore.messages(c.id)[0];
    expect(cleared.sources).toBeUndefined();
    expect(cleared.suggest).toBeUndefined();
    expect(cleared.searchNote).toBeUndefined();
  });
});

describe('ChatStore reply cost', () => {
  it('keeps a whole-number cost and drops a bad one', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: 'x' });
    ChatStore.updateMessage(c.id, m.id, { cost: 8 });
    expect(ChatStore.messages(c.id)[0].cost).toBe(8);
    ChatStore.updateMessage(c.id, m.id, { cost: -1 });
    expect(ChatStore.messages(c.id)[0].cost).toBeUndefined();
  });

  it('clears the cost for null, rather than calling it free', () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: 'x' });
    ChatStore.updateMessage(c.id, m.id, { cost: 4 });
    ChatStore.updateMessage(c.id, m.id, { cost: null });
    expect(ChatStore.messages(c.id)[0].cost).toBeUndefined();
    ChatStore.updateMessage(c.id, m.id, { cost: 0 });
    expect(ChatStore.messages(c.id)[0].cost).toBe(0);
  });
});

describe('ChatStore moving and forking a chat', () => {
  it('moves a chat into a project and out again, ignoring an unknown project', () => {
    const p = ChatStore.createProject('Launch');
    const c = ChatStore.createChat();
    expect(ChatStore.moveChat(c.id, p.id).project_id).toBe(p.id);
    expect(ChatStore.chats(p.id).map(x => x.id)).toEqual([c.id]);
    expect(ChatStore.moveChat(c.id, 'nope').project_id).toBe(null);
    expect(ChatStore.chats(null).map(x => x.id)).toContain(c.id);
    expect(ChatStore.moveChat('missing', p.id)).toBe(null);
  });

  it('forks a chat: same project, model and search, the finished messages and their pages', () => {
    const p = ChatStore.createProject('Launch');
    const c = ChatStore.createChat({ projectId: p.id, model: 'gpt-5-mini' });
    ChatStore.setChatBrowse(c.id, true);
    const u = ChatStore.addMessage(c.id, { role: 'user', text: 'Plan the launch' });
    ChatStore.updateMessage(c.id, u.id, { pages: [{ url: 'https://a.test/', title: 'A', text: 'long page text' }] });
    ChatStore.addMessage(c.id, { role: 'assistant', text: 'Here is a plan', model: 'gpt-5-mini' });
    ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    const f = ChatStore.forkChat(c.id);
    expect(f.id).not.toBe(c.id);
    expect(f).toMatchObject({ project_id: p.id, model: 'gpt-5-mini', title: 'Plan the launch (fork)', browse: true });
    const msgs = ChatStore.messages(f.id);
    expect(msgs.map(m => [m.role, m.text])).toEqual([['user', 'Plan the launch'], ['assistant', 'Here is a plan']]);
    expect(msgs[0].pages).toEqual([{ url: 'https://a.test/', title: 'A', text: 'long page text' }]);
    expect(new Set([...msgs, ...ChatStore.messages(c.id)].map(m => m.id)).size).toBe(5);
    expect(ChatStore.messages(c.id)[0].pages[0].text).toBe('long page text');
    expect(ChatStore.forkChat('missing')).toBe(null);
  });

  it('says which message of the fork came from which, so their files can follow', () => {
    const c = ChatStore.createChat();
    const u = ChatStore.addMessage(c.id, { role: 'user', text: 'Read this', files: [{ name: 'sales.csv' }] });
    const a = ChatStore.addMessage(c.id, { role: 'assistant', text: 'Here is a chart' });
    ChatStore.updateMessage(c.id, a.id, { images: [{ name: 'chart.png' }] });
    ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    const pairs = [];
    const f = ChatStore.forkChat(c.id, (from, to) => pairs.push([from, to]));
    const msgs = ChatStore.messages(f.id);
    // Each finished message once, in order; the one still being written not at all.
    expect(pairs).toEqual([[u.id, msgs[0].id], [a.id, msgs[1].id]]);
    expect(msgs[0].files.map(x => x.name)).toEqual(['sales.csv']);
    expect(msgs[1].images).toEqual([{ name: 'chart.png' }]);
    // Told once the fork is saved: it is there whatever the caller then does.
    expect(JSON.parse(localStorage.getItem('nice-chats-u1')).messages[f.id].map(m => m.id)).toEqual(pairs.map(x => x[1]));
  });
});

describe('ChatStore archive', () => {
  it('puts a chat away and brings it back', () => {
    const c = ChatStore.createChat({ title: 'Old' });
    const seen = vi.fn();
    document.addEventListener(ChatStore.EVENT, seen);
    expect(ChatStore.archiveChat(c.id)).toBe(true);
    expect(seen.mock.calls.at(-1)[0].detail).toMatchObject({ type: 'chat', id: c.id, archived: true });
    expect(ChatStore.chats(null)).toEqual([]);
    expect(ChatStore.chat(c.id).title).toBe('Old');
    expect(ChatStore.archived().chats.map(x => x.id)).toEqual([c.id]);
    expect(ChatStore.archiveChat(c.id, false)).toBe(true);
    expect(ChatStore.chats(null).map(x => x.id)).toEqual([c.id]);
    expect(ChatStore.archived().chats).toEqual([]);
    document.removeEventListener(ChatStore.EVENT, seen);
  });

  it('archives a project with its chats inside it', () => {
    const p = ChatStore.createProject('Side');
    const c = ChatStore.createChat({ projectId: p.id });
    ChatStore.archiveProject(p.id);
    expect(ChatStore.projects()).toEqual([]);
    expect(ChatStore.archived().projects.map(x => x.id)).toEqual([p.id]);
    expect(ChatStore.chats(p.id).map(x => x.id)).toEqual([c.id]); // still on its page
    ChatStore.archiveProject(p.id, false);
    expect(ChatStore.projects().map(x => x.id)).toEqual([p.id]);
  });

  it('deletes an archived chat for good', () => {
    const c = ChatStore.createChat({});
    ChatStore.archiveChat(c.id);
    ChatStore.deleteChat(c.id);
    expect(ChatStore.chat(c.id)).toBeNull();
    expect(ChatStore.archived().chats).toEqual([]);
  });

  it('does nothing for an unknown id or no change', () => {
    expect(ChatStore.archiveChat('nope')).toBe(false);
    const c = ChatStore.createChat({});
    expect(ChatStore.archiveChat(c.id, false)).toBe(false);
  });
});

describe('ChatStore drafts of replies that went away elsewhere', () => {
  it('stops writing a draft once its chat is deleted in another tab', () => {
    vi.useFakeTimers();
    try {
      const c = ChatStore.createChat();
      const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
      ChatStore.saveDraft(c.id, m.id, 'Half');
      // Another tab deletes the chat: the record changes under this tab.
      const data = JSON.parse(localStorage.getItem('nice-chats-u1'));
      data.chats = []; data.messages = {};
      localStorage.setItem('nice-chats-u1', JSON.stringify(data));
      window.dispatchEvent(new StorageEvent('storage', { key: 'nice-chats-u1' }));
      const set = vi.spyOn(localStorage, 'setItem');
      vi.advanceTimersByTime(10000);
      expect(set.mock.calls.filter(c => c[0] === 'nice-chat-drafts-u1')).toHaveLength(0);
      expect(localStorage.getItem('nice-chat-drafts-u1')).toBeNull();
      set.mockRestore();
    } finally { vi.useRealTimers(); }
  });

  it('stops writing the old account\'s draft after a switch, once its reply ends', () => {
    vi.useFakeTimers();
    try {
      const c = ChatStore.createChat();
      const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
      ChatStore.saveDraft(c.id, m.id, 'Half');
      State.set('user', { id: 'u2' });
      // The reply ends while the other account is in: its message isn't there.
      expect(ChatStore.updateMessage(c.id, m.id, { status: null, text: 'Whole' })).toBeNull();
      const set = vi.spyOn(localStorage, 'setItem');
      vi.advanceTimersByTime(10000);
      expect(set.mock.calls.filter(c => String(c[0]).startsWith('nice-chat-drafts-'))).toHaveLength(0);
      set.mockRestore();
    } finally { vi.useRealTimers(); State.set('user', { id: 'u1' }); }
  });
});

describe('ChatStore switching accounts mid-reply', () => {
  it("doesn't stop this tab's own reply when the account switches away and back", () => {
    const c = ChatStore.createChat();
    const m = ChatStore.addMessage(c.id, { role: 'assistant', text: '', status: 'pending' });
    ChatStore.saveDraft(c.id, m.id, 'Half');
    State.set('user', { id: 'u2' });
    State.set('user', { id: 'u1' });
    expect(ChatStore.messages(c.id)[0].status).toBe('pending');
    ChatStore.updateMessage(c.id, m.id, { status: null, text: 'Whole' });
  });

  it('keeps a project\'s text files within their count and size, one per name', () => {
    const p = ChatStore.createProject('Docs');
    expect(ChatStore.addProjectFile(p.id, { name: 'a.md', text: '  ' })).toEqual({ error: 'empty' });
    const a = ChatStore.addProjectFile(p.id, { name: 'a.md', text: 'one\r\ntwo' }).file;
    expect(a).toMatchObject({ name: 'a.md', text: 'one\ntwo' });
    // The same name again takes the old file's place.
    ChatStore.addProjectFile(p.id, { name: 'a.md', text: 'three' });
    expect(ChatStore.project(p.id).files.map(f => f.text)).toEqual(['three']);
    expect(ChatStore.addProjectFile(p.id, { name: 'big.txt', text: 'x'.repeat(ChatStore.PROJECT_FILES_CHARS) })).toEqual({ error: 'size' });
    for (let i = 1; i < ChatStore.PROJECT_FILES_MAX; i++) ChatStore.addProjectFile(p.id, { name: i + '.txt', text: 'x' });
    expect(ChatStore.addProjectFile(p.id, { name: 'more.txt', text: 'x' })).toEqual({ error: 'count' });
    expect(ChatStore.projectFilesChars(ChatStore.project(p.id))).toBe(5 + ChatStore.PROJECT_FILES_MAX - 1);
    const first = ChatStore.project(p.id).files[0];
    expect(ChatStore.removeProjectFile(p.id, first.id)).toBe(true);
    expect(ChatStore.project(p.id).files).toHaveLength(ChatStore.PROJECT_FILES_MAX - 1);
    expect(ChatStore.addProjectFile('nope', { name: 'a', text: 'b' })).toEqual({ error: 'missing' });
  });

  describe('temporary chats', () => {
    it('keeps one in memory only: not stored, listed or synced', () => {
      const kept = ChatStore.createChat();
      const t = ChatStore.createChat({ temporary: true, projectId: ChatStore.createProject('P').id });
      ChatStore.addMessage(t.id, { role: 'user', text: 'secret plan' });
      expect(t).toMatchObject({ temporary: true, project_id: null });
      expect(ChatStore.chat(t.id)).toBeTruthy();
      expect(ChatStore.messages(t.id)).toHaveLength(1);
      expect(localStorage.getItem('nice-chats-u1')).not.toContain('secret plan');
      expect(JSON.parse(localStorage.getItem('nice-chats-u1')).chats.map(c => c.id)).toEqual([kept.id]);
      expect(ChatStore.chats().map(c => c.id)).toEqual([kept.id]);
      expect(ChatStore.syncItems().map(it => it.id)).not.toContain(t.id);
      expect(ChatStore.temporaryChats().map(c => c.id)).toEqual([t.id]);
      // It can't be kept by moving, forking or archiving it.
      expect(ChatStore.moveChat(t.id, null)).toBeNull();
      expect(ChatStore.forkChat(t.id)).toBeNull();
      expect(ChatStore.archiveChat(t.id)).toBe(false);
    });

    it('stays in this tab when another tab writes, and goes on a reload or a sign-out', () => {
      const t = ChatStore.createChat({ temporary: true });
      ChatStore.addMessage(t.id, { role: 'user', text: 'hi' });
      // Another tab changes the record: this one reads it again.
      const other = JSON.parse(localStorage.getItem('nice-chats-u1'));
      other.chats.push({ id: 'x', project_id: null, title: 'From the other tab', created_at: 'a', updated_at: 'a' });
      localStorage.setItem('nice-chats-u1', JSON.stringify(other));
      ChatStore.init();
      window.dispatchEvent(new StorageEvent('storage', { key: 'nice-chats-u1' }));
      expect(ChatStore.chat('x')).toBeTruthy();
      expect(ChatStore.messages(t.id).map(m => m.text)).toEqual(['hi']);
      // Signed out and back in: gone.
      State.set('user', null);
      State.set('user', { id: 'u1' });
      expect(ChatStore.chat(t.id)).toBeNull();
      const u = ChatStore.createChat({ temporary: true });
      ChatStore._reset(); // a reload
      expect(ChatStore.chat(u.id)).toBeNull();
    });

    it('turns an empty loose chat temporary and back, and nothing else', () => {
      const c = ChatStore.createChat();
      expect(ChatStore.setChatTemporary(c.id, true)).toBe(true);
      expect(JSON.parse(localStorage.getItem('nice-chats-u1')).chats).toEqual([]);
      expect(ChatStore.setChatTemporary(c.id, false)).toBe(true);
      expect(JSON.parse(localStorage.getItem('nice-chats-u1')).chats.map(x => x.id)).toEqual([c.id]);
      ChatStore.addMessage(c.id, { role: 'user', text: 'begun' });
      expect(ChatStore.setChatTemporary(c.id, true)).toBe(false);
      const inProject = ChatStore.createChat({ projectId: ChatStore.createProject('P').id });
      expect(ChatStore.setChatTemporary(inProject.id, true)).toBe(false);
    });

    it('writes no draft of a reply on its way, and never settles it as stopped', () => {
      const t = ChatStore.createChat({ temporary: true });
      const m = ChatStore.addMessage(t.id, { role: 'assistant', text: '', status: 'pending' });
      ChatStore.saveDraft(t.id, m.id, 'Half of it');
      ChatStore._flushDrafts();
      expect(localStorage.getItem('nice-chat-drafts-u1')).toBeNull();
      ChatStore.init();
      expect(ChatStore.messages(t.id)[0].status).toBe('pending');
      ChatStore.updateMessage(t.id, m.id, { status: null, text: 'Whole' });
      expect(ChatStore.messages(t.id)[0].text).toBe('Whole');
    });
  });
});
