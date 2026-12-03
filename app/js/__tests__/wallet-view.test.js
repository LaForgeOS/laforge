/**
 * Billing (WalletView) render tests.
 *
 * Pins the page money flows through, on one token balance bought in packs:
 * the balance and its pace, the buy slider (price from TokenConfig.packPrice,
 * what it buys, one checkout per click), what a task costs, every model's
 * price, and the usage and history from the token ledger.
 *
 * Loads the REAL Subscription, TokenConfig, ModelCatalog and LLMConfig libs
 * so prices never drift, and spies only on Subscription.buyTokens.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/stripe-config.js');
loadModule('lib/subscription.js');
loadModule('lib/model-catalog.js'); // real model names
loadModule('lib/llm-config.js');
loadModule('views/wallet.js');

function configureSub({ paywall = true } = {}) {
  Subscription.paywallEnabled = () => paywall;
  Subscription.buyTokens = vi.fn(async () => true);
}

// A token_balance must exist in State or render's _awaitBalance polls for 3s.
const BAL = (purchased = 0) => ({ pools: { standard: { allowance: 0, used: 0, purchased } } });
const USER = { id: 'u1' };
// The slider's value is an index into TokenConfig.BUY_STOPS.
const at = (tokens) => String(TokenConfig.BUY_STOPS.indexOf(tokens));

beforeEach(() => {
  configureSub();
  globalThis.SB.client = null; // offline by default
});

describe('WalletView', () => {
  it('exposes the title "Billing"', () => {
    expect(WalletView.title).toBe('Billing');
  });

  it('shows no plans or add-ons anywhere', async () => {
    const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL(10) } });
    expect(el.textContent).not.toMatch(/NICE Pro|Upgrade to Pro|Cancel Pro|add-on/i); // Kimi K3.1 Pro is a model's name
    expect(el.querySelector('.wallet-plan-card')).toBeNull();
  });

  describe('balance', () => {
    it('shows the balance for a signed-in user', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL(1842) } });
      expect(el.querySelector('.wallet-balance .wallet-big').textContent).toBe('1,842 tokens');
    });

    it('asks a guest to sign in, and says the free models need no tokens', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('.wallet-signin').textContent).toContain('free models need no tokens');
      expect(el.querySelector('[data-action="sign-in"]')).toBeTruthy();
      expect(el.querySelector('#wallet-usage')).toBeNull();
    });

    it('puts the balance in the page header for a signed-in user', async () => {
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      try {
        await mountView(WalletView, { state: { user: USER, token_balance: BAL(300) } });
        expect(slot.textContent).toBe('300 tokens');
      } finally {
        delete Router.headActions;
      }
    });

    it('gives the account menu one balance', () => {
      expect(WalletView.balanceParts(BAL(850))).toEqual([{ pool: 'standard', label: 'Tokens', left: 850 }]);
      expect(WalletView.balanceParts(null)).toEqual([]);
    });

    it('says how long the balance lasts at the recent pace', () => {
      const now = Date.parse('2026-12-03T12:00:00Z');
      expect(WalletView.paceText(100, 0, now, now)).toContain('No tokens spent');
      expect(WalletView.paceText(0, 40, now - 86400000, now)).toBe('All of it is used.');
      expect(WalletView.paceText(5, 300, now - 30 * 86400000, now)).toContain('within a day');
      expect(WalletView.paceText(100000, 1, now - 30 * 86400000, now)).toContain('over a year');
      expect(WalletView.paceText(300, 300, now - 30 * 86400000, now)).toBe('At this pace, it lasts until about Jan 2, 2027.');
      expect(WalletView.paceText(100, 50, now - 3600000, now)).toBe('At this pace, it lasts until about Dec 5.');
      expect(WalletView.paceText(100, 50, NaN, now)).toContain('At this pace');
    });
  });

  describe('buying tokens', () => {
    it('starts on the middle pack, priced by TokenConfig', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      expect(el.querySelector('#wallet-slider').value).toBe(at(1100));
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$25.00');
      expect(el.querySelector('#wallet-buy').textContent).toBe('Buy 1,100 tokens');
    });

    it('reprices as the slider moves, and says what the amount buys', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const slider = el.querySelector('#wallet-slider');
      slider.value = at(2500);
      slider.dispatchEvent(new Event('input'));
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$50.00');
      expect(el.querySelector('#wallet-buy-rate').textContent).toBe('2.0¢ a token');
      const buys = el.querySelector('#wallet-buys').textContent;
      expect(buys).toContain('2,500GPT-6 Luna messages');
      expect(buys).toContain(`${Math.floor(2500 / TokenConfig.weightFor('claude-4-7-opus'))}Claude Opus 5.5 messages`);
    });

    it('spells out the saving on bigger buys, and marks the best value', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const slider = el.querySelector('#wallet-slider');
      const save = el.querySelector('#wallet-buy-save');
      slider.value = at(2500); slider.dispatchEvent(new Event('input'));
      expect(save.hidden).toBe(false);
      expect(save.textContent).toBe('Save 20%');
      slider.value = at(300); slider.dispatchEvent(new Event('input'));
      expect(save.hidden).toBe(true);
      expect(el.querySelector('.wallet-pack[data-tokens="2500"] .wallet-best').textContent).toBe('Best value');
    });

    it('reaches $1,000 at the far end', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const slider = el.querySelector('#wallet-slider');
      slider.value = slider.max;
      slider.dispatchEvent(new Event('input'));
      expect(el.querySelector('#wallet-buy-tokens').textContent).toBe('50,000');
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$1,000.00');
      el.querySelector('#wallet-buy').click();
      expect(Subscription.buyTokens).toHaveBeenCalledWith(50000);
    });

    it('jumps to a pack and marks it', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      el.querySelector('.wallet-pack[data-tokens="400"]').click();
      expect(el.querySelector('#wallet-slider').value).toBe(at(400));
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$10.00');
      expect(el.querySelector('.wallet-pack.active').dataset.tokens).toBe('400');
    });

    it('buys the slider\'s amount once per click', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const buy = el.querySelector('#wallet-buy');
      buy.click();
      buy.click(); // second click while it opens is a no-op
      expect(Subscription.buyTokens).toHaveBeenCalledTimes(1);
      expect(Subscription.buyTokens).toHaveBeenCalledWith(1100);
    });
  });

  describe('what things cost', () => {
    it('prices a task: a chat reply once, a Code task at every step', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const model = el.querySelector('#wallet-task-model');
      const kind = el.querySelector('#wallet-task-kind');
      expect(model.value).toBe('claude-4-6-sonnet');
      const w = TokenConfig.weightFor('claude-4-6-sonnet');
      expect(el.querySelector('#wallet-task-cost').textContent).toBe(`${w} tokens`);
      kind.value = '2'; // a small Code task, about 8 steps
      kind.dispatchEvent(new Event('change'));
      expect(el.querySelector('#wallet-task-cost').textContent).toBe(`${w * 8} tokens`);
      model.value = 'gemini-2-5-flash';
      model.dispatchEvent(new Event('change'));
      expect(el.querySelector('#wallet-task-cost').textContent).toBe('Free');
    });

    it('lists every model with its price, cheapest first', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const rows = [...el.querySelectorAll('.wallet-price-row')].map(r => r.children[1].textContent);
      expect(rows.length).toBe(ModelCatalog.MODEL_CATALOG.length);
      expect(rows[0]).toBe('Free');
      expect(rows.at(-1)).toBe('16 tokens');
    });
  });

  it('shows the self-host banner when the paywall is disabled', async () => {
    configureSub({ paywall: false });
    const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
    expect(el.querySelector('.wallet-self-host-banner')).toBeTruthy();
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
      const busy = Array.from({ length: 1500 }, (_, i) => ({
        type: 'debit', pool: 'standard', amount: 1, model: 'gpt-5-mini', metadata: {},
        created_at: new Date(Date.now() - i * 60000).toISOString(),
      }));
      busy.push({ type: 'topup', pool: 'standard', amount: 2500, model: null, metadata: {}, created_at: new Date(Date.now() - 10 * 86400000).toISOString() });
      await withLedger(async (el) => {
        expect(el.querySelector('#wallet-usage .wallet-usage-total').textContent).toBe('1,500');
        expect(el.querySelectorAll('#wallet-transactions .wallet-tx-row').length).toBe(1);
        expect(el.querySelector('#wallet-transactions').textContent).toContain('Bought 2,500 tokens');
      }, busy);
    });

    it('shows what a purchase cost in History', async () => {
      const rows = [{ type: 'topup', pool: 'standard', amount: 1100, model: null, metadata: { kind: 'tokens', tokens: 1100, cents: 2500 }, created_at: new Date().toISOString() }];
      await withLedger(async (el) => {
        const hist = el.querySelector('#wallet-transactions').textContent;
        expect(hist).toContain('Bought 1,100 tokens');
        expect(hist).toContain('$25.00');
      }, rows);
    });

    it('says when the balance is running low, in the card and the header', async () => {
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      const rows = Array.from({ length: 6 }, (_, i) => ({ type: 'debit', pool: 'standard', amount: 8, model: 'claude-4-7-opus', metadata: {}, created_at: new Date(Date.now() - i * 86400000).toISOString() }));
      globalThis.SB.client = fakeLedger(rows);
      try {
        const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL(20) } });
        await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
        expect(el.querySelector('#wallet-low').hidden).toBe(false);
        expect(el.querySelector('#wallet-low-text').textContent).toContain('Running low');
        expect(slot.querySelector('.status-dot')).toBeTruthy();
      } finally {
        globalThis.SB.client = null;
        delete Router.headActions;
      }
    });

    it('clears the low prompt when a purchase lands while the page is open', async () => {
      const rows = Array.from({ length: 6 }, (_, i) => ({ type: 'debit', pool: 'standard', amount: 8, model: 'claude-4-7-opus', metadata: {}, created_at: new Date(Date.now() - i * 86400000).toISOString() }));
      globalThis.SB.client = fakeLedger(rows);
      try {
        const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL(20) } });
        await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
        expect(el.querySelector('#wallet-low').hidden).toBe(false);
        State.set('token_balance', BAL(2500));
        expect(el.querySelector('#wallet-low').hidden).toBe(true);
        expect(el.querySelector('.wallet-balance .wallet-big').textContent).toBe('2,500 tokens');
      } finally {
        globalThis.SB.client = null;
        WalletView.destroy();
      }
    });

    it("never shows one account's pace or models to the next, or to a guest", async () => {
      const rows = Array.from({ length: 10 }, (_, i) => ({ type: 'debit', pool: 'standard', amount: 3, model: 'grok-4-3', metadata: {}, created_at: new Date(Date.now() - i * 86400000).toISOString() }));
      await withLedger(async (el) => {
        expect(el.querySelector('#wallet-buys-pace').hidden).toBe(false);
      }, rows);
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      try {
        const { el } = await mountView(WalletView, { state: { token_balance: BAL() } }); // signed out
        expect(el.querySelector('#wallet-buys-pace').hidden).toBe(true);
        expect(el.querySelector('#wallet-buys').textContent).not.toContain('Grok');
        expect(slot.querySelector('.status-dot')).toBeNull();
      } finally {
        delete Router.headActions;
      }
    });

    it('keeps quiet with a healthy balance, and says when nothing was spent', async () => {
      await withLedger(async (el) => {
        expect(el.querySelector('#wallet-low').hidden).toBe(true);
        expect(el.querySelector('#wallet-used').textContent).toBe('No usage yet');
      }, []);
    });

    it('tells you how long a buy lasts at your pace, with your own models first', async () => {
      const rows = Array.from({ length: 10 }, (_, i) => ({ type: 'debit', pool: 'standard', amount: 3, model: 'grok-4-3', metadata: {}, created_at: new Date(Date.now() - i * 86400000).toISOString() }));
      await withLedger(async (el) => {
        const pace = el.querySelector('#wallet-buys-pace');
        expect(pace.hidden).toBe(false);
        expect(pace.textContent).toMatch(/At your pace .* that lasts about/);
        expect(el.querySelector('#wallet-buys .wallet-buys-item').textContent).toContain('Grok 4.7 messages');
      }, rows);
    });

    it('lists purchases and refunds in History, not spend', async () => {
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

});
