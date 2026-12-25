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
