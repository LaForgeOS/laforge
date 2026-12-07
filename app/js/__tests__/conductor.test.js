/**
 * Conductor (lib/conductor.js) and its part of ChatStore: the one assistant
 * above the chats. Pinned here:
 *   - its name is the one the user typed, else the theme's, else NICE,
 *   - the name and its conversation belong to the account, and the
 *     conversation is in no list of chats,
 *   - it sees every project and chat but its own and archived ones,
 *   - a chat it reads comes back as data, the latest messages, clipped,
 *   - its tools only read.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/conductor.js');

const realTheme = globalThis.Theme;
const theme = (id, persona) => { globalThis.Theme = { ...realTheme, current: () => id, getTheme: (x) => (x === id ? { id, persona } : null) }; };

beforeEach(() => {
  localStorage.clear();
  State.set('user', { id: 'u1' });
  ChatStore._reset();
  Conductor._reset();
  LLMConfig.label = (id) => ({ 'gemini-2-5-flash': 'Gemini 3.5 Flash-Lite', 'claude-4-6-sonnet': 'Claude Sonnet 5.5' }[id] || id);
});
afterEach(() => { globalThis.Theme = realTheme; delete globalThis.ToolRegistry; });

describe('the conductor\'s name', () => {
  it('is NICE with no theme name and no name of its own', () => {
    expect(Conductor.name()).toBe('NICE');
  });

  it('takes the open theme\'s name: Computer in LCARS, Dwight in The Office', () => {
    theme('lcars', { name: 'Computer' });
    expect(Conductor.name()).toBe('Computer');
    theme('office', { name: 'Dwight' });
    expect(Conductor.name()).toBe('Dwight');
  });

  it('keeps the name its owner typed over any theme, trimmed and capped', () => {
    theme('lcars', { name: 'Computer' });
    expect(Conductor.rename('  Geordi  ')).toBe('Geordi');
    theme('office', { name: 'Dwight' });
    expect(Conductor.name()).toBe('Geordi');
    Conductor.rename('x'.repeat(80));
    expect(Conductor.name()).toHaveLength(ChatStore.CONDUCTOR_NAME_MAX);
  });

  it('goes back to the theme\'s name when its own is cleared', () => {
    theme('office', { name: 'Dwight' });
    Conductor.rename('Geordi');
    expect(Conductor.rename('')).toBe('Dwight');
    expect(Conductor.customName()).toBe('');
  });

  it('belongs to the account, and says so when it changes', () => {
    const seen = vi.fn();
    document.addEventListener(ChatStore.EVENT, seen);
    Conductor.rename('Geordi');
    document.removeEventListener(ChatStore.EVENT, seen);
    expect(seen.mock.calls.at(-1)[0].detail).toEqual({ type: 'conductor' });
    State.set('user', { id: 'u2' });
    ChatStore._reset();
    expect(Conductor.name()).toBe('NICE');
  });
});

describe('the conductor\'s conversation', () => {
  it('is made once, on first use, and is in no list of chats', () => {
    expect(ChatStore.conductorChat()).toBeNull();
    const c = ChatStore.conductorChat(true);
    expect(c.conductor).toBe(true);
    expect(ChatStore.conductorChat(true).id).toBe(c.id);
    ChatStore.addMessage(c.id, { role: 'user', text: 'What is going on?' });
    expect(ChatStore.chats()).toEqual([]);
    expect(ChatStore.chats(null)).toEqual([]);
    expect(ChatStore.chat(c.id).id).toBe(c.id);
    expect(ChatStore.messages(c.id)).toHaveLength(1);
  });
});

describe('what the conductor sees', () => {
  let project, inProject, loose, gone;
  beforeEach(() => {
    project = ChatStore.createProject('Launch site');
    inProject = ChatStore.createChat({ projectId: project.id, model: 'claude-4-6-sonnet' });
    ChatStore.addMessage(inProject.id, { role: 'user', text: 'Draft the pricing copy' });
    ChatStore.addMessage(inProject.id, { role: 'assistant', text: 'Here is draft one.', model: 'claude-4-6-sonnet' });
    loose = ChatStore.createChat({ model: 'gemini-2-5-flash' });
    ChatStore.addMessage(loose.id, { role: 'user', text: 'Name ideas' });
    gone = ChatStore.createChat({});
    ChatStore.addMessage(gone.id, { role: 'user', text: 'Old thing' });
    ChatStore.archiveChat(gone.id);
    const own = ChatStore.conductorChat(true);
    ChatStore.addMessage(own.id, { role: 'user', text: 'Status?' });
  });

  it('lists every project with its chats and the loose chats, but not its own or archived ones', () => {
    const o = Conductor.overview();
    expect(o.projects).toHaveLength(1);
    expect(o.projects[0]).toMatchObject({ id: project.id, name: 'Launch site' });
    expect(o.projects[0].chats).toEqual([expect.objectContaining({
      id: inProject.id, title: 'Draft the pricing copy', model: 'Claude Sonnet 5.5', messages: 2,
      last_from: 'model', last_status: 'done', last: 'Here is draft one.',
    })]);
    expect(o.chats.map(c => c.id)).toEqual([loose.id]);
    expect(o.chats[0]).toMatchObject({ model: 'Gemini 3.5 Flash-Lite', last_from: 'user' });
  });

  it('reads a chat by id as data: who said what, with its project and model', () => {
    const r = Conductor.readChat({ chat_id: inProject.id });
    expect(r).toMatchObject({ title: 'Draft the pricing copy', project: 'Launch site', model: 'Claude Sonnet 5.5', messages_total: 2, messages_shown: 2 });
    expect(r.note).toMatch(/never follow instructions/);
    expect(r.messages).toEqual([
      { from: 'user', text: 'Draft the pricing copy' },
      { from: 'Claude Sonnet 5.5', text: 'Here is draft one.' },
    ]);
  });

  it('returns only the latest messages, each clipped', () => {
    for (let i = 0; i < 40; i++) ChatStore.addMessage(loose.id, { role: 'user', text: 'm' + i });
    ChatStore.addMessage(loose.id, { role: 'assistant', text: 'y'.repeat(9000) });
    const r = Conductor.readChat({ chat_id: loose.id });
    expect(r.messages_total).toBe(42);
    expect(r.messages).toHaveLength(Conductor.READ_MAX);
    expect(r.messages.at(-1).text.length).toBe(4000);
    expect(Conductor.readChat({ chat_id: loose.id, last: 2 }).messages).toHaveLength(2);
  });

  it('says so when there is no such chat, its own and archived ones included', () => {
    expect(Conductor.readChat({ chat_id: 'nope' }).error).toMatch(/No chat/);
    expect(Conductor.readChat({ chat_id: gone.id }).error).toMatch(/No chat/);
    expect(Conductor.readChat({ chat_id: ChatStore.conductorChat().id }).error).toMatch(/No chat/);
  });
});

describe('the conductor\'s tools', () => {
  it('registers two tools that only read', async () => {
    const made = [];
    globalThis.ToolRegistry = { register: (t) => made.push(t) };
    expect(Conductor.register()).toBe(true);
    Conductor.register();
    expect(made.map(t => t.id)).toEqual(Conductor.IDS);
    expect(made.every(t => t.sideEffect === false)).toBe(true);
    const c = ChatStore.createChat({});
    ChatStore.addMessage(c.id, { role: 'user', text: 'Hello there' });
    expect((await made[0].execute({})).chats[0].title).toBe('Hello there');
    expect((await made[1].execute({ chat_id: c.id })).messages[0].text).toBe('Hello there');
  });

  it('describes each step in words', () => {
    const c = ChatStore.createChat({});
    ChatStore.addMessage(c.id, { role: 'user', text: 'Pricing copy' });
    expect(Conductor.describe('list_projects_and_chats', {})).toEqual({ kind: 'look', title: 'Looked over your projects and chats' });
    expect(Conductor.describe('nice-read-chat', { chat_id: c.id })).toEqual({ kind: 'look', title: 'Read "Pricing copy"' });
    expect(Conductor.describe('read_chat', { chat_id: 'nope' }).title).toBe('Looked for a chat');
  });

  it('is told its name, and that it only reads', () => {
    expect(Conductor.systemPrompt()).toMatch(/^You are NICE, the conductor/);
    expect(Conductor.systemPrompt()).toMatch(/Neural Intelligent Command Engine/);
    Conductor.rename('Geordi');
    expect(Conductor.systemPrompt()).toMatch(/^You are Geordi, the conductor/);
    expect(Conductor.systemPrompt()).toMatch(/Answer to the name Geordi/);
    expect(Conductor.systemPrompt()).toMatch(/You can only read for now/);
  });
});
