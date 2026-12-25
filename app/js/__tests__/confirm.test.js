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

describe('Leaving the page under a question', () => {
  const here = location.hash;
  afterEach(() => history.replaceState(null, '', here || '#'));
  const go = (h) => { location.hash = h; window.dispatchEvent(new HashChangeEvent('hashchange')); };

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
