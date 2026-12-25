/**
 * Back from the checkout (UpgradeModal.checkReturn). Its address can be
 * written by anyone, so the amount in it is said only in the tab that
 * started that purchase, once.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule } from './helpers/view-harness.js';

installViewMocks();
loadModule('lib/upgrade-modal.js');

const back = (hash) => {
  globalThis.Notify = { send: vi.fn() };
  location.hash = hash;
  UpgradeModal.checkReturn();
  return Notify.send.mock.calls.map(([n]) => `${n.title}: ${n.message}`);
};
beforeEach(() => sessionStorage.clear());

describe('back from the checkout', () => {
  it('names the amount to whoever started the purchase here, once, and cleans the address', () => {
    sessionStorage.setItem('nice-bought', '1000');
    expect(back('#/billing?credit=1000')).toEqual(['Credit on the way: $1,000 of credit, with any bonus, will be in your balance in a moment.']);
    expect(location.hash).toBe('#/billing');
    expect(back('#/billing?credit=1000')).toEqual(['Back from checkout: What you paid for will be in your balance in a moment.']);
  });

  it('promises no amount an address alone names', () => {
    expect(back('#/billing?credit=1000').join()).not.toContain('1,000');
    sessionStorage.setItem('nice-bought', '5');
    expect(back('#/billing?credit=1000').join()).not.toContain('1,000');
    expect(back('#/billing')).toEqual([]);
  });
});
