/**
 * Scheduled page: an open New or Edit form keeps what was typed when the
 * list under it is redrawn (the list loading, a run finishing, a switch
 * flipped). The whole page used to be redrawn, form included, and the
 * typed message was gone. And a page opened by its address waits for the
 * account instead of asking someone signed in to sign in.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/chat-schedules.js');
loadModule('views/scheduled.js');

const real = globalThis.ChatSchedules;
const item = (id, over = {}) => ({ id, title: 'Morning brief', prompt: 'What is new?', model: 'gemini-2-5-flash', cron: '0 8 * * 1-5', tz: 'UTC', connectors: [], enabled: true, monthly_cap_micros: 5e6, ...over });
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)); };

let el, lists, release;
beforeEach(() => {
  ScheduledView._resetForTest();
  globalThis.LLMConfig = { ...(globalThis.LLMConfig || {}), available: () => ['gemini-2-5-flash'], label: (id) => id, cost: () => 0 };
  globalThis.TokenConfig = { ...(globalThis.TokenConfig || {}), formatDollars: (m) => '$' + (m / 1e6).toFixed(2) };
  State.set('user', { id: 'u1' });
  State.set('mcp_connections', []);
  lists = 0; release = null;
  globalThis.ChatSchedules = {
    ...real,
    list: vi.fn(() => { lists++; return new Promise(r => { release = () => r([item('s1')]); }); }),
    runs: vi.fn(async () => []),
    save: vi.fn(async (fields, id) => item(id, fields)),
    deliver: vi.fn(async () => 0),
  };
  el = document.createElement('div');
  document.body.appendChild(el);
});
afterEach(() => { ScheduledView.destroy(); el.remove(); globalThis.ChatSchedules = real; State.set('user', null); });

describe('ScheduledView and the alerts about its chats', () => {
  const alert = (id, title, over = {}) => ({ id, type: 'system', title, message: 'Morning brief', read: false, created_at: new Date().toISOString(), ...over });
  let realMark;
  beforeEach(() => { realMark = Notify.markRead; Notify.markRead = vi.fn((ids) => State.set('notifications', State.get('notifications').map(n => (ids.includes(n.id) ? { ...n, read: true } : n)))); });
  afterEach(() => { Notify.markRead = realMark; State.set('notifications', []); State.destroyScoped(); });

  it('marks them read once it is open, and reads the list again when one comes', async () => {
    State.set('notifications', [alert('a', "Scheduled chat didn't finish"), alert('b', 'Could not save'), alert('c', 'Scheduled chat ready', { read: true })]);
    ScheduledView.render(el);
    expect(Notify.markRead.mock.calls).toEqual([[['a']]]);
    expect(lists).toBe(1);
    release();
    await flush();
    State.set('notifications', [alert('d', 'Scheduled chat ready'), ...State.get('notifications')]);
    expect(Notify.markRead).toHaveBeenLastCalledWith(['d']);
    expect(lists).toBe(2);
    // One about something else is left, and read nothing again.
    State.set('notifications', [alert('e', 'Something else'), ...State.get('notifications')]);
    expect(Notify.markRead).toHaveBeenCalledTimes(2);
    expect(lists).toBe(2);
  });
});

describe('ScheduledView with a form open', () => {
  it('keeps what was typed when the list arrives under it', async () => {
    ScheduledView.render(el);
    expect(el.textContent).toContain('Loading…');
    el.querySelector('[data-act="new"]').click();
    const title = el.querySelector('#sched-form [name="title"]');
    const prompt = el.querySelector('#sched-form [name="prompt"]');
    title.value = 'Friday numbers';
    prompt.value = 'Add up the week.';
    prompt.focus();
    release();
    await flush();
    // The list is in, and the form is the same form.
    expect(el.querySelectorAll('.sched-item')).toHaveLength(1);
    expect(el.querySelector('#sched-form [name="title"]')).toBe(title);
    expect(title.value).toBe('Friday numbers');
    expect(prompt.value).toBe('Add up the week.');
    expect(document.activeElement).toBe(prompt);
    // And it still works: Cancel closes it.
    el.querySelector('#sched-form [data-act="cancel"]').click();
    expect(el.querySelector('#sched-form')).toBeNull();
  });

  it('keeps it when the page is drawn again or left, for the same account', async () => {
    const start = async () => { ScheduledView.render(el); release(); await flush(); };
    const again = async () => { ScheduledView.destroy(); el.innerHTML = ''; await start(); };
    const field = (name) => el.querySelector(`#sched-form [name="${name}"]`);
    const type = (name, value) => { field(name).value = value; field(name).dispatchEvent(new Event('input', { bubbles: true })); };
    await start();
    el.querySelector('[data-act="new"]').click();
    type('title', 'Friday numbers');
    type('every', 'week');
    await again();
    expect([field('title').value, field('every').value]).toEqual(['Friday numbers', 'week']);
    el.querySelector('[data-act="cancel"]').click();
    await again();
    expect(field('title')).toBeNull();
    // A change to one that is there, and saved as that one.
    el.querySelector('[data-act="edit"]').click();
    type('prompt', 'Only the news.');
    await again();
    el.querySelector('#sched-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(ChatSchedules.save).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Only the news.' }), 's1');
    await again();
    expect(field('prompt')).toBeNull();
    // Never for someone else.
    el.querySelector('[data-act="edit"]').click();
    type('prompt', 'Mine');
    ScheduledView.destroy();
    State.set('user', { id: 'u2' });
    await start();
    expect(field('prompt')).toBeNull();
  });

  it('takes a limit in whole cents, and none left empty: that was a limit of nothing', async () => {
    ScheduledView.render(el);
    release();
    await flush();
    el.querySelector('[data-act="edit"]').click();
    const form = el.querySelector('#sched-form');
    const send = async (cap) => { form.elements.cap.value = cap; form.dispatchEvent(new Event('submit', { cancelable: true })); await flush(); };
    for (const cap of ['', '-1', '100.01']) {
      await send(cap);
      expect([el.querySelector('#sched-err').textContent, el.querySelector('#sched-err').hidden]).toEqual(['Set a limit from $0 to $100.', false]);
    }
    expect(ChatSchedules.save).not.toHaveBeenCalled();
    await send('2.005');
    expect(ChatSchedules.save.mock.calls[0][0].monthly_cap_micros % 10000).toBe(0);
    expect(el.querySelector('#sched-form')).toBeNull();
  });

  it('leaves the hour where it was made unless you move it here', async () => {
    const here = real.timeZone(), there = here === 'Asia/Tokyo' ? 'Europe/London' : 'Asia/Tokyo';
    const edit = async (over, change = () => {}) => {
      ScheduledView._resetForTest();
      ChatSchedules.list = vi.fn(async () => [item('s1', over)]);
      ScheduledView.render(el);
      await flush();
      el.querySelector('[data-act="edit"]').click();
      const form = el.querySelector('#sched-form'), zone = form.elements.tz && [...form.elements.tz.options].map(o => o.value);
      form.elements.title.value = 'A new name';
      change(form);
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      await flush();
      return [zone, ChatSchedules.save.mock.lastCall[0].tz];
    };
    expect(await edit({ tz: there })).toEqual([[there, here], there]);
    expect(await edit({ tz: there }, (form) => { form.elements.tz.value = here; })).toEqual([[there, here], here]);
    expect(await edit({ tz: here })).toEqual([undefined, here]);
  });

  it('keeps it when a switch in the list is flipped', async () => {
    ScheduledView.render(el);
    release();
    await flush();
    el.querySelector('[data-act="new"]').click();
    el.querySelector('#sched-form [name="title"]').value = 'Half typed';
    const sw = el.querySelector('.sched-item [data-act="toggle"]');
    sw.checked = false;
    sw.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect(ChatSchedules.save).toHaveBeenCalledWith({ enabled: false }, 's1');
    expect(el.querySelector('#sched-form [name="title"]').value).toBe('Half typed');
  });

  it('says why a run did not finish without the server\'s code', async () => {
    const line = async (error) => {
      ChatSchedules.runs = vi.fn(async () => [{ id: 'r1', schedule_id: 's1', status: 'error', error, queued_at: '2026-12-01T08:00:00Z', finished_at: '2026-12-01T08:01:00Z' }]);
      ScheduledView._resetForTest();
      ScheduledView.render(el);
      release();
      await flush();
      const at = el.querySelector('.sched-item').textContent.match(/Didn't finish [^:]+: ([^\n]*)/);
      ScheduledView.destroy();
      return at && at[1].trim();
    };
    expect(await line("The model couldn't be reached (error sending request for url (https://x.test/functions/v1/nice-ai): client error (Connect)).")).toMatch(/^The model couldn't be reached\./);
    expect(await line('The model is busy (504).')).toMatch(/^The model is busy\./);
    expect(await line('fetch failed')).toMatch(/^it failed/);
    expect(await line(null)).toMatch(/^it failed/);
    expect(await line('It reached its limit for the month ($5.00).')).toMatch(/^It reached its limit for the month \(\$5\.00\)\./);
  });

  it('says once that a chat can\'t be started or deleted, and what to do', async () => {
    const client = SB.client, send = Notify.send, ask = globalThis.Confirm;
    const said = [];
    Notify.send = (n) => said.push(`${n.title}. ${n.message}`);
    globalThis.Confirm = { ask: async () => true };
    // A server that is down answers with a page, not with words for people.
    const down = { error: { message: '<html><h1>502 Bad Gateway</h1></html>' } };
    SB.client = { rpc: async () => down, from: () => ({ delete: () => ({ eq: async () => down }) }) };
    try {
      ScheduledView.render(el);
      release();
      await flush();
      el.querySelector('[data-act="run"]').click();
      await flush();
      release();
      await flush();
      el.querySelector('[data-act="delete"]').click();
      await flush();
      expect(said).toEqual(['It could not start. Try again in a moment.', 'Not deleted. Try again in a moment.']);
    } finally { SB.client = client; Notify.send = send; globalThis.Confirm = ask; }
  });

  it('draws nothing once the page has gone', async () => {
    ScheduledView.render(el);
    ScheduledView.destroy();
    el.innerHTML = '<p>another page</p>';
    release();
    await flush();
    expect(el.textContent).toBe('another page');
  });
});

// Every press draws the page again, and the keyboard was left on nothing:
// Tab started over above the list.
describe('ScheduledView by keyboard', () => {
  const at = () => { const on = document.activeElement; return [on.dataset.act || on.name || on.tagName, on.closest('.sched-item')?.dataset.id]; };
  const row = (id, act) => el.querySelector(`.sched-item[data-id="${id}"] [data-act="${act}"]`);
  const press = async (button) => { button.focus(); button.click(); await flush(); };

  beforeEach(async () => {
    ChatSchedules.list = vi.fn(async () => [item('s1'), item('s2'), item('s3')]);
    ChatSchedules.runNow = vi.fn(async () => {});
    ChatSchedules.remove = vi.fn(async () => {});
    ScheduledView.render(el);
    await flush();
  });

  it('stays on the switch, and in the row of a chat that is run', async () => {
    await press(row('s2', 'toggle'));
    expect(at()).toEqual(['toggle', 's2']);
    // Run now can't be pressed while it runs: the next button along.
    await press(row('s2', 'run'));
    expect(at()).toEqual(['edit', 's2']);
  });

  it('comes back to the row whose form is closed', async () => {
    await press(row('s2', 'edit'));
    expect(at()).toEqual(['title', undefined]);
    await press(el.querySelector('[data-act="cancel"]'));
    expect(at()).toEqual(['edit', 's2']);
    await press(row('s3', 'edit'));
    await press(el.querySelector('#sched-form [type="submit"]'));
    expect(at()).toEqual(['edit', 's3']);
    await press(el.querySelector('[data-act="new"]'));
    await press(el.querySelector('[data-act="cancel"]'));
    expect(at()).toEqual(['new', undefined]);
  });

  it('goes on to the next row when one is deleted, and to New when none is left', async () => {
    await press(row('s2', 'delete'));
    expect(at()).toEqual(['edit', 's3']);
    await press(row('s3', 'delete'));
    expect(at()).toEqual(['edit', 's1']);
    await press(row('s1', 'delete'));
    expect(at()).toEqual(['new', undefined]);
  });

  // While a chat runs the list is drawn again every few seconds, and each
  // time the page went back up to what was pressed last.
  it('does not scroll back to it when the list is drawn again', async () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    const still = () => { const [how] = focus.mock.lastCall; focus.mockClear(); return !!how?.preventScroll; };
    await press(row('s2', 'toggle'));
    expect([at()[0], still()]).toEqual(['toggle', true]);
    // Closing the form goes to the row it was about, wherever that is.
    await press(row('s3', 'edit'));
    await press(el.querySelector('[data-act="cancel"]'));
    expect([at()[1], still()]).toEqual(['s3', false]);
    // The field being typed in, too.
    await press(row('s3', 'edit'));
    row('s2', 'toggle').click();
    await flush();
    expect([at()[0], still()]).toEqual(['title', true]);
    focus.mockRestore();
  });

  it('takes the keyboard from nothing outside the page', async () => {
    const other = document.createElement('button');
    document.body.appendChild(other);
    row('s2', 'toggle').click();
    other.focus();
    await flush();
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});

describe('ScheduledView opened by its address', () => {
  afterEach(() => { localStorage.removeItem('nice-auth'); });

  it('loads the list once the sign-in kept here is read, and never asks for one meanwhile', async () => {
    State._reset();
    localStorage.setItem('nice-auth', '{"user":{"id":"u1"}}');
    ScheduledView.render(el);
    await flush();
    expect(el.textContent).toContain('Loading…');
    expect(el.querySelector('[data-act="sign-in"]')).toBeNull();
    State.set('user', { id: 'u1' });
    release();
    await flush();
    expect(el.querySelectorAll('.sched-item')).toHaveLength(1);
    // The same account told again leaves an open form alone.
    el.querySelector('[data-act="new"]').click();
    State.set('user', { id: 'u1' });
    expect(el.querySelector('#sched-form')).toBeTruthy();
    expect(lists).toBe(1);
  });

  it('asks for a sign-in when the one kept here is over', async () => {
    State._reset();
    localStorage.setItem('nice-auth', '{"user":{"id":"u1"}}');
    ScheduledView.render(el);
    State.set('user', null);
    await flush();
    expect(el.querySelector('[data-act="sign-in"]')).toBeTruthy();
  });
});
