/**
 * WalletView render tests — first consumer of the view-harness helper.
 *
 * Pins the billing surface that real money flows through: plan/add-on cards,
 * Pro-gated token-balance + top-up sections, the past-due and self-host
 * banners, per-pool balance math, the transaction ledger, and that each
 * billing button dispatches the right Subscription call.
 *
 * Loads the REAL Subscription + StripeConfig libs (so PLANS / ADDONS / top-up
 * data never drift from production) and overrides only the methods a test
 * needs to control (isPro / getAddons / paywallEnabled / getSubscription) plus
 * spies on the action methods.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/stripe-config.js'); // real top-up catalog
loadModule('lib/subscription.js');  // real PLANS / ADDONS
loadModule('lib/model-catalog.js'); // real model names for the usage table
loadModule('lib/llm-config.js');
loadModule('views/wallet.js');

/** Override the controllable surface of the real Subscription lib. */
function configureSub({ isPro = false, addons = [], paywall = true, sub = null } = {}) {
  Subscription.isPro = () => isPro;
  Subscription.getAddons = () => addons;
  Subscription.paywallEnabled = () => paywall;
  Subscription.getSubscription = async () => sub;
  Subscription.subscribe = vi.fn(async () => {});
  Subscription.openBillingPortal = vi.fn(async () => {});
  Subscription.setAddon = vi.fn(async () => {});
  Subscription.buyTopUp = vi.fn(async () => {});
}

// A token_balance must exist in State or render's _awaitBalance polls for 3s.
const BAL = (pools = {}) => ({ pools });

beforeEach(() => {
  configureSub();              // default: free user, paywall on
  globalThis.SB.client = null; // offline by default
});

describe('WalletView', () => {
  it('exposes the title "Billing"', () => {
    expect(WalletView.title).toBe('Billing');
  });

  it('renders the wallet shell without throwing (free user)', async () => {
    const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
    expect(el.querySelector('.wallet-wrap')).toBeTruthy();
    expect(el.innerHTML.length).toBeGreaterThan(0);
  });

  it('always renders the four plan + add-on cards', async () => {
    const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
    expect(el.querySelectorAll('.wallet-plan-card').length).toBe(4);
    expect(el.querySelector('[data-plan="free"]')).toBeTruthy();
    expect(el.querySelector('[data-plan="pro"]')).toBeTruthy();
    expect(el.querySelector('[data-addon="claude"]')).toBeTruthy();
    expect(el.querySelector('[data-addon="premium"]')).toBeTruthy();
  });

  describe('free user', () => {
    beforeEach(() => configureSub({ isPro: false }));

    it('offers "Upgrade to Pro" and hides "Cancel Pro"', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('[data-action="subscribe-pro"]')).toBeTruthy();
      expect(el.querySelector('[data-action="cancel-pro"]')).toBeNull();
    });

    it('hides the token-balance section (Pro-gated)', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('.wallet-balance-grid')).toBeNull();
    });

    it('locks top-ups behind a Pro note instead of a grid', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('.wallet-locked-note')).toBeTruthy();
      expect(el.querySelector('.wallet-topup-grid')).toBeNull();
    });

    it('disables the add-on buttons with "Pro required"', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const claudeBtn = el.querySelector('[data-addon="claude"] button');
      expect(claudeBtn.disabled).toBe(true);
      expect(claudeBtn.textContent).toContain('Pro required');
    });
  });

  describe('Pro user (no add-ons)', () => {
    beforeEach(() => configureSub({ isPro: true, addons: [] }));

    it('offers "Cancel Pro" and hides "Upgrade"', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('[data-action="cancel-pro"]')).toBeTruthy();
      expect(el.querySelector('[data-action="subscribe-pro"]')).toBeNull();
    });

    it('renders the standard pool balance only', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const cards = el.querySelectorAll('.wallet-balance-card');
      expect(cards.length).toBe(1);
      // Scope to the balance labels — the add-on card desc ("500 Claude
      // tokens/month") always renders and would falsely match innerHTML.
      const labels = [...el.querySelectorAll('.wallet-balance-label')].map(n => n.textContent);
      expect(labels).toContain('Standard tokens');
      expect(labels).not.toContain('Claude tokens');
    });

    it('shows standard top-ups but not claude/premium ones', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const packs = el.querySelectorAll('.wallet-package');
      expect(packs.length).toBeGreaterThan(0);
      expect(el.querySelector('.wallet-package--standard')).toBeTruthy();
      expect(el.querySelector('.wallet-package--claude')).toBeNull();
    });

    it('offers to add the Claude add-on', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const btn = el.querySelector('[data-action="add-claude"]');
      expect(btn).toBeTruthy();
      expect(btn.disabled).toBe(false);
    });

    it('computes pool totals from allowance − used + purchased', async () => {
      const pools = { standard: { allowance: 1000, used: 200, purchased: 50 } };
      const { el } = await mountView(WalletView, { state: { token_balance: BAL(pools) } });
      const num = el.querySelector('.wallet-balance-num');
      expect(num.textContent).toBe('850'); // (1000-200) + 50
      expect(el.querySelector('.wallet-balance-breakdown').textContent).toContain('800');
    });
  });

  describe('Pro user with the Claude add-on', () => {
    beforeEach(() => configureSub({ isPro: true, addons: ['claude'] }));

    it('renders the claude pool balance', async () => {
      const pools = { standard: {}, claude: { allowance: 500, used: 0, purchased: 0 } };
      const { el } = await mountView(WalletView, { state: { token_balance: BAL(pools) } });
      const labels = [...el.querySelectorAll('.wallet-balance-label')].map(n => n.textContent);
      expect(labels).toContain('Claude tokens'); // the pool-balance card, not the add-on desc
      expect(el.querySelectorAll('.wallet-balance-card').length).toBe(2); // standard + claude
    });

    it('offers to cancel the claude add-on (own Stripe subscription)', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const btn = el.querySelector('[data-action="cancel-claude"]');
      expect(btn).toBeTruthy();
      expect(btn.textContent).toContain('Cancel add-on');
    });

    it('surfaces claude top-up packages', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('.wallet-package--claude')).toBeTruthy();
    });
  });

  describe('balance at a glance', () => {
    it('lists only the pools the user holds tokens in', () => {
      const parts = WalletView.balanceParts(BAL({
        standard: { allowance: 1000, used: 200, purchased: 50 },
        claude: { allowance: 0, used: 0, purchased: 0 },
      }));
      expect(parts).toEqual([{ pool: 'standard', label: 'Standard', left: 850 }]);
      expect(WalletView.balanceParts(null)).toEqual([]);
    });

    it('puts the balance in the page header', async () => {
      configureSub({ isPro: true });
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      try {
        await mountView(WalletView, { state: { token_balance: BAL({ standard: { allowance: 1000, used: 0, purchased: 0 } }) } });
        expect(slot.textContent).toContain('1,000');
        expect(slot.textContent).toContain('tokens left');
      } finally {
        delete Router.headActions;
      }
    });

    it('says how long the balance lasts at the recent pace', () => {
      const now = Date.parse('2026-12-03T12:00:00Z');
      expect(WalletView.paceText(100, 0, now, now)).toContain('No tokens spent');
      expect(WalletView.paceText(0, 40, now - 86400000, now)).toBe('All of it is used.');
      expect(WalletView.paceText(100, 50, NaN, now)).toContain('At this pace');
      expect(WalletView.paceText(5, 300, now - 30 * 86400000, now)).toContain('within a day');
      expect(WalletView.paceText(100000, 1, now - 30 * 86400000, now)).toContain('over a year');
      // 300 left at 10 a day (300 over 30 days) lasts 30 days: early January.
      expect(WalletView.paceText(300, 300, now - 30 * 86400000, now)).toBe('At this pace, it lasts until about Jan 2, 2027.'); // next year, so it says which
      // One busy day counts as a day, not as a thirtieth of a month.
      expect(WalletView.paceText(100, 50, now - 3600000, now)).toBe('At this pace, it lasts until about Dec 5.');
    });
  });

  describe('banners', () => {
    it('shows the past-due recovery banner for a past_due subscriber', async () => {
      configureSub({ isPro: false, sub: { status: 'past_due' } });
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('.wallet-past-due-banner')).toBeTruthy();
      expect(el.querySelector('[data-action="fix-billing"]')).toBeTruthy();
    });

    it('shows the self-host banner when the paywall is disabled', async () => {
      configureSub({ isPro: true, addons: ['claude', 'premium'], paywall: false });
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('.wallet-self-host-banner')).toBeTruthy();
    });

    it('omits both banners in the normal Pro case', async () => {
      configureSub({ isPro: true });
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('.wallet-past-due-banner')).toBeNull();
      expect(el.querySelector('.wallet-self-host-banner')).toBeNull();
    });
  });

  describe('transaction ledger', () => {
    it('renders the section only when a user is present', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('#wallet-transactions')).toBeNull();

      const r = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL() } });
      expect(r.el.querySelector('#wallet-transactions')).toBeTruthy();
    });

    const LEDGER = [
      { type: 'topup', pool: 'standard', amount: 1000, balance_after: 1000, model: null, metadata: {}, created_at: new Date(Date.now() - 5 * 86400000).toISOString() },
      { type: 'debit', pool: 'standard', amount: 3, balance_after: 997, model: 'claude-4-6-sonnet', metadata: {}, created_at: new Date(Date.now() - 86400000).toISOString() },
      { type: 'debit', pool: 'standard', amount: 3, balance_after: 994, model: 'claude-4-6-sonnet', metadata: {}, created_at: new Date(Date.now() - 3600000).toISOString() },
      { type: 'debit', pool: 'standard', amount: 1, balance_after: 993, model: null, metadata: { source: 'nice-tts' }, created_at: new Date().toISOString() },
      { type: 'debit', pool: 'standard', amount: 9, balance_after: 0, model: 'gpt-5-mini', metadata: {}, created_at: new Date(Date.now() - 40 * 86400000).toISOString() },
      { type: 'refund', pool: 'standard', amount: 500, balance_after: 493, model: null, metadata: {}, created_at: new Date().toISOString() },
    ];
    // A chainable stand-in for the Supabase query builder: records the
    // filters, then answers like PostgREST (row cap included) when awaited.
    function fakeLedger(rows, { cap = 1000 } = {}) {
      return {
        from: () => {
          const q = { types: null, notTypes: null, since: null, range: null, lim: null };
          const b = {
            select: () => b,
            in: (_c, v) => { q.types = v; return b; },
            not: (_c, _op, v) => { q.notTypes = v.replace(/[()]/g, '').split(','); return b; },
            gte: (_c, v) => { q.since = v; return b; },
            order: () => b,
            range: (a, z) => { q.range = [a, z]; return b; },
            limit: (n) => { q.lim = n; return b; },
            then: (res, rej) => {
              let out = rows
                .filter(r => !q.types || q.types.includes(r.type))
                .filter(r => !q.notTypes || !q.notTypes.includes(r.type))
                .filter(r => !q.since || r.created_at >= q.since)
                .sort((x, y) => (x.created_at < y.created_at ? 1 : -1));
              out = q.range ? out.slice(q.range[0], q.range[1] + 1) : out;
              out = out.slice(0, Math.min(q.lim ?? cap, cap));
              return Promise.resolve({ data: out, error: null }).then(res, rej);
            },
          };
          return b;
        },
      };
    }
    const withLedger = async (fn, rows = LEDGER) => {
      globalThis.SB.client = fakeLedger(rows);
      try {
        const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL() } });
        await new Promise(r => setTimeout(r, 0)); // _loadTransactions is fire-and-forget
        await new Promise(r => setTimeout(r, 0));
        await fn(el);
      } finally {
        globalThis.SB.client = null;
      }
    };

    it('groups the last 30 days of spend by model', async () => {
      configureSub({ isPro: true });
      await withLedger(async (el) => {
        const usage = el.querySelector('#wallet-usage');
        const rows = usage.querySelectorAll('.wallet-usage-row:not(.wallet-usage-head)');
        expect(rows.length).toBe(2); // Sonnet + Voice; the 40-day-old GPT debit is out of range
        expect(rows[0].textContent).toContain('Claude Sonnet 5.5');
        expect(rows[0].textContent).toContain('6');
        expect(usage.textContent).toContain('Voice');
        expect(usage.querySelector('.wallet-usage-total').textContent).toBe('7');
        expect(usage.textContent).not.toContain('gpt-5-mini');
      });
    });

    it('counts a month past the 1,000-row cap and still shows the purchases', async () => {
      configureSub({ isPro: true });
      const busy = Array.from({ length: 1500 }, (_, i) => ({
        type: 'debit', pool: 'standard', amount: 1, model: 'gpt-5-mini', metadata: {},
        created_at: new Date(Date.now() - i * 60000).toISOString(),
      }));
      busy.push({ type: 'topup', pool: 'standard', amount: 2500, model: null, metadata: {}, created_at: new Date(Date.now() - 10 * 86400000).toISOString() });
      await withLedger(async (el) => {
        expect(el.querySelector('#wallet-usage .wallet-usage-total').textContent).toBe('1,500');
        expect(el.querySelectorAll('#wallet-transactions .wallet-tx-row').length).toBe(1);
        expect(el.querySelector('#wallet-transactions').textContent).toContain('Top-up');
      }, busy);
    });

    it('lists purchases, allowances and refunds in History, not spend', async () => {
      configureSub({ isPro: true });
      await withLedger(async (el) => {
        const rows = el.querySelectorAll('#wallet-transactions .wallet-tx-row');
        expect(rows.length).toBe(2); // top-up + refund
        expect(el.querySelector('#wallet-transactions .tx-credit').textContent).toBe('+1,000');
        expect(el.querySelector('#wallet-transactions .tx-debit').textContent).toBe('-500');
        expect(el.querySelector('#wallet-transactions').textContent).not.toContain('Sonnet');
      });
    });

    it('shows the offline note when there is no DB client', async () => {
      const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL() } });
      await new Promise(r => setTimeout(r, 0));
      expect(el.querySelector('#wallet-transactions').textContent).toContain('Sign in to see');
      expect(el.querySelector('#wallet-usage').textContent).toContain('Sign in to see');
    });
  });

  describe('billing actions', () => {
    it('subscribe-pro click calls Subscription.subscribe("pro")', async () => {
      configureSub({ isPro: false });
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      el.querySelector('[data-action="subscribe-pro"]').click();
      expect(Subscription.subscribe).toHaveBeenCalledWith('pro');
    });

    it('cancel-pro click opens the pro billing portal', async () => {
      configureSub({ isPro: true });
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      el.querySelector('[data-action="cancel-pro"]').click();
      expect(Subscription.openBillingPortal).toHaveBeenCalledWith('pro');
    });

    it('buy-topup click calls Subscription.buyTopUp with the pack id', async () => {
      configureSub({ isPro: true });
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const buyBtn = el.querySelector('.wallet-buy-btn[data-topup-id]');
      const id = buyBtn.dataset.topupId;
      buyBtn.click();
      expect(Subscription.buyTopUp).toHaveBeenCalledWith(id);
    });

    it('guards against double-click double-charge by disabling the button', async () => {
      configureSub({ isPro: false });
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const btn = el.querySelector('[data-action="subscribe-pro"]');
      btn.click();
      btn.click(); // second click while disabled is a no-op
      expect(btn.disabled).toBe(true);
      expect(Subscription.subscribe).toHaveBeenCalledTimes(1);
    });
  });
});
