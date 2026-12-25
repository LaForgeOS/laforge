/**
 * Scheduled chats: ChatSchedules (lib/chat-schedules.js), the answers it
 * puts into chats (ChatStore.addScheduledRun) and the Scheduled page
 * (views/scheduled.js), against a stand-in for chat_schedules and
 * chat_schedule_runs. Pinned:
 *   - every day, weekdays and once a week go to a cron line and back,
 *     and are said in words; other lines are said to be their own,
 *   - a finished run goes into its schedule's chat once, with its prompt,
 *     answer, tools, cost and tokens; a failed one as an error; one still
 *     running waits; two devices' copies are one chat with one copy,
 *   - a run put in once isn't put back after its chat is deleted, and one
 *     there was no room to keep is put in again at the next start,
 *   - the page lists schedules with their last run, makes one with the
 *     device's time zone, runs one now, turns one off and deletes one.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-store.js');
loadModule('lib/chat-schedules.js');
loadModule('views/scheduled.js');

let schedules, runs, calls;
let asked = []; // each read of a table: { name, from, lim }
let failFrom = null; // a read that starts at this row fails
function server() {
  const table = (name) => (name === 'chat_schedules' ? schedules : runs);
  return {
    rpc: vi.fn(async (fn, args) => {
      calls.push(['rpc', fn, args]);
      const id = 'run-' + (runs.length + 1);
      runs.unshift({ id, schedule_id: args.p_schedule_id, status: 'queued', queued_at: new Date().toISOString() });
      return { data: id, error: null };
    }),
    from: (name) => {
      const q = { filters: [], lim: 1e9, from: 0, sort: [], op: 'select', row: null };
      const rowsNow = () => table(name).filter(r => q.filters.every(f => f(r)));
      const result = () => {
        if (q.op === 'insert') {
          if (q.row.title === 'refused') return { data: null, error: { message: 'chat_schedules: an account can have 20 scheduled chats' } };
          const row = { id: 's' + (schedules.length + 1), enabled: true, monthly_cap_micros: 1000000, connectors: [], created_at: new Date().toISOString(), ...q.row };
          schedules.push(row);
          calls.push(['insert', name, q.row]);
          return { data: row, error: null };
        }
        if (q.op === 'update') {
          const hit = rowsNow();
          hit.forEach(r => Object.assign(r, q.row));
          calls.push(['update', name, q.row]);
          return { data: hit[0] || null, error: null };
        }
        if (q.op === 'delete') {
          const hit = new Set(rowsNow());
          if (name === 'chat_schedules') schedules = schedules.filter(r => !hit.has(r));
          calls.push(['delete', name]);
          return { data: null, error: null };
        }
        const rows = rowsNow();
        rows.sort((a, b) => q.sort.reduce((d, o) => d || String(a[o.by]).localeCompare(String(b[o.by])) * (o.up ? 1 : -1), 0));
        asked.push({ name, from: q.from, lim: q.lim });
        if (failFrom !== null && q.from === failFrom) return { data: null, error: { message: 'timeout' } };
        return { data: rows.slice(q.from, q.from + q.lim).map(r => JSON.parse(JSON.stringify(r))), error: null };
      };
      const api = {
        select: () => api,
        order: (by, o) => { q.sort.push({ by, up: !o || o.ascending !== false }); return api; },
        limit: (n) => { q.lim = n; return api; },
        range: (a, b) => { q.from = a; q.lim = b - a + 1; return api; },
        eq: (k, v) => { q.filters.push(r => r[k] === v); return api; },
        in: (k, vs) => { q.filters.push(r => vs.includes(r[k])); return api; },
        gte: (k, v) => { q.filters.push(r => String(r[k]) >= v); return api; },
        insert: (row) => { q.op = 'insert'; q.row = row; return api; },
        update: (row) => { q.op = 'update'; q.row = row; return api; },
        delete: () => { q.op = 'delete'; return api; },
        single: async () => result(),
        then: (ok, bad) => Promise.resolve(result()).then(ok, bad),
      };
      return api;
    },
  };
}

const flush = () => new Promise(r => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();

beforeEach(() => {
  schedules = []; runs = []; calls = []; asked = []; failFrom = null;
  localStorage.clear();
  ChatStore._reset();
  ChatSchedules._reset();
  ScheduledView._resetForTest();
  globalThis.SB = { client: server(), isOnline: () => true };
  State.set('user', { id: 'u1' });
  State.set('mcp_connections', [
    { id: 'c-gh', name: 'github', status: 'connected', available_tools: ['get_me'] },
    { id: 'c-off', name: 'linear', status: 'error', available_tools: ['list_issues'] },
  ]);
});

describe('ChatSchedules: when', () => {
  it('writes every day, weekdays and a weekday as cron lines, and reads them back', () => {
    expect(ChatSchedules.cronFor({ every: 'day', hour: 8, minute: 0 })).toBe('0 8 * * *');
    expect(ChatSchedules.cronFor({ every: 'weekdays', hour: 17, minute: 30 })).toBe('30 17 * * 1-5');
    expect(ChatSchedules.cronFor({ every: 'week', day: 1, hour: 9, minute: 5 })).toBe('5 9 * * 1');
    expect(ChatSchedules.cronFor({ every: 'week', day: 9, hour: 30, minute: -1 })).toBe('0 23 * * 6');
    for (const w of [{ every: 'day', day: 1, hour: 8, minute: 0 }, { every: 'weekdays', day: 1, hour: 17, minute: 30 }, { every: 'week', day: 0, hour: 6, minute: 45 }]) {
      expect(ChatSchedules.whenOf(ChatSchedules.cronFor(w))).toEqual(w);
    }
    expect(ChatSchedules.whenOf('*/5 * * * *')).toBeNull();
    expect(ChatSchedules.whenOf('0 8 1 * *')).toBeNull();
  });

  it('says when in words', () => {
    const at = ChatSchedules.timeLabel(8, 0);
    expect(ChatSchedules.describe('0 8 * * *')).toBe(`Every day at ${at}`);
    expect(ChatSchedules.describe('0 8 * * 1-5')).toBe(`Weekdays at ${at}`);
    expect(ChatSchedules.describe('0 8 * * 1')).toBe(`Mondays at ${at}`);
    expect(ChatSchedules.describe('*/5 * * * *')).toBe('On a schedule of its own');
  });

  it('names the time zone only where the clock reads another time', () => {
    const at = ChatSchedules.timeLabel(8, 0), here = vi.spyOn(Intl, 'DateTimeFormat');
    const from = (timeZone) => here.mockImplementation(function () { return { resolvedOptions: () => ({ timeZone }) }; });
    from('America/New_York');
    expect(ChatSchedules.describe('0 8 * * 1', 'Asia/Tokyo')).toBe(`Mondays at ${at}, Tokyo time`);
    expect(ChatSchedules.describe('0 8 * * *', 'America/Argentina/Buenos_Aires')).toBe(`Every day at ${at}, Buenos Aires time`);
    expect(ChatSchedules.describe('0 8 * * *', 'UTC')).toBe(`Every day at ${at}, UTC`);
    expect(ChatSchedules.describe('0 8 * * *', 'America/New_York')).toBe(`Every day at ${at}`);
    // One zone under its other name.
    from('Asia/Kolkata');
    expect(ChatSchedules.describe('0 8 * * *', 'Asia/Calcutta')).toBe(`Every day at ${at}`);
    here.mockRestore();
  });
});

describe('ChatSchedules: answers into chats', () => {
  const sched = { id: 's1', title: 'Morning GitHub', model: 'gemini-2-5-flash', connectors: ['c-gh'] };
  const doneRun = (id, min, extra = {}) => ({
    id, schedule_id: 's1', status: 'done', prompt: 'How many repos?', model: 'gemini-2-5-flash', reply: 'You have **2**.',
    steps: [{ title: 'GitHub: get me', ok: true }, { title: 'GitHub: list repos', ok: false }], cost_micros: 1234, tokens_in: 900, tokens_out: 40,
    queued_at: ago(min + 1), finished_at: ago(min), chat_schedules: sched, ...extra,
  });

  it('puts a finished run into its schedule\'s chat once, with what it used and cost', async () => {
    runs = [doneRun('r1', 10)];
    expect(await ChatSchedules.deliver()).toBe(1);
    const chat = ChatStore.chat(ChatStore.scheduleChatId('s1'));
    expect(chat).toMatchObject({ title: 'Morning GitHub', model: 'gemini-2-5-flash', schedule: 's1', connectors: ['c-gh'] });
    const msgs = ChatStore.messages(chat.id);
    expect(msgs.map(m => [m.id, m.role, m.text])).toEqual([['r1:q', 'user', 'How many repos?'], ['r1:a', 'assistant', 'You have **2**.']]);
    expect(msgs[1]).toMatchObject({ model: 'gemini-2-5-flash', costMicros: 1234, tokensIn: 900, tokensOut: 40 });
    expect(msgs[1].steps).toEqual([{ kind: 'connector', title: 'GitHub: get me' }, { kind: 'connector', title: 'GitHub: list repos (not done)' }]);
    // Again: nothing new.
    expect(await ChatSchedules.deliver()).toBe(0);
    expect(ChatStore.messages(chat.id)).toHaveLength(2);
  });

  it('puts a failed run in as an error, and leaves one still running', async () => {
    runs = [
      doneRun('r1', 30, { status: 'error', reply: null, error: 'This scheduled chat reached its limit of $1.00 for the month.', cost_micros: 0 }),
      { ...doneRun('r2', 0), status: 'running', finished_at: null },
    ];
    expect(await ChatSchedules.deliver()).toBe(1);
    const msgs = ChatStore.messages(ChatStore.scheduleChatId('s1'));
    expect(msgs).toHaveLength(2);
    expect(msgs[1]).toMatchObject({ status: 'error', text: 'This scheduled chat reached its limit of $1.00 for the month.' });
    expect(msgs[1].costMicros).toBeUndefined();
  });

  it('keeps runs in time order, and two devices\' copies as one', async () => {
    runs = [doneRun('r2', 5)];
    await ChatSchedules.deliver();
    // An earlier run reaching this device later still goes first.
    ChatStore.addScheduledRun(sched, doneRun('r1', 60 * 24));
    // The same run from another device (as sync would bring it) adds nothing.
    ChatStore.addScheduledRun(sched, doneRun('r2', 5));
    expect(ChatStore.messages(ChatStore.scheduleChatId('s1')).map(m => m.id)).toEqual(['r1:q', 'r1:a', 'r2:q', 'r2:a']);
  });

  // An answer carries the server's time, a reply to it this device's.
  it('moves nothing in the chat when the next answer comes, though this clock is minutes slow', async () => {
    runs = [doneRun('r1', 5)];
    await ChatSchedules.deliver();
    const id = ChatStore.scheduleChatId('s1');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 10 * 60000 });
    ChatStore.addMessage(id, { role: 'user', text: 'Which two?' });
    vi.useRealTimers();
    runs.push(doneRun('r2', 0));
    await ChatSchedules.deliver();
    expect(ChatStore.messages(id).map(m => (m.text === 'Which two?' ? 'mine' : m.id))).toEqual(['r1:q', 'r1:a', 'mine', 'r2:q', 'r2:a']);
  });

  it('doesn\'t fill a deleted chat again', async () => {
    runs = [doneRun('r1', 10)];
    await ChatSchedules.deliver();
    ChatStore.deleteChat(ChatStore.scheduleChatId('s1'));
    expect(await ChatSchedules.deliver()).toBe(0);
    expect(ChatStore.chat(ChatStore.scheduleChatId('s1'))).toBeFalsy();
    // A new run starts it again.
    runs.push(doneRun('r2', 1));
    expect(await ChatSchedules.deliver()).toBe(1);
    expect(ChatStore.messages(ChatStore.scheduleChatId('s1')).map(m => m.id)).toEqual(['r2:q', 'r2:a']);
  });

  describe('with no room to keep an answer', () => {
    const chatId = () => ChatStore.scheduleChatId('s1');
    const inChat = () => ChatStore.messages(chatId()).map(m => m.id);
    let full;
    const keep = localStorage.setItem.bind(localStorage);
    const fill = () => { full = vi.spyOn(localStorage, 'setItem').mockImplementation((k, v) => { if (k.startsWith('nice-chats-')) throw new Error('QuotaExceededError'); keep(k, v); }); };
    const openAgain = () => { ChatStore._reset(); ChatSchedules._reset(); };
    afterEach(() => full.mockRestore());

    // It was marked as put in, and never seen again on this device.
    it('puts it in again at the next start', async () => {
      runs = [doneRun('r1', 10)];
      fill();
      expect(await ChatSchedules.deliver()).toBe(1);
      expect(ChatStore.unsaved()).toBeTruthy();
      expect(inChat()).toEqual(['r1:q', 'r1:a']);
      // In this page it is there: nothing new, and not put back once deleted.
      expect(await ChatSchedules.deliver()).toBe(0);
      ChatStore.deleteChat(chatId());
      expect(await ChatSchedules.deliver()).toBe(0);
      expect(ChatStore.chat(chatId())).toBeFalsy();
      full.mockRestore();
      openAgain();
      expect(await ChatSchedules.deliver()).toBe(1);
      expect(inChat()).toEqual(['r1:q', 'r1:a']);
      expect(await ChatSchedules.deliver()).toBe(0);
    });

    it('counts it as put in once there is room and it is kept', async () => {
      runs = [doneRun('r1', 10)];
      fill();
      await ChatSchedules.deliver();
      full.mockRestore();
      ChatStore.renameChat(chatId(), 'Kept now');
      expect(ChatStore.unsaved()).toBeFalsy();
      await ChatSchedules.deliver();
      ChatStore.deleteChat(chatId());
      openAgain();
      expect(await ChatSchedules.deliver()).toBe(0);
      expect(ChatStore.chat(chatId())).toBeFalsy();
    });
  });

  it('puts the newest answers in when there are more finished runs than one read holds', async () => {
    // 260 finished runs, one every two hours: r000 the oldest, r259 the newest.
    const id = (i) => 'r' + String(i).padStart(3, '0');
    runs = Array.from({ length: 260 }, (_, i) => doneRun(id(i), (260 - i) * 120));
    // A device that has had none of them gets them all, oldest first.
    expect(await ChatSchedules.deliver()).toBe(260);
    const chatId = ChatStore.scheduleChatId('s1');
    const got = () => ChatStore.messages(chatId).filter(m => m.role === 'assistant').map(m => m.id);
    expect(got()).toEqual(Array.from({ length: 260 }, (_, i) => id(i) + ':a'));
    // The next one to finish arrives though 200 older ones are still in the
    // window.
    runs.push(doneRun('r260', 1));
    expect(await ChatSchedules.deliver()).toBe(1);
    expect(got().at(-1)).toBe('r260:a');
    // With nothing new, one read is enough to know it.
    asked = [];
    expect(await ChatSchedules.deliver()).toBe(0);
    expect(asked).toEqual([{ name: 'chat_schedule_runs', from: 0, lim: 200 }]);
    expect(got()).toHaveLength(261);
  });

  it('puts nothing in when a later read fails, so the older answers still come next time', async () => {
    const id = (i) => 'r' + String(i).padStart(3, '0');
    runs = Array.from({ length: 260 }, (_, i) => doneRun(id(i), (260 - i) * 120));
    failFrom = 200;
    expect(await ChatSchedules.deliver()).toBe(0);
    expect(ChatStore.chat(ChatStore.scheduleChatId('s1'))).toBeFalsy();
    failFrom = null;
    expect(await ChatSchedules.deliver()).toBe(260);
  });

  it('signed out, does nothing', async () => {
    State.set('user', null);
    runs = [doneRun('r1', 10)];
    expect(await ChatSchedules.deliver()).toBe(0);
    await expect(ChatSchedules.save({ title: 'x', prompt: 'y' })).rejects.toThrow('Sign in to schedule chats.');
  });

  it('says the database\'s refusal in its own words', async () => {
    await expect(ChatSchedules.save({ title: 'refused', prompt: 'y', model: 'm', cron: '0 8 * * *', tz: 'UTC' })).rejects.toThrow('An account can have 20 scheduled chats');
  });
});

describe('ScheduledView', () => {
  let el;
  async function mount() {
    el = document.createElement('div');
    document.body.innerHTML = '';
    document.body.appendChild(el);
    ScheduledView.render(el);
    await settle();
  }

  it('lists schedules with when they run, their model, connectors and last run', async () => {
    schedules = [
      { id: 's1', title: 'Morning GitHub', prompt: 'p', model: 'gemini-2-5-flash', cron: '0 8 * * 1-5', tz: ChatSchedules.timeZone(), connectors: ['c-gh', 'c-gone'], monthly_cap_micros: 1000000, enabled: true },
      { id: 's2', title: 'Weekly', prompt: 'p', model: 'gemini-2-5-flash', cron: '0 9 * * 1', tz: 'UTC', connectors: [], monthly_cap_micros: 1000000, enabled: false },
    ];
    runs = [{ id: 'r1', schedule_id: 's1', status: 'running', queued_at: ago(1) }];
    await mount();
    const rows = el.querySelectorAll('.sched-item');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Morning GitHub');
    expect(rows[0].textContent).toContain(`Weekdays at ${ChatSchedules.timeLabel(8, 0)} · Gemini`);
    expect(rows[0].textContent).toContain('Github · 1 connector no longer connected');
    expect(rows[0].textContent).toContain('Running…');
    expect(rows[0].querySelector('[data-act="run"]').disabled).toBe(true);
    expect(rows[1].classList.contains('is-off')).toBe(true);
    expect(rows[1].textContent).toContain('Not run yet');
    ScheduledView.destroy();
  });

  it('adds up all of the month, and knows the last run of one that ran long ago', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-20T12:00:00Z') });
    const realCost = LLMConfig.listCost;
    LLMConfig.listCost = () => 1;
    const one = (id) => ({ id, title: id, prompt: 'p', model: 'gemini-2-5-flash', cron: '0 8 * * *', tz: 'UTC', connectors: [], monthly_cap_micros: 5000000, enabled: true });
    const ran = (id, day, cost = 200000) => { const at = new Date(Date.now() - day * 86400000).toISOString(); return { id: `${id}-${day}`, schedule_id: id, status: 'done', cost_micros: cost, queued_at: at, finished_at: at }; };
    const daily = Array.from({ length: 18 }, (_, i) => 'daily' + i);
    schedules = [...daily, 'weekly', 'old'].map(one);
    // More runs than one read holds, the weekly one's behind them, and one
    // from before the month, which is not added.
    runs = [...daily.flatMap(id => Array.from({ length: 19 }, (_, d) => ran(id, d))), ran('daily0', 25), ran('weekly', 18, 990000), ran('old', 70)];
    try {
      await mount();
      const lines = Object.fromEntries([...el.querySelectorAll('.sched-item')].map(r => [r.dataset.id, r.querySelector('.sched-run').textContent]));
      expect(lines.daily0).toContain('$3.80 of $5.00 this month');
      expect(lines.weekly).toContain('Ran 18d ago for $0.99 · $0.99 of $5.00 this month');
      expect(lines.old).toMatch(/^Ran .* · \$0(\.00)? of \$5\.00 this month$/);
    } finally { LLMConfig.listCost = realCost; vi.useRealTimers(); ScheduledView.destroy(); }
  });

  it('makes a schedule in the device\'s time zone, with the connectors picked', async () => {
    await mount();
    el.querySelector('[data-act="new"]').click();
    const form = el.querySelector('#sched-form');
    // Only connected accounts are offered.
    expect([...form.querySelectorAll('[name="connector"]')].map(b => b.value)).toEqual(['c-gh']);
    form.querySelector('[name="title"]').value = 'Morning GitHub';
    form.querySelector('[name="prompt"]').value = 'Summarise yesterday\'s issues.';
    form.querySelector('[name="every"]').value = 'week';
    form.querySelector('[name="every"]').dispatchEvent(new Event('change'));
    expect(form.querySelector('#sched-day').hidden).toBe(false);
    form.querySelector('[name="day"]').value = '3';
    form.querySelector('[name="time"]').value = '07:15';
    form.querySelector('[name="connector"]').checked = true;
    form.querySelector('[name="cap"]').value = '2.5';
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(calls.find(c => c[0] === 'insert')[2]).toEqual({
      title: 'Morning GitHub', prompt: 'Summarise yesterday\'s issues.', model: 'gemini-2-5-flash',
      cron: '15 7 * * 3', tz: ChatSchedules.timeZone(), connectors: ['c-gh'], monthly_cap_micros: 2500000,
    });
    expect(el.querySelector('#sched-form')).toBeNull();
    expect(el.querySelector('.sched-item').textContent).toContain('Morning GitHub');
    ScheduledView.destroy();
  });

  it('offers no model on your own key, and says why one saved with it can\'t run', async () => {
    const real = LLMConfig.available;
    LLMConfig.available = () => [...real(), 'byo:openai:gpt-9'];
    schedules = [{ id: 's1', title: 'Mine', prompt: 'p', model: 'byo:openai:gpt-9', cron: '0 8 * * *', tz: 'UTC', connectors: [], monthly_cap_micros: 1000000, enabled: true }];
    runs = [{ id: 'r1', schedule_id: 's1', status: 'error', error: 'It stopped before it finished, three times.', queued_at: ago(1), finished_at: ago(1) }];
    await mount();
    LLMConfig.available = real;
    expect(el.querySelector('.sched-run').textContent).toContain('It can\'t run on your own key. Pick another model.');
    LLMConfig.available = () => [...real(), 'byo:openai:gpt-9'];
    for (const act of ['new', 'edit']) {
      el.querySelector(`[data-act="${act}"]`).click();
      const list = el.querySelector('#sched-form [name="model"]');
      expect([...list.options].map(o => o.value).filter(id => id.startsWith('byo:'))).toEqual([]);
      expect(list.value).toBe('gemini-2-5-flash');
      el.querySelector('[data-act="cancel"]').click();
    }
    LLMConfig.available = real;
    ScheduledView.destroy();
  });

  it('calls a model paid though your own key pays for it in your chats', async () => {
    // The server that answers a schedule can't use that key: it takes your credit.
    vi.stubGlobal('OwnKeys', { isOwnKey: (id) => id.startsWith('byo:'), resolve: (id) => (id === 'gpt-5-mini' ? 'byo:openai:gpt-6-luna' : id), switchedOn: () => [] });
    schedules = [{ id: 's1', title: 'Mine', prompt: 'p', model: 'gpt-5-mini', cron: '0 8 * * *', tz: 'UTC', connectors: [], monthly_cap_micros: 1000000, enabled: true }];
    try {
      await mount();
      expect(el.querySelector('.sched-run').textContent).toContain('of $1.00 this month');
      el.querySelector('[data-act="edit"]').click();
      expect(el.querySelector('#sched-form [name="model"] option:checked').textContent).toMatch(/ · Paid$/);
    } finally { vi.unstubAllGlobals(); ScheduledView.destroy(); }
  });

  it('asks for a name and a message before saving', async () => {
    await mount();
    el.querySelector('[data-act="new"]').click();
    el.querySelector('#sched-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    expect(el.querySelector('#sched-err').textContent).toBe('Give it a name.');
    expect(calls).toEqual([]);
    ScheduledView.destroy();
  });

  it('runs one now, turns one off, and deletes one after asking', async () => {
    schedules = [{ id: 's1', title: 'Morning GitHub', prompt: 'p', model: 'gemini-2-5-flash', cron: '0 8 * * *', tz: 'UTC', connectors: [], monthly_cap_micros: 1000000, enabled: true }];
    await mount();
    el.querySelector('[data-act="run"]').click();
    await settle();
    expect(calls[0]).toEqual(['rpc', 'run_chat_schedule_now', { p_schedule_id: 's1' }]);
    expect(el.querySelector('[data-act="run"]').textContent).toBe('Running…');
    const box = el.querySelector('[data-act="toggle"]');
    box.checked = false;
    box.dispatchEvent(new Event('change'));
    await settle();
    expect(calls.find(c => c[0] === 'update')[2]).toEqual({ enabled: false });
    const ask = vi.fn(async () => true);
    globalThis.Confirm = { ask };
    el.querySelector('[data-act="delete"]').click();
    await settle();
    expect(ask.mock.calls[0][0]).toMatchObject({ title: 'Delete "Morning GitHub"?', confirm: 'Delete' });
    expect(schedules).toEqual([]);
    expect(el.querySelectorAll('.sched-item')).toHaveLength(0);
    delete globalThis.Confirm;
    ScheduledView.destroy();
  });

  it('offers Open chat once a finished run is in its chat', async () => {
    schedules = [{ id: 's1', title: 'Morning GitHub', prompt: 'p', model: 'gemini-2-5-flash', cron: '0 8 * * *', tz: 'UTC', connectors: [], monthly_cap_micros: 1000000, enabled: true }];
    runs = [{ id: 'r1', schedule_id: 's1', status: 'done', prompt: 'p', reply: 'Done.', queued_at: ago(2), finished_at: ago(1), chat_schedules: { id: 's1', title: 'Morning GitHub' } }];
    await mount();
    expect(ChatStore.chat(ChatStore.scheduleChatId('s1'))).toBeTruthy();
    el.querySelector('[data-act="open"]').click();
    expect(Router.navigate).toHaveBeenCalledWith('#/chat/schedule-s1');
    ScheduledView.destroy();
  });

  it('signed out, offers sign-in', async () => {
    State.set('user', null);
    await mount();
    expect(el.textContent).toContain('Sign in to schedule chats.');
    expect(el.querySelector('[data-act="new"]')).toBeNull();
    ScheduledView.destroy();
  });
});
