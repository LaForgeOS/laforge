/**
 * CodeSessions (lib/code-sessions.js): Code's saved conversations, per
 * folder, on this computer.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/code-sessions.js');

const ROOT = '/Users/me/project';
const L = CodeSessions.limits;
const turn = (ask, answer, tools = []) => [
  { role: 'user', text: ask },
  ...tools.map(t => ({ role: 'tool', kind: 'edit', title: t, status: 'ok', detail: 'x' })),
  { role: 'assistant', text: answer, final: true },
];

beforeEach(() => { localStorage.clear(); vi.useRealTimers(); });

describe('CodeSessions', () => {
  it('saves a conversation under a new id, titled by the first thing asked', () => {
    const r = CodeSessions.save(ROOT, { thread: turn('Rename   greet to hello\nplease', 'Done.') });
    expect(r.saved).toBe(true);
    expect(r.title).toBe('Rename greet to hello please');
    const s = CodeSessions.get(ROOT, r.id);
    expect(s.thread.map(m => m.role)).toEqual(['user', 'assistant']);
    expect(CodeSessions.list(ROOT)).toEqual([{ id: r.id, title: r.title, createdAt: s.createdAt, updatedAt: s.updatedAt }]);
  });

  it('keeps the agent\'s task list with the session, as it stands at each save', () => {
    const r = CodeSessions.save(ROOT, { thread: turn('Do it', 'On it.'), tasks: [{ text: '  Read   the code ', status: 'done' }, { text: 'Rename greet', status: 'in_progress' }, { text: '', status: 'pending' }, { text: 'Odd', status: 'whatever' }, null, { text: { not: 'words' }, status: 'done' }, 'a string'] });
    expect(CodeSessions.get(ROOT, r.id).tasks).toEqual([{ text: 'Read the code', status: 'done' }, { text: 'Rename greet', status: 'in_progress' }, { text: 'Odd', status: 'pending' }]);
    // The latest session comes back with it; the list of sessions does not carry it.
    expect(CodeSessions.latest(ROOT).tasks).toHaveLength(3);
    expect(CodeSessions.list(ROOT)[0].tasks).toBeUndefined();
    // No more than the agent may keep, each cut short, and never through an emoji.
    CodeSessions.save(ROOT, { id: r.id, thread: turn('Do it', 'On it.'), tasks: [{ text: 'x'.repeat(199) + '😀😀', status: 'pending' }, ...Array.from({ length: 30 }, (_, i) => ({ text: 'T' + i + ' ' + 'x'.repeat(300), status: 'pending' }))] });
    const kept = CodeSessions.get(ROOT, r.id).tasks;
    expect(kept).toHaveLength(20);
    expect(kept[0].text).toBe('x'.repeat(199) + '😀');
    expect(kept[1].text).toHaveLength(200);
    // With no list any more none is kept, and a session saved without one has none.
    CodeSessions.save(ROOT, { id: r.id, thread: turn('Do it', 'Done.'), tasks: [] });
    expect(CodeSessions.get(ROOT, r.id).tasks).toEqual([]);
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.codeSessions)).folders[ROOT][0].tasks).toBeUndefined();
    expect(CodeSessions.get(ROOT, CodeSessions.save(ROOT, { thread: turn('Other', 'Yes.') }).id).tasks).toEqual([]);
  });

  it('cuts a long first message to a title', () => {
    const t = CodeSessions.titleFor('word '.repeat(40));
    expect(t.length).toBeLessThanOrEqual(L.TITLE_MAX);
    expect(t.endsWith('…')).toBe(true);
  });

  it('updates a session in place and keeps its title', () => {
    const a = CodeSessions.save(ROOT, { thread: turn('first', 'ok') });
    const b = CodeSessions.save(ROOT, { id: a.id, title: a.title, thread: [...turn('first', 'ok'), ...turn('second', 'ok')] });
    expect(b.id).toBe(a.id);
    expect(b.title).toBe('first');
    expect(CodeSessions.list(ROOT).length).toBe(1);
    expect(CodeSessions.get(ROOT, a.id).thread.length).toBe(4);
  });

  it('gives a session a name of the user\'s, which later saves keep, without moving it in the list', () => {
    const a = CodeSessions.save(ROOT, { thread: turn('First thing', 'Yes.') });
    const b = CodeSessions.save(ROOT, { thread: turn('Second thing', 'Yes.') });
    const before = CodeSessions.list(ROOT).map(s => [s.id, s.updatedAt]);
    expect(CodeSessions.rename(ROOT, a.id, '  The   greeting\nwork ')).toBe('The greeting work');
    expect(CodeSessions.list(ROOT).map(s => s.title)).toEqual(['Second thing', 'The greeting work']);
    expect(CodeSessions.list(ROOT).map(s => [s.id, s.updatedAt])).toEqual(before);
    // No longer than a title may be; nothing for no name, or for a session that is not there.
    expect(CodeSessions.rename(ROOT, b.id, 'y'.repeat(100))).toBe('y'.repeat(60));
    expect(CodeSessions.rename(ROOT, b.id, 'z'.repeat(59) + '😀😀')).toBe('z'.repeat(59) + '😀');
    expect(CodeSessions.rename(ROOT, b.id, 'y'.repeat(100))).toBe('y'.repeat(60));
    expect(CodeSessions.rename(ROOT, b.id, '   ')).toBeNull();
    expect(CodeSessions.rename(ROOT, 'nope', 'Name')).toBeNull();
    expect(CodeSessions.rename('/other', a.id, 'Name')).toBeNull();
    expect(CodeSessions.get(ROOT, b.id).title).toBe('y'.repeat(60));
    // The conversation going on does not put the first message back as its title.
    expect(CodeSessions.save(ROOT, { id: a.id, thread: [...turn('First thing', 'Yes.'), ...turn('More', 'Done.')] }).title).toBe('The greeting work');
    expect(CodeSessions.get(ROOT, a.id).thread).toHaveLength(4);
  });

  it('lists a folder\'s sessions newest first, and keeps folders apart', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const a = CodeSessions.save(ROOT, { thread: turn('older', 'ok') });
    vi.setSystemTime(2000);
    const b = CodeSessions.save(ROOT, { thread: turn('newer', 'ok') });
    CodeSessions.save('/Users/me/other', { thread: turn('elsewhere', 'ok') });
    expect(CodeSessions.list(ROOT).map(s => s.title)).toEqual(['newer', 'older']);
    expect(CodeSessions.latest(ROOT).id).toBe(b.id);
    vi.setSystemTime(3000);
    CodeSessions.save(ROOT, { id: a.id, thread: turn('older', 'more') });
    expect(CodeSessions.latest(ROOT).id).toBe(a.id);
    expect(CodeSessions.list('/Users/me/other').length).toBe(1);
    expect(CodeSessions.latest('/nowhere')).toBeNull();
  });

  it('keeps a step\'s title and a cut of its result, not a file it read or a screenshot', () => {
    const r = CodeSessions.save(ROOT, { thread: [
      { role: 'user', text: 'go' },
      { role: 'tool', kind: 'read', title: 'Read a.js', status: 'ok', detail: 'SECRET FILE TEXT' },
      { role: 'tool', kind: 'run', title: 'Run npm test', status: 'error', detail: 'x'.repeat(L.DETAIL_MAX + 50) },
      { role: 'tool', kind: 'look', title: 'Took a screenshot', status: 'ok', detail: 'App', image: 'data:image/jpeg;base64,AAAA' },
      { role: 'assistant', text: 'Done.', final: true },
    ] });
    const [, read, run, shot] = CodeSessions.get(ROOT, r.id).thread;
    expect(read).toEqual({ role: 'tool', title: 'Read a.js', status: 'ok', detail: '' });
    expect(run.detail.length).toBe(L.DETAIL_MAX + 2);
    expect(run.status).toBe('error');
    expect(shot.image).toBeUndefined();
    expect(localStorage.getItem(Utils.KEYS.codeSessions)).not.toContain('SECRET FILE TEXT');
    expect(localStorage.getItem(Utils.KEYS.codeSessions)).not.toContain('base64');
  });

  it('keeps a note that something failed marked as one', () => {
    const r = CodeSessions.save(ROOT, { thread: [{ role: 'user', text: 'go' }, { role: 'note', text: 'Something went wrong: offline', error: true }, { role: 'note', text: 'Stopped.' }] });
    expect(CodeSessions.get(ROOT, r.id).thread.slice(1)).toEqual([{ role: 'note', text: 'Something went wrong: offline', error: true }, { role: 'note', text: 'Stopped.' }]);
  });

  it('gives the agent back what was said and which tools each turn used', () => {
    const thread = [
      ...turn('rename it', 'Renamed.', ['Edit a.js', 'Run npm test']),
      { role: 'user', text: 'what did you do?' },
      { role: 'assistant', text: 'thinking aloud' },
      { role: 'tool', kind: 'edit', title: 'Edit c.js', status: 'denied', detail: '' },
      { role: 'note', text: 'A note for the user only', error: true },
      { role: 'assistant', text: 'I renamed it.', final: true },
    ];
    expect(CodeSessions.historyOf(thread)).toEqual([
      { role: 'user', content: 'rename it' },
      { role: 'assistant', content: 'Renamed.\n\n[LaForge note: tools used in this turn: Edit a.js; Run npm test.]' },
      { role: 'user', content: 'what did you do?' },
      { role: 'assistant', content: 'I renamed it.' },
    ]);
    const r = CodeSessions.save(ROOT, { thread });
    expect(CodeSessions.get(ROOT, r.id).history.length).toBe(4);
  });

  it('keeps a turn that never got its answer, with the tools it had used: they may have changed files', () => {
    const stopped = [
      { role: 'user', text: 'rename it' },
      { role: 'tool', kind: 'edit', title: 'Edit b.js', status: 'ok', detail: '' },
      { role: 'note', text: 'Stopped.' },
      ...turn('carry on', 'Done.'),
      { role: 'user', text: 'and the tests' },
      { role: 'tool', kind: 'run', title: 'Run npm test', status: 'ok', detail: '' },
    ];
    const h = CodeSessions.historyOf(stopped);
    expect(h.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
    expect(h[1].content).toBe('[LaForge note: this turn ended before it was answered: it was stopped, failed, or the app was closed.]\n\n[LaForge note: tools used in this turn: Edit b.js.]');
    expect(h[3].content).toBe('Done.');
    expect(h[5].content).toContain('Run npm test');
    // An answer with no words is no answer: no empty turn goes to a provider.
    const empty = CodeSessions.historyOf([{ role: 'user', text: 'hello' }, { role: 'assistant', text: '  ', final: true }]);
    expect(empty[1].content).toContain('ended before it was answered');
  });

  it('names the files of a message that was files alone, in its title and to the model', () => {
    const thread = [{ role: 'user', text: '', files: ['plan.md', 'shot.png'] }, { role: 'assistant', text: 'Read them.', final: true }];
    const r = CodeSessions.save(ROOT, { thread });
    expect(r.title).toBe('plan.md');
    // An empty turn would be refused by the provider.
    expect(CodeSessions.get(ROOT, r.id).history[0]).toEqual({ role: 'user', content: '(Attached: plan.md, shot.png)' });
  });

  it('keeps the latest messages and turns of a very long session', () => {
    const thread = [];
    for (let i = 0; i < L.MAX_THREAD; i++) thread.push(...turn('ask ' + i, 'answer ' + i));
    const r = CodeSessions.save(ROOT, { thread });
    const s = CodeSessions.get(ROOT, r.id);
    expect(s.thread.length).toBe(L.MAX_THREAD);
    expect(s.thread[s.thread.length - 1].text).toBe('answer ' + (L.MAX_THREAD - 1));
    expect(s.history.length).toBe(L.MAX_HISTORY * 2);
    expect(s.history[0].role).toBe('user');
  });

  it('keeps at most so many sessions a folder, dropping the oldest', () => {
    vi.useFakeTimers();
    for (let i = 0; i <= L.MAX_SESSIONS; i++) { vi.setSystemTime(1000 + i); CodeSessions.save(ROOT, { thread: turn('ask ' + i, 'ok') }); }
    const titles = CodeSessions.list(ROOT).map(s => s.title);
    expect(titles.length).toBe(L.MAX_SESSIONS);
    expect(titles).not.toContain('ask 0');
    expect(titles[0]).toBe('ask ' + L.MAX_SESSIONS);
  });

  it.each([['distinct', [1, 2, 3, 4, 5, 6]], ['tied', [1, 2, 2, 3, 4, 5]]])(
    'evicts in save order across folders with %s clock readings', (_, times) => {
      vi.useFakeTimers();
      const put = localStorage.setItem;
      // Make room for four small sessions across both folders.
      localStorage.setItem = (key, value) => {
        if (Object.values(JSON.parse(value).folders).flat().length > 4) throw new DOMException('Full', 'QuotaExceededError');
        put(key, value);
      };
      try {
        const dropped = times.flatMap((time, i) => {
          vi.setSystemTime(1000 + time);
          return CodeSessions.save('/f' + (i % 2), { thread: turn('Ask ' + i, 'ok') }).dropped;
        });
        expect(dropped).toEqual(['Ask 0', 'Ask 1']);
        expect(CodeSessions.list('/f0').map(s => s.title)).toEqual(['Ask 4', 'Ask 2']);
        expect(CodeSessions.list('/f1').map(s => s.title)).toEqual(['Ask 5', 'Ask 3']);
      } finally { localStorage.setItem = put; }
    },
  );

  it('says which older conversations went to make room, and that a long one lost its beginning', () => {
    for (let i = 0; i < L.MAX_SESSIONS; i++) expect(CodeSessions.save(ROOT, { thread: turn('ask ' + i, 'ok') }).dropped).toEqual([]);
    expect(CodeSessions.save(ROOT, { thread: turn('one more', 'ok') }).dropped).toEqual(['ask 0']);
    // By the size of the whole record, in another folder too.
    localStorage.clear();
    const big = (title) => ({ title, thread: Array.from({ length: 90 }, () => turn('q', 'x'.repeat(4000))).flat() });
    const dropped = [];
    for (let i = 0; i < 6; i++) dropped.push(...CodeSessions.save('/f' + (i % 2), big('Big ' + i)).dropped);
    expect(dropped.length).toBeGreaterThan(0);
    expect(dropped).toEqual(dropped.map((_, i) => 'Big ' + i));
    const left = ['/f0', '/f1'].flatMap(f => CodeSessions.list(f).map(s => s.title));
    expect(left.sort()).toEqual(['Big 0', 'Big 1', 'Big 2', 'Big 3', 'Big 4', 'Big 5'].filter(t => !dropped.includes(t)));
    // Its own beginning.
    localStorage.clear();
    const long = CodeSessions.save(ROOT, { thread: Array.from({ length: L.MAX_THREAD }, (_, i) => turn('q' + i, 'a')).flat() });
    expect(CodeSessions.get(ROOT, long.id).cut).toBe(true);
    // Saved again from what is left, it is still one that was cut.
    CodeSessions.save(ROOT, { id: long.id, thread: CodeSessions.get(ROOT, long.id).thread });
    expect(CodeSessions.get(ROOT, long.id).cut).toBe(true);
    expect(CodeSessions.get(ROOT, CodeSessions.save(ROOT, { thread: turn('short', 'ok') }).id).cut).toBeUndefined();
  });

  it('says nothing went when nothing could be written', () => {
    for (let i = 0; i < L.MAX_SESSIONS; i++) CodeSessions.save(ROOT, { thread: turn('ask ' + i, 'ok') });
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    try { expect(CodeSessions.save(ROOT, { thread: turn('one more', 'ok') })).toMatchObject({ saved: false, dropped: [] }); }
    finally { localStorage.setItem = real; }
    expect(CodeSessions.list(ROOT)).toHaveLength(L.MAX_SESSIONS);
  });

  it('removes a session, and its folder with the last one', () => {
    const a = CodeSessions.save(ROOT, { thread: turn('one', 'ok') });
    expect(CodeSessions.remove(ROOT, a.id)).toBe(true);
    expect(CodeSessions.remove(ROOT, a.id)).toBe(false);
    expect(CodeSessions.list(ROOT)).toEqual([]);
    expect(JSON.parse(localStorage.getItem(Utils.KEYS.codeSessions)).folders).toEqual({});
  });

  it('never drops the session being saved, whatever the clock says', () => {
    vi.useFakeTimers();
    vi.setSystemTime(5000);
    for (let i = 0; i < L.MAX_SESSIONS; i++) CodeSessions.save(ROOT, { thread: turn('ask ' + i, 'ok') });
    vi.setSystemTime(10);   // the clock went back
    const late = CodeSessions.save(ROOT, { thread: turn('saved with the clock behind', 'ok') });
    expect(late.saved).toBe(true);
    expect(CodeSessions.get(ROOT, late.id)).not.toBeNull();
    expect(CodeSessions.latest(ROOT).id).toBe(late.id);
    expect(CodeSessions.list(ROOT).length).toBe(L.MAX_SESSIONS);
  });

  it('trims a very long session to its share of the budget, and leaves the other sessions alone', () => {
    vi.useFakeTimers();
    const big = (tag) => Array.from({ length: 100 }, (_, i) => turn(tag + ' ask ' + i, 'x'.repeat(L.TEXT_MAX))).flat();
    vi.setSystemTime(1000);
    const small = CodeSessions.save(ROOT, { thread: turn('a small one', 'ok') });
    vi.setSystemTime(2000);
    const long = CodeSessions.save('/Users/me/other', { thread: big('long') });
    expect(long.saved).toBe(true);
    expect(CodeSessions.get(ROOT, small.id).thread.length).toBe(2);
    const kept = CodeSessions.get('/Users/me/other', long.id);
    expect(JSON.stringify(kept.thread).length).toBeLessThanOrEqual(L.SHARE);
    // Its latest messages, from a question on.
    expect(kept.thread.length).toBeGreaterThan(20);
    expect(kept.thread.length).toBeLessThan(200);
    expect(kept.thread[0].role).toBe('user');
    expect(kept.thread[kept.thread.length - 1].text).toBe('x'.repeat(L.TEXT_MAX));
    expect(kept.history[0].content).toBe(kept.thread[0].text);
  });

  it('keeps the whole record inside its budget: past each session\'s share, the oldest sessions go', () => {
    vi.useFakeTimers();
    const big = (tag) => Array.from({ length: 100 }, (_, i) => turn(tag + ' ask ' + i, 'x'.repeat(L.TEXT_MAX))).flat();
    const ids = [];
    for (let i = 0; i < 6; i++) {
      vi.setSystemTime(1000 * (i + 1));
      const r = CodeSessions.save('/Users/me/p' + i, { thread: big('s' + i) });
      expect(r.saved).toBe(true);
      ids.push(r.id);
    }
    expect(localStorage.getItem(Utils.KEYS.codeSessions).length).toBeLessThanOrEqual(L.BUDGET);
    expect(CodeSessions.get('/Users/me/p0', ids[0])).toBeNull();
    const left = ids.filter((id, i) => CodeSessions.get('/Users/me/p' + i, id));
    expect(left.length).toBeGreaterThanOrEqual(3);
    expect(left).toContain(ids[5]);
    expect(left).toContain(ids[4]);
  });

  it('trims one very long turn by its oldest steps, and does not jump to a far question', () => {
    // One question, then steps past the share, then a short last turn.
    const step = (i) => ({ role: 'tool', kind: 'run', title: 'Run step ' + i, status: 'ok', detail: 'z'.repeat(L.DETAIL_MAX) });
    const thread = [{ role: 'user', text: 'a long job' }, ...Array.from({ length: 280 }, (_, i) => step(i)), { role: 'assistant', text: 'All done.', final: true }, ...turn('thanks', 'Any time.')];
    const r = CodeSessions.save(ROOT, { thread });
    const kept = CodeSessions.get(ROOT, r.id);
    expect(JSON.stringify(kept.thread).length).toBeLessThanOrEqual(L.SHARE);
    // The long turn's last steps and its answer are still there.
    expect(kept.thread.length).toBeGreaterThan(50);
    expect(kept.thread.map(m => m.text)).toContain('All done.');
    expect(kept.thread[kept.thread.length - 1].text).toBe('Any time.');
    // The agent gets the turns that still start with their question.
    expect(kept.history).toEqual([{ role: 'user', content: 'thanks' }, { role: 'assistant', content: 'Any time.' }]);
  });

  it('cuts an only session that storage has no room for down to its latest messages', () => {
    const real = localStorage.setItem;
    localStorage.setItem = (k, v) => { if (String(v).length > 3000) throw new Error('QuotaExceededError'); real.call(localStorage, k, v); };
    try {
      const thread = Array.from({ length: 40 }, (_, i) => turn('ask ' + i, 'y'.repeat(200))).flat();
      const r = CodeSessions.save(ROOT, { thread });
      expect(r.saved).toBe(true);
      const kept = CodeSessions.get(ROOT, r.id);
      expect(kept.thread.length).toBeLessThan(80);
      expect(kept.thread[0].role).toBe('user');
      expect(kept.thread[kept.thread.length - 2].text).toBe('ask 39');
    } finally { localStorage.setItem = real; }
  });

  it('keeps a folder\'s draft as typed, and lets go of one with no words or too long to keep whole', () => {
    expect(CodeSessions.draft(ROOT)).toBe('');
    CodeSessions.keepDraft(ROOT, '\n  half typed ');
    CodeSessions.keepDraft('/Users/me/other', 'another');
    expect(CodeSessions.draft(ROOT)).toBe('\n  half typed ');
    expect(CodeSessions.draft('/Users/me/other')).toBe('another');
    CodeSessions.keepDraft(ROOT, 'x'.repeat(L.DRAFT_MAX + 1));
    expect(CodeSessions.draft(ROOT)).toBe('');
    CodeSessions.keepDraft('/Users/me/other', '  \n');
    expect(CodeSessions.draft('/Users/me/other')).toBe('');
    expect(localStorage.getItem(Utils.KEYS.codeDrafts)).toBeNull();
    // Apart from the sessions: a draft is no session, and writes none.
    CodeSessions.keepDraft(ROOT, 'again');
    expect(CodeSessions.list(ROOT)).toEqual([]);
    expect(localStorage.getItem(Utils.KEYS.codeSessions)).toBeNull();
  });

  it('writes a draft only when it changed, and keeps the folders typed in last', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    CodeSessions.keepDraft(ROOT, 'first');
    const set = vi.spyOn(Storage.prototype, 'setItem');
    CodeSessions.keepDraft(ROOT, 'first');
    CodeSessions.keepDraft('/Users/me/none', '');
    expect(set).not.toHaveBeenCalled();
    set.mockRestore();
    for (let i = 0; i < L.MAX_FOLDERS; i++) { vi.setSystemTime(2000 + i); CodeSessions.keepDraft('/Users/me/p' + i, 'draft ' + i); }
    expect(CodeSessions.draft(ROOT)).toBe('');
    expect(CodeSessions.draft('/Users/me/p0')).toBe('draft 0');
    expect(CodeSessions.draft('/Users/me/p' + (L.MAX_FOLDERS - 1))).toBe('draft ' + (L.MAX_FOLDERS - 1));
  });

  it('reads no draft from a record it does not understand, and survives a full storage', () => {
    localStorage.setItem(Utils.KEYS.codeDrafts, 'not json');
    expect(CodeSessions.draft(ROOT)).toBe('');
    localStorage.setItem(Utils.KEYS.codeDrafts, JSON.stringify({ [ROOT]: null, '/a': { text: 5 }, '/b': 'text', '/c': { text: 'good' } }));
    expect(CodeSessions.draft(ROOT)).toBe('');
    expect(CodeSessions.draft('/a')).toBe('');
    expect(CodeSessions.draft('/b')).toBe('');
    expect(CodeSessions.draft('/c')).toBe('good');
    const real = localStorage.setItem;
    localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    try { expect(() => CodeSessions.keepDraft(ROOT, 'typed')).not.toThrow(); } finally { localStorage.setItem = real; }
  });

  it('reads what is well formed in a record it did not write, and no more', () => {
    localStorage.setItem(Utils.KEYS.codeSessions, JSON.stringify({ v: 1, folders: {
      [ROOT]: [{ id: 'good', title: 'Fine', updatedAt: 5, thread: [{ role: 'user', text: 'hi', files: 'not a list' }, { role: 'script', text: 'x' }, null] }, { id: 7, thread: [] }, 'junk', { id: 'no-thread' }],
      '/elsewhere': 'not a list',
    } }));
    expect(CodeSessions.list(ROOT).map(x => x.id)).toEqual(['good']);
    expect(CodeSessions.get(ROOT, 'good').thread).toEqual([{ role: 'user', text: 'hi' }]);
    expect(CodeSessions.list('/elsewhere')).toEqual([]);
    expect(CodeSessions.save(ROOT, { id: 'good', thread: turn('hi', 'ok') }).saved).toBe(true);
  });

  it('keeps sessions with the computer, whoever is signed in', () => {
    CodeSessions.save(ROOT, { thread: turn('signed out', 'ok') });
    mocks.State.set('user', { id: 'u1' });
    expect(CodeSessions.list(ROOT).map(x => x.title)).toEqual(['signed out']);
    mocks.State.set('user', null);
  });

  it('drops the oldest sessions when storage is full, and says when even one won\'t fit', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const old = CodeSessions.save(ROOT, { thread: turn('old', 'ok') });
    vi.setSystemTime(2000);
    const real = localStorage.setItem;
    let fits = (v) => v.length < 400;
    localStorage.setItem = (k, v) => { if (!fits(String(v))) throw new Error('QuotaExceededError'); real.call(localStorage, k, v); };
    try {
      const r = CodeSessions.save('/Users/me/other', { thread: turn('new', 'x'.repeat(100)) });
      expect(r.saved).toBe(true);
      expect(CodeSessions.get(ROOT, old.id)).toBeNull();
      expect(CodeSessions.list('/Users/me/other').length).toBe(1);
      fits = () => false;
      expect(CodeSessions.save('/Users/me/other', { id: r.id, thread: [...turn('new', 'more'), ...turn('and', 'more')] }).saved).toBe(false);
    } finally { localStorage.setItem = real; }
  });

  it('leaves a record from a newer build alone', () => {
    const newer = '{"v":2,"folders":{"/Users/me/project":[{"id":"x","thread":[]}]},"extra":true}';
    localStorage.setItem(Utils.KEYS.codeSessions, newer);
    expect(CodeSessions.list(ROOT)).toEqual([]);
    expect(CodeSessions.save(ROOT, { thread: turn('hi', 'ok') }).saved).toBe(false);
    expect(CodeSessions.remove(ROOT, 'x')).toBe(false);
    expect(localStorage.getItem(Utils.KEYS.codeSessions)).toBe(newer);
  });

  it('starts over from a record it does not understand', () => {
    localStorage.setItem(Utils.KEYS.codeSessions, '{"v":0,"folders":[]}');
    expect(CodeSessions.list(ROOT)).toEqual([]);
    localStorage.setItem(Utils.KEYS.codeSessions, 'not json');
    expect(CodeSessions.save(ROOT, { thread: turn('fresh', 'ok') }).saved).toBe(true);
  });
});
