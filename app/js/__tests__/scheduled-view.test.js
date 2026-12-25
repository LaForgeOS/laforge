/**
 * Scheduled page: an open New or Edit form keeps what was typed when the
 * list under it is redrawn (the list loading, a run finishing, a switch
 * flipped). The whole page used to be redrawn, form included, and the
 * typed message was gone.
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

  it('draws nothing once the page has gone', async () => {
    ScheduledView.render(el);
    ScheduledView.destroy();
    el.innerHTML = '<p>another page</p>';
    release();
    await flush();
    expect(el.textContent).toBe('another page');
  });
});
