/**
 * Confirm (lib/confirm.js): the app's own "are you sure?" box, which
 * replaces window.confirm (some windows answer it "no" unseen).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/confirm.js');

const box = () => document.querySelector('.confirm-overlay');
const answer = (a) => box().querySelector(`[data-answer="${a}"]`).click();

afterEach(() => { box()?.remove(); });

describe('Confirm.ask', () => {
  it('dismisses pending browser approvals when the chat is closed, including queued questions', async () => {
    const controller = new AbortController();
    const options = { signal: controller.signal, unasked: true };
    const current = Confirm.ask(options);
    const queued = Confirm.ask(options);
    controller.abort();
    await expect(Promise.all([current, queued, Confirm.ask(options)])).resolves.toEqual([false, false, false]);
    expect(box()).toBeNull();
  });

  it('shows the question as text and resolves true on the confirm button', async () => {
    const p = Confirm.ask({ title: 'Delete "<b>x</b>"?', message: 'Gone for good.', confirm: 'Delete', danger: true });
    expect(box().querySelector('[role="alertdialog"]')).toBeTruthy();
    expect(box().querySelector('b')).toBeNull();
    expect(box().querySelector('#confirm-title').textContent).toBe('Delete "<b>x</b>"?');
    expect(box().querySelector('[data-answer="yes"]').textContent).toBe('Delete');
    answer('yes');
    await expect(p).resolves.toBe(true);
    expect(box()).toBeNull();
  });

  it('resolves false on Cancel, Escape and a click outside', async () => {
    let p = Confirm.ask({});
    answer('no');
    await expect(p).resolves.toBe(false);
    p = Confirm.ask({});
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(p).resolves.toBe(false);
    p = Confirm.ask({});
    box().click();
    await expect(p).resolves.toBe(false);
  });

  it('tells being closed with no answer from the second button, for who asks', async () => {
    const ask = () => Confirm.ask({ dismissed: null });
    let p = ask();
    answer('no');
    await expect(p).resolves.toBe(false);
    p = ask();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(p).resolves.toBeNull();
    p = ask();
    box().click();
    await expect(p).resolves.toBeNull();
    p = ask();
    location.hash = '#/elsewhere';
    window.dispatchEvent(new Event('hashchange'));
    await expect(p).resolves.toBeNull();
  });

  it('has one button when there is nothing to ask, only to tell', async () => {
    const p = Confirm.ask({ title: 'Your account is deleted', confirm: 'Close', cancel: '' });
    const all = [...box().querySelectorAll('button')];
    expect(all.map(b => b.textContent)).toEqual(['Close']);
    expect(document.activeElement).toBe(all[0]);
    for (const shiftKey of [false, true]) {
      const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
      document.activeElement.dispatchEvent(e);
      expect(document.activeElement).toBe(all[0]);
    }
    all[0].click();
    await expect(p).resolves.toBe(true);
  });

  it('takes a double click on what asks as one, and is not answered by it', async () => {
    const press = (node, detail) => node.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    document.body.insertAdjacentHTML('beforeend', '<button id="del">Delete</button>');
    const said = [], del = document.getElementById('del');
    del.addEventListener('click', () => Confirm.ask({ confirm: 'Delete', danger: true }).then(yes => said.push(yes)));
    press(del, 1); press(box(), 2); press(box().querySelector('[data-answer="yes"]'), 3);
    await Promise.resolve();
    expect([said, !!box()]).toEqual([[], true]);
    answer('yes');
    await Promise.resolve();
    expect(said).toEqual([true]);
    del.remove();
  });

  it('puts focus on Cancel for a destructive question, and back where it was after', async () => {
    const btn = document.createElement('button');
    document.body.appendChild(btn);
    btn.focus();
    const p = Confirm.ask({ danger: true });
    expect(document.activeElement.dataset.answer).toBe('no');
    answer('no');
    await p;
    expect(document.activeElement).toBe(btn);
    btn.remove();
  });

  // A connector's question comes by itself, over a chat scrolled on since:
  // answering it went back up to the button pressed last.
  it('leaves the page where it is scrolled to', async () => {
    const btn = document.createElement('button');
    document.body.appendChild(btn);
    btn.focus();
    const focus = vi.spyOn(btn, 'focus');
    document.dispatchEvent(new Event('pointerdown'));
    const p = Confirm.ask({ unasked: true });
    answer('no');
    await p;
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true, focusVisible: false });
    // Answered by key, it is framed again there (Safari leaves the frame out).
    const q = Confirm.ask({});
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    answer('yes');
    await q;
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true, focusVisible: true });
    btn.remove();
  });

  it('has no button in focus when it comes up by itself, so a key meant for a message answers nothing', async () => {
    const typing = document.createElement('textarea');
    document.body.appendChild(typing); typing.focus();
    const said = vi.fn();
    Confirm.ask({ title: 'Let NICE send an email?', confirm: 'Allow once', cancel: 'Deny', unasked: true }).then(said);
    const at = () => document.activeElement;
    expect(at()).toBe(box().querySelector('.confirm-box'));
    // Tab goes to a button from there, and Shift+Tab to the last, not out of the box.
    at().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(at().dataset.answer).toBe('yes');
    await Promise.resolve();
    expect(said).not.toHaveBeenCalled();
    answer('no');
    await Promise.resolve();
    expect(said).toHaveBeenCalledWith(false);
    expect(at()).toBe(typing);
    typing.remove();
  });
});

describe('A question asked from a window', () => {
  let win;
  const shut = () => { win.removeAttribute('open'); win.remove(); win.dispatchEvent(new Event('close')); };
  const esc = () => { const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; };
  beforeEach(() => {
    win = document.createElement('dialog');
    win.setAttribute('open', '');
    document.body.appendChild(win);
  });
  afterEach(() => win.remove());

  it('is in that window, which covers the page', async () => {
    const p = Confirm.ask({ title: 'Take it out?' });
    expect(win.contains(box())).toBe(true);
    answer('yes');
    await expect(p).resolves.toBe(true);
    // The page is where the next one goes, once the window is gone.
    shut();
    const next = Confirm.ask({});
    expect(box().parentNode).toBe(document.body);
    answer('no');
    await next;
  });

  it('stays to be answered when the window closes under it', async () => {
    const p = Confirm.ask({ title: 'Send the email?', unasked: true });
    shut();
    expect(box().parentNode).toBe(document.body);
    expect(esc()).toBe(true);
    await expect(p).resolves.toBe(false);
    expect(esc()).toBe(false);
  });
});

describe('Two questions at once', () => {
  const title = () => box() && box().querySelector('#confirm-title').textContent;
  afterEach(() => { vi.useRealTimers(); });

  // The second took the place of the first, and the model was told that the
  // user had said no.
  it('are asked one after the other, and nobody has said no to the first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const said = vi.fn();
    const first = Confirm.ask({ title: 'Send from one chat?', unasked: true });
    const second = Confirm.ask({ title: 'Send from the other?', unasked: true });
    first.then(said);
    await Promise.resolve();
    expect(document.querySelectorAll('.confirm-overlay')).toHaveLength(1);
    expect(title()).toBe('Send from one chat?');
    expect(said).not.toHaveBeenCalled();
    answer('yes');
    await expect(first).resolves.toBe(true);
    expect(title()).toBe('Send from the other?');
    // The second press of a double click was meant for the first.
    answer('yes');
    expect(title()).toBe('Send from the other?');
    vi.setSystemTime(Date.now() + 1000);
    answer('no');
    await expect(second).resolves.toBe(false);
    expect(box()).toBeNull();
  });
});

describe('Leaving the page under a question', () => {
  const here = location.hash;
  afterEach(() => history.replaceState(null, '', here || '#'));
  const go = (h) => { location.hash = h; window.dispatchEvent(new HashChangeEvent('hashchange')); };

  it('answers no to one still waiting its turn as well', async () => {
    const first = Confirm.ask({ title: 'Send the email?', unasked: true });
    const second = Confirm.ask({ title: 'Delete the chat?' });
    go('#/usage');
    expect(box().querySelector('#confirm-title').textContent).toBe('Send the email?');
    answer('yes');
    await expect(first).resolves.toBe(true);
    await expect(second).resolves.toBe(false);
    expect(box()).toBeNull();
  });

  it('answers no: it was about the page that is gone', async () => {
    const p = Confirm.ask({ title: 'Reset the look and settings?' });
    go('#/usage');
    await expect(p).resolves.toBe(false);
    expect(box()).toBeNull();
  });

  it('leaves one that came up by itself, which a chat still waits for', async () => {
    const p = Confirm.ask({ title: 'Send the email?', unasked: true });
    go('#/models');
    expect(box()).toBeTruthy();
    answer('yes');
    await expect(p).resolves.toBe(true);
  });
});

it('keeps every deployment file inert, readable and keyboard accessible', async () => {
  const content = '<img src="https://fixture.invalid/image" onerror="fail()">' + 'a'.repeat(400);
  const response = Confirm.ask({ unasked: true, files: [{ path: 'index.html', content }, { path: 'site.js', content: '2' }] });
  const summaries = [...box().querySelectorAll('summary')];
  expect(summaries.map(s => s.textContent)).toEqual(['index.html', 'site.js']);
  expect(box().querySelector('img')).toBeNull();
  expect(box().querySelector('pre').textContent).toBe(content);
  summaries[0].click();
  expect(box().querySelector('details').open).toBe(true);
  box().querySelector('[data-answer=yes]').focus();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  expect(document.activeElement).toBe(summaries[0]);
  answer('no');
  await expect(response).resolves.toBe(false);
});
