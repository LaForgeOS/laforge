/**
 * Confirm (lib/confirm.js): the app's own "are you sure?" box, which
 * replaces window.confirm (some windows answer it "no" unseen).
 */

import { describe, it, expect, afterEach } from 'vitest';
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
});
