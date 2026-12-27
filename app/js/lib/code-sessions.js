/* ═══════════════════════════════════════════════════════════════════
   NICE — CodeSessions
   Code's saved conversations, kept on this computer so one survives a
   reload and a folder can hold several: one record
   (Utils.KEYS.codeSessions), sessions grouped by the folder they belong
   to (its path). Like the recent folders list, they go with the computer
   and not with the LaForge account: they are about folders on its disk,
   and Code works signed out too, on the user's own keys. Chats without
   a folder use a separate chat: key per account (or guest).

   A session is { id, title, createdAt, updatedAt, thread, history, tasks,
   cut }:
     thread   what the view draws: the user's messages, the agent's text,
              notes and tool step lines. Kept small: a step keeps a cut
              of its result (none for a file read, whose text is on disk),
              and screenshots are not kept.
     history  the conversation as plain user / assistant turns, which is
              what the agent is given when the session is opened again
              (AgentExecutor.converse `history`). It knows what was said
              and which tools it used, not what the tools returned.
     tasks    the agent's task list as it stood ([{ text, status }]),
              so it is above the prompt again when the session is.
     cut      true once its oldest messages had to go.

   What is typed in a folder's prompt box and not yet sent is kept too
   (draft / keepDraft), in a small record of its own
   (Utils.KEYS.codeDrafts), so a keystroke never rewrites the sessions.

   Nothing here leaves the computer: DataIO leaves these keys out of an
   export (and of an import), since a conversation holds command output
   and the folder's path. The whole record stays under BUDGET characters,
   well inside the browser's storage quota that every other saved thing
   shares. One session takes a SHARE of it at most, so a very long one
   gives up its own oldest messages and never the other sessions; past
   that, the oldest sessions go first, and save() says which.
═══════════════════════════════════════════════════════════════════ */

const CodeSessions = (() => {
  const VERSION = 1;
  const MAX_FOLDERS = 20;
  const MAX_SESSIONS = 20;        // per folder
  const MAX_THREAD = 300;         // messages of a session kept, the latest
  const MAX_HISTORY = 60;         // turns given back to the agent, the latest
  const TEXT_MAX = 20000;         // characters of one message
  const DETAIL_MAX = 2000;        // characters of one step's result
  const TITLE_MAX = 60;
  const BUDGET = 1500000;         // characters of the whole record
  const SHARE = BUDGET / 4;       // characters of it one session may take
  const DRAFT_MAX = 50000;        // characters of a draft
  const MAX_TASKS = 20;           // tasks of a session's list kept (as many as the agent may send)
  const TASK_TEXT_MAX = 200;      // characters of one

  const _key = () => Utils.KEYS.codeSessions;

  // A record this module did not write (an older build, a hand edit) is
  // read for what is well formed in it and no more.
  function _read() {
    let data = null;
    try { data = JSON.parse(localStorage.getItem(_key()) || 'null'); } catch { data = null; }
    const out = { v: VERSION, folders: {} };
    // A record from a newer build is left as it is: nothing is read from
    // it, and nothing is written over it (_write).
    if (data && typeof data.v === 'number' && data.v > VERSION) return { ...out, newer: true };
    if (!data || data.v !== VERSION || !data.folders || typeof data.folders !== 'object' || Array.isArray(data.folders)) return out;
    for (const [root, list] of Object.entries(data.folders)) {
      const good = (Array.isArray(list) ? list : []).filter(s => s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.thread))
        .map(s => {
          const tasks = _tasks(s.tasks);
          return { id: s.id, title: _clean(s.title, TITLE_MAX) || 'New session', createdAt: Number(s.createdAt) || 0, updatedAt: Number(s.updatedAt) || 0, thread: s.thread.map(_msg).filter(Boolean), ...(tasks.length ? { tasks } : {}), ...(s.cut === true ? { cut: true } : {}) };
        });
      if (good.length) out.folders[root] = good;
    }
    return out;
  }

  // The session saved longest ago, other than `keep`.
  function _oldest(data, keep) {
    let oldest = null;
    for (const [root, list] of Object.entries(data.folders)) {
      for (const s of list) if (s !== keep && (!oldest || s.updatedAt < oldest.s.updatedAt)) oldest = { root, s };
    }
    return oldest;
  }

  // A thread without its oldest quarter, cut where the user next asked
  // something, so what is kept starts with a question. Not when that is
  // far off (one very long turn): then the quarter goes and no more.
  function _newer(thread) {
    const cut = Math.ceil(thread.length / 4);
    const ask = thread.findIndex((m, i) => i >= cut && m.role === 'user');
    return thread.slice(ask > 0 && ask <= thread.length / 2 ? ask : cut);
  }

  // Makes room: the oldest other session goes, or, when `keep` is the only
  // one left, the oldest quarter of its own messages. False when there is
  // nothing left to drop. `dropped` takes the titles of what went.
  function _shrink(data, keep, dropped) {
    const old = _oldest(data, keep);
    if (old) {
      dropped.push(old.root.startsWith('chat:') ? 'Code chat' : old.s.title);
      data.folders[old.root] = data.folders[old.root].filter(s => s !== old.s);
      if (!data.folders[old.root].length) delete data.folders[old.root];
      return true;
    }
    if (!keep || keep.thread.length <= 2) return false;
    keep.thread = _newer(keep.thread);
    keep.cut = true;
    return true;
  }

  // Writes the record within its budget, `keep` (the session being saved)
  // last to go. False when it could not be written.
  function _write(data, keep, dropped = []) {
    if (data.newer) return false;
    let json = JSON.stringify(data);
    while (json.length > BUDGET) {
      if (!_shrink(data, keep, dropped)) return false;
      json = JSON.stringify(data);
    }
    for (;;) {
      try { localStorage.setItem(_key(), json); return true; }
      catch {
        // The quota is shared with everything else LaForge saves.
        if (!_shrink(data, keep, dropped)) return false;
        json = JSON.stringify(data);
      }
    }
  }

  const _clean = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
  const _cut = (s, max) => { const t = String(s == null ? '' : s); return t.length > max ? t.slice(0, max) + '\n…' : t; };
  const _byRecent = (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0);

  // A message can be files alone: they are named in place of its words,
  // since providers refuse an empty turn.
  const _saidIn = (m) => (String(m.text || '').trim() || !(m.files || []).length ? m.text : '(Attached: ' + m.files.join(', ') + ')');

  /** A title from the first thing the user asked. */
  function titleFor(text) {
    const t = _clean(text, 400);
    return t.length > TITLE_MAX ? t.slice(0, TITLE_MAX - 1).trimEnd() + '…' : t;
  }

  // One thread message as it is kept.
  function _msg(m) {
    if (!m || typeof m !== 'object') return null;
    if (m.role === 'tool') {
      return {
        role: 'tool', title: _cut(m.title, 300), status: String(m.status || 'ok'),
        detail: m.kind === 'read' ? '' : _cut(m.detail, DETAIL_MAX),
      };
    }
    if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'note') return null;
    const files = Array.isArray(m.files) ? m.files.slice(0, 8).map(n => _clean(n, 200)) : [];
    return { role: m.role, text: _cut(m.text, TEXT_MAX), ...(files.length ? { files } : {}), ...(m.final ? { final: true } : {}), ...(m.error ? { error: true } : {}) };
  }

  // The agent's task list as it is kept: few, short, and of known states.
  const TASK_STATES = ['pending', 'in_progress', 'done'];
  function _tasks(list) {
    return (Array.isArray(list) ? list : []).slice(0, MAX_TASKS)
      // (Cut by character, not code unit: no half of an emoji at the end.)
      .map(t => ({ text: Array.from(_clean(t && typeof t.text === 'string' ? t.text : '', TASK_TEXT_MAX * 2)).slice(0, TASK_TEXT_MAX).join(''), status: TASK_STATES.includes(t && t.status) ? t.status : 'pending' }))
      .filter(t => t.text);
  }

  /* The conversation as plain turns that always alternate: each message
     the user sent, and the answer it got. A line LaForge adds after the
     answer names the tools the turn used. A turn with no answer (stopped,
     failed, or cut off by a reload) is not left out, since its tools may
     have changed files: it is answered by a line saying so. */
  function historyOf(thread) {
    const out = [];
    let user = null, tools = [];
    const used = () => (tools.length ? '\n\n[LaForge note: tools used in this turn: ' + tools.slice(0, 30).join('; ') + '.]' : '');
    const close = (answer) => {
      if (!user) return;
      out.push({ role: 'user', content: _cut(_saidIn(user), TEXT_MAX) },
        { role: 'assistant', content: answer == null ? '[LaForge note: this turn ended before it was answered: it was stopped, failed, or the app was closed.]' + used() : _cut(answer, TEXT_MAX) + used() });
      user = null;
    };
    for (const m of thread || []) {
      if (!m) continue;
      if (m.role === 'user') { close(null); user = m; tools = []; }
      else if (m.role === 'tool' && user && m.status === 'ok') tools.push(m.title);
      // (An answer with no words counts as none: providers refuse an empty turn.)
      else if (m.role === 'assistant' && m.final) close(String(m.text == null ? '' : m.text).trim() ? m.text : null);
    }
    close(null);
    return out.slice(-MAX_HISTORY * 2);
  }

  /** A folder's sessions, newest first, without their messages. */
  function list(root) {
    return (_read().folders[root] || []).slice().sort(_byRecent)
      .map(s => ({ id: s.id, title: s.title, createdAt: s.createdAt, updatedAt: s.updatedAt }));
  }

  function get(root, id) {
    const s = (_read().folders[root] || []).find(x => x.id === id);
    return s ? { ...s, thread: (s.thread || []).slice(), history: historyOf(s.thread), tasks: _tasks(s.tasks) } : null;
  }

  /** The folder's most recent session, or null. */
  function latest(root) {
    const first = list(root)[0];
    return first ? get(root, first.id) : null;
  }

  /**
   * Saves a session's thread under `id` (a new one when it has none).
   * Returns { id, title, saved, dropped }: `saved` is false when storage
   * is full, and `dropped` lists the titles of the older sessions, of this
   * folder or another, that went to make room.
   */
  function save(root, { id, title, thread, tasks }) {
    const data = _read();
    const all = (thread || []).map(_msg).filter(Boolean);
    const kept = all.slice(-MAX_THREAD);
    const sessions = data.folders[root] || [];
    let s = id ? sessions.find(x => x.id === id) : null;
    const now = Date.now();
    if (!s) {
      s = { id: id || 's' + now.toString(36) + Math.random().toString(36).slice(2, 8), title: '', createdAt: now };
      sessions.push(s);
    }
    const firstAsk = kept.find(m => m.role === 'user');
    s.title = _clean(title, TITLE_MAX) || s.title || titleFor(firstAsk ? firstAsk.text || (firstAsk.files || [])[0] : '') || 'New session';
    // Every folder shares the budget. Keep saves in order across them
    // even when the clock repeats a millisecond or moves backwards.
    s.updatedAt = now;
    for (const folder of Object.values(data.folders)) {
      for (const other of folder) if (other !== s) s.updatedAt = Math.max(s.updatedAt, other.updatedAt + 1);
    }
    s.thread = kept;
    if (kept.length < all.length) s.cut = true;
    // The list as it stands now; none kept once there is none.
    const list = _tasks(tasks);
    if (list.length) s.tasks = list; else delete s.tasks;
    // Its own oldest messages go before any other session does (_write).
    while (s.thread.length > 2 && JSON.stringify(s.thread).length > SHARE) { s.thread = _newer(s.thread); s.cut = true; }
    const dropped = sessions.sort(_byRecent).slice(MAX_SESSIONS).map(x => x.title);
    data.folders[root] = sessions.slice(0, MAX_SESSIONS);
    // The folders used longest ago go when there are too many.
    const roots = Object.keys(data.folders).filter(r => r !== root).sort((a, b) => (data.folders[b][0].updatedAt || 0) - (data.folders[a][0].updatedAt || 0));
    for (const old of roots.slice(MAX_FOLDERS - 1)) { dropped.push(...data.folders[old].map(x => old.startsWith('chat:') ? 'Code chat' : x.title)); delete data.folders[old]; }
    const saved = _write(data, s, dropped);
    // Not written, the record is as it was, with all of them in it.
    return { id: s.id, title: s.title, saved, dropped: saved ? dropped : [] };
  }

  /** Gives a session a name of the user's choosing. Its place in the list
   *  stays (it was not used). Returns the name as kept, or null. */
  function rename(root, id, title) {
    // (Cut by character, not code unit: no half of an emoji at the end.)
    const name = Array.from(_clean(title, TITLE_MAX * 2)).slice(0, TITLE_MAX).join('');
    if (!name) return null;
    const data = _read();
    const s = (data.folders[root] || []).find(x => x.id === id);
    if (!s) return null;
    s.title = name;
    return _write(data, s) ? name : null;
  }

  function remove(root, id) {
    const data = _read();
    const sessions = data.folders[root] || [];
    const left = sessions.filter(x => x.id !== id);
    if (left.length === sessions.length) return false;
    if (left.length) data.folders[root] = left; else delete data.folders[root];
    return _write(data);
  }

  /* ── Drafts: a folder's prompt box, as it was left ── */
  // A signed-out draft is private to the tab making the trip to sign in.
  const _draftStore = root => root === 'chat:guest' ? sessionStorage : localStorage;
  function _readDrafts(root) {
    let data = null;
    try { data = JSON.parse(_draftStore(root).getItem(Utils.KEYS.codeDrafts) || 'null'); } catch { data = null; }
    const out = {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) return out;
    for (const [root, d] of Object.entries(data)) {
      if (d && typeof d.text === 'string' && d.text.length <= DRAFT_MAX) out[root] = { text: d.text, at: Number(d.at) || 0 };
    }
    return out;
  }

  /** What was typed in the folder's prompt box and not sent, or ''. */
  function draft(root) {
    const d = _readDrafts(root)[root];
    return d ? d.text : '';
  }

  /**
   * Keeps the folder's draft as typed. One with no words is let go, and so
   * is one too long to keep whole: half a message would be worse than none.
   */
  function keepDraft(root, text) {
    const all = _readDrafts(root);
    const t = String(text == null ? '' : text);
    const keep = !!t.trim() && t.length <= DRAFT_MAX;
    // Nothing to write when it is what is there already.
    if (keep ? (all[root] && all[root].text === t) : !all[root]) return;
    if (keep) all[root] = { text: t, at: Date.now() }; else delete all[root];
    // The folders typed in longest ago go when there are too many.
    const roots = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const old of roots.slice(MAX_FOLDERS)) delete all[old];
    try {
      if (Object.keys(all).length) _draftStore(root).setItem(Utils.KEYS.codeDrafts, JSON.stringify(all));
      else _draftStore(root).removeItem(Utils.KEYS.codeDrafts);
    } catch { /* storage full: the draft stays in the box, and is lost with a reload */ }
  }

  return { list, get, latest, save, rename, remove, draft, keepDraft, titleFor, historyOf, limits: { MAX_FOLDERS, MAX_SESSIONS, MAX_THREAD, MAX_HISTORY, TEXT_MAX, DETAIL_MAX, TITLE_MAX, BUDGET, SHARE, DRAFT_MAX } };
})();
