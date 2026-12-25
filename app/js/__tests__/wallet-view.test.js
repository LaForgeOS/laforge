/**
 * Credit (WalletView) render tests, and Usage (UsageView), which reads and
 * draws through it.
 *
 * Pins the page money flows through, on one balance in dollars (billing by
 * real tokens): the balance and its pace, the buy slider (whole dollars with
 * TokenConfig.bonusCents, what it buys, one checkout per click), what a task
 * costs, every model's price per 1M tokens, and the usage and history from
 * the credit ledger (credit_transactions).
 *
 * Loads the REAL Subscription, TokenConfig, ModelCatalog and LLMConfig libs
 * so prices never drift, and spies only on Subscription.buyCredit.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installViewMocks, loadModule, mountView } from './helpers/view-harness.js';

const mocks = installViewMocks();
loadModule('lib/stripe-config.js');
loadModule('lib/subscription.js');
loadModule('lib/model-catalog.js'); // real model names
loadModule('lib/llm-config.js');
loadModule('lib/chat-image.js');
loadModule('views/wallet.js');
loadModule('views/usage.js');

function configureSub({ paywall = true } = {}) {
  Subscription.paywallEnabled = () => paywall;
  Subscription.buyCredit = vi.fn(async () => true);
}

// A token_balance must exist in State or render's _awaitBalance polls for 3s.
// The credit_balances row, in micros (1,000,000 = $1).
const BAL = (micros = 0, held = 0) => ({ balance_micros: micros, held_micros: held, lifetime_purchased_micros: micros });
const USER = { id: 'u1' };
// The slider's value is an index into TokenConfig.BUY_STOPS.
const at = (dollars) => String(TokenConfig.BUY_STOPS.indexOf(dollars));

beforeEach(() => {
  configureSub();
  globalThis.SB.client = null; // offline by default
});

describe('WalletView', () => {
  it('exposes the title "Credit"', () => {
    expect(WalletView.title).toBe('Credit');
  });

  it('paints nothing once the page is left while the balance is still loading', async () => {
    vi.useFakeTimers();
    try {
      State._reset();
      State.set('user', USER);
      localStorage.setItem('sb-test-auth-token', '{"access_token":"x"}');
      const el = document.createElement('div');
      el.innerHTML = '<p id="next-page">Security</p>';
      const done = WalletView.render(el); // waits for a balance that hasn't come
      WalletView.destroy();               // the user moves on to another page
      await vi.advanceTimersByTimeAsync(3500);
      await done;
      expect(el.querySelector('#next-page')).not.toBeNull();
    } finally {
      localStorage.removeItem('sb-test-auth-token');
      vi.useRealTimers();
    }
  });

  it('shows no plans or add-ons anywhere', async () => {
    const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL(10_000_000) } });
    expect(el.textContent).not.toMatch(/NICE Pro|Upgrade to Pro|Cancel Pro|add-on/i); // Kimi K3.1 Pro is a model's name
    expect(el.querySelector('.wallet-plan-card')).toBeNull();
  });

  describe('balance', () => {
    it('shows the balance for a signed-in user, in dollars, less what replies hold', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL(18_420_000, 420_000) } });
      expect(el.querySelector('.wallet-balance .wallet-big').textContent).toBe('$18.00');
    });

    // A page opened by its address is drawn before the account has been read,
    // and on a slow connection that takes longer than the page waits.
    it('asks nobody to sign in while the account is read, and shows its credit once it is', async () => {
      vi.useFakeTimers();
      const el = document.createElement('div');
      try {
        State._reset();
        localStorage.setItem('nice-auth', '{"user":{"id":"u1"}}');
        WalletView.render(el);
        await vi.advanceTimersByTimeAsync(3500);
        const card = () => el.querySelector('.wallet-balance').textContent.trim();
        expect(card()).toBe('Loading…');
        State.set('token_balance', BAL(18_000_000));
        State.set('user', USER);
        await vi.advanceTimersByTimeAsync(100);
        expect(el.querySelector('.wallet-balance .wallet-big').textContent).toBe('$18.00');
        // The same account told again leaves the page, and an amount picked on it, alone.
        const drawn = el.firstElementChild;
        State.set('user', { ...USER });
        await vi.advanceTimersByTimeAsync(100);
        expect(el.firstElementChild).toBe(drawn);
        // The sign-in is over.
        localStorage.removeItem('nice-auth');
        State.set('user', null);
        await vi.advanceTimersByTimeAsync(100);
        expect(card()).toContain('Sign in');
      } finally {
        localStorage.removeItem('nice-auth');
        WalletView.destroy();
        State.destroyScoped();
        vi.useRealTimers();
      }
    });

    it('asks a guest to sign in, and says the free models need no credit', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      expect(el.querySelector('.wallet-signin').textContent).toContain('free models need no credit');
      expect(el.querySelector('[data-action="sign-in"]')).toBeTruthy();
      expect(el.querySelector('#wallet-usage')).toBeNull();
    });

    it('puts the balance in the page header for a signed-in user', async () => {
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      try {
        await mountView(WalletView, { state: { user: USER, token_balance: BAL(3_000_000) } });
        expect(slot.textContent).toBe('$3.00 credit');
      } finally {
        delete Router.headActions;
      }
    });

    it('shows the balance with the tokens it buys at the last model\'s rate', async () => {
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      try {
        await mountView(WalletView, { state: { user: USER, token_balance: BAL(5_000_000), credit_usage: { tokensIn: 1156, tokensOut: 75, micros: 300, replies: 2, lastModel: 'claude-4-6-sonnet' } } });
        const n = TokenConfig.formatTokens(TokenConfig.tokensFor('claude-4-6-sonnet', 5_000_000));
        expect(slot.textContent.replace(/\s+/g, ' ').trim()).toBe(`$5.00 credit·${n} tokens`);
        expect(slot.querySelector('[title]').title).toBe("At Claude Sonnet 5.5's rate");
      } finally {
        delete Router.headActions;
      }
    });

    it('gives the header and the example card the same tokens for the same credit and model', async () => {
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      try {
        // The slider starts at $25; its credit is what the card shows.
        const credit = 25 * 1_000_000 + TokenConfig.bonusCents(25) * 10_000;
        const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL(credit), credit_usage: { tokensIn: 10, tokensOut: 10, micros: 5, replies: 1, lastModel: 'gpt-5-mini' } } });
        const n = TokenConfig.formatTokens(TokenConfig.tokensFor('gpt-5-mini', credit));
        expect(slot.textContent).toContain(`${n} tokens`);
        expect(el.querySelector('#wallet-buys').textContent).toContain(`${n} tokenson GPT-6 Luna`);
      } finally {
        delete Router.headActions;
      }
    });

    it('shows no token count before a paid reply, whatever the chat model', async () => {
      localStorage.setItem(Utils.KEYS.chatModel, 'claude-4-7-opus');
      try {
        await mountView(WalletView, { state: { user: USER, token_balance: BAL(5_000_000), credit_usage: null } });
        expect(WalletView.tokensLeft()).toBeNull();
      } finally {
        localStorage.removeItem(Utils.KEYS.chatModel);
      }
    });

    it('shows the balance alone when no paid model has been used', async () => {
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      try {
        await mountView(WalletView, { state: { user: USER, token_balance: BAL(5_000_000), credit_usage: { tokensIn: 1156, tokensOut: 75, micros: 300, replies: 2, lastModel: null } } });
        expect(slot.textContent.replace(/\s+/g, ' ').trim()).toBe('$5.00 credit');
      } finally {
        delete Router.headActions;
      }
    });

    it('says how long the balance lasts at the recent pace', () => {
      const now = Date.parse('2026-12-03T12:00:00Z');
      const $ = (d) => d * 1_000_000;
      expect(WalletView.paceText($(1), 0, now, now)).toBe('Nothing spent in the last 30 days.');
      expect(WalletView.paceText(0, $(0.4), now - 86400000, now)).toBe('All of it is used.');
      expect(WalletView.paceText($(0.05), $(3), now - 30 * 86400000, now)).toContain('within a day');
      expect(WalletView.paceText($(1000), $(0.01), now - 30 * 86400000, now)).toContain('over a year');
      expect(WalletView.paceText($(3), $(3), now - 30 * 86400000, now)).toBe('At this pace, it lasts until about Jan 2, 2027.');
      expect(WalletView.paceText($(1), $(0.5), now - 3600000, now)).toBe('At this pace, it lasts until about Dec 5.');
      expect(WalletView.paceText($(1), $(0.5), NaN, now)).toContain('At this pace');
    });
  });

  describe('adding credit', () => {
    it('starts on $25, with its bonus from TokenConfig', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      expect(el.querySelector('#wallet-slider').value).toBe(at(25));
      expect(el.querySelector('#wallet-buy-tokens').textContent).toBe('$25');
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$27.50');
      expect(el.querySelector('#wallet-buy-save').textContent).toBe('+$2.50 bonus');
      expect(el.querySelector('#wallet-buy').textContent).toBe('Add $25 of credit');
    });

    it('recomputes as the slider moves, and says what the amount buys', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const slider = el.querySelector('#wallet-slider');
      slider.value = at(50);
      slider.dispatchEvent(new Event('input'));
      expect(slider.getAttribute('aria-valuetext')).toBe('$50');
      const credit = 50 * 1_000_000 + TokenConfig.bonusCents(50) * 10_000;
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$62.50');
      const buys = el.querySelector('#wallet-buys').textContent;
      // Led by text tokens at the same blend as the header and the menu, a
      // message 400 of them
      // (TokenConfig.tokensFor), the messages under them.
      const tok = (id) => TokenConfig.formatTokens(TokenConfig.tokensFor(id, credit));
      expect(buys).toContain(`${tok('gpt-5-mini')} tokenson GPT-6 Luna \u00b7 about 391,000 messages`);
      expect(buys).toContain(`${tok('claude-4-7-opus')} tokenson Claude Opus 5.5 \u00b7 about 9,770 messages`);
      expect(tok('gpt-5-mini')).toBe('156.3M');
    });

    it('shows the bonus only past $10, and marks the pack with the most', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const slider = el.querySelector('#wallet-slider');
      const save = el.querySelector('#wallet-buy-save');
      slider.value = at(40); slider.dispatchEvent(new Event('input'));
      expect(save.hidden).toBe(false);
      expect(save.textContent).toBe('+$7.60 bonus');
      slider.value = at(10); slider.dispatchEvent(new Event('input'));
      expect(save.hidden).toBe(true);
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$10.00');
      expect(el.querySelector('.wallet-pack[data-dollars="100"] .wallet-best').textContent).toBe('Most bonus');
      expect(el.querySelectorAll('.wallet-best').length).toBe(1);
    });

    it('runs from $5 to $1,000', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const slider = el.querySelector('#wallet-slider');
      slider.value = '0';
      slider.dispatchEvent(new Event('input'));
      expect(el.querySelector('#wallet-buy-tokens').textContent).toBe('$5');
      slider.value = slider.max;
      slider.dispatchEvent(new Event('input'));
      expect(el.querySelector('#wallet-buy-tokens').textContent).toBe('$1,000');
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$1,250.00');
      el.querySelector('#wallet-buy').click();
      expect(Subscription.buyCredit).toHaveBeenCalledWith(1000);
    });

    it('jumps to a pack and marks it', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      expect([...el.querySelectorAll('.wallet-pack')].map(b => Number(b.dataset.dollars))).toEqual(TokenConfig.PACKS);
      el.querySelector('.wallet-pack[data-dollars="10"]').click();
      expect(el.querySelector('#wallet-slider').value).toBe(at(10));
      expect(el.querySelector('#wallet-buy-price').textContent).toBe('$10.00');
      expect(el.querySelector('.wallet-pack.active').dataset.dollars).toBe('10');
      expect([...el.querySelectorAll('.wallet-pack[aria-pressed="true"]')].map(b => b.dataset.dollars)).toEqual(['10']);
    });

    it('has the amount picked before signing in still picked after, once', async () => {
      sessionStorage.setItem('nice-buy', '50');
      const { el } = await mountView(WalletView, { state: { user: null } });
      expect(el.querySelector('#wallet-buy').textContent).toBe('Add $25 of credit');
      State.set('token_balance', BAL());
      State.set('user', USER); // signed in in the window over the page
      await new Promise(r => setTimeout(r, 0));
      expect(el.querySelector('#wallet-buy').textContent).toBe('Add $50 of credit');
      expect(TokenConfig.BUY_STOPS[Number(el.querySelector('#wallet-slider').value)]).toBe(50);
      expect(el.querySelector('.wallet-balance .wallet-big').textContent).toBe('$0.00');
      const again = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      expect(again.el.querySelector('#wallet-buy').textContent).toBe('Add $25 of credit');
    });

    it('buys the slider\'s amount once per click', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const buy = el.querySelector('#wallet-buy');
      buy.click();
      buy.click(); // second click while it opens is a no-op
      expect(Subscription.buyCredit).toHaveBeenCalledTimes(1);
      expect(Subscription.buyCredit).toHaveBeenCalledWith(25);
    });
  });

  describe('what things cost', () => {
    it('prices a task from its token counts: a chat reply once, a Code task at every step', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const model = el.querySelector('#wallet-task-model');
      const kind = el.querySelector('#wallet-task-kind');
      expect(model.value).toBe('claude-4-6-sonnet');
      // Drawn as the app's other dropdowns are, not the browser's bare ones.
      expect([model, kind].map(s => s.className)).toEqual(['filter-select', 'filter-select']);
      // 300 in and 500 out on Sonnet ($4 / $20 per 1M).
      expect(TokenConfig.costMicros('claude-4-6-sonnet', 300, 500)).toBe(11_200);
      expect(el.querySelector('#wallet-task-cost').textContent).toBe('about $0.0112');
      expect(el.querySelector('#wallet-task-usd').textContent).toBe('about 300 tokens in and 500 out');
      kind.value = '2'; // a small Code task, about 8 steps
      kind.dispatchEvent(new Event('change'));
      expect(8 * TokenConfig.costMicros('claude-4-6-sonnet', 12000, 600)).toBe(480_000);
      expect(el.querySelector('#wallet-task-cost').textContent).toBe('about $0.48');
      expect(el.querySelector('#wallet-task-usd').textContent).toBe('8 steps of about 12,000 tokens in and 600 out');
      model.value = 'gemini-2-5-flash';
      model.dispatchEvent(new Event('change'));
      expect(el.querySelector('#wallet-task-cost').textContent).toBe('Free');
      expect(el.querySelector('#wallet-task-usd').textContent).toBe('No credit used');
    });

    it('promises no estimate the chat does not show', async () => {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL() } });
      const note = el.querySelector('.wallet-task-pick').parentNode.querySelector('.wallet-note').textContent;
      expect(note).toBe('About, from typical token counts: a reply is charged for what it really uses, thinking included. Code asks before a step over 5¢.');
    });

    it('lists every model with its price per 1M tokens, cheapest first', async () => {
      const { el } = await mountView(WalletView, { state: { token_balance: BAL() } });
      const rows = [...el.querySelectorAll('.wallet-price-row')];
      expect(rows.length).toBe(ModelCatalog.MODEL_CATALOG.length);
      expect(rows[0].children[1].textContent).toBe('Free');
      expect(rows[0].children[2].textContent).toBe('');
      expect(rows.at(-1).children[1].textContent).toBe('$16 / $80');
      expect(rows.at(-1).children[2].innerHTML).toBe(`about ${TokenConfig.formatDollars(25_600)} a short message<span class="price-long">$32 / $120 over 272K tokens</span>`);
      expect(rows.find(r => r.children[0].textContent === 'Claude Sonnet 5.5').children[2].textContent).toBe('about $0.0064 a short message');
      // Beside the tokens, what is charged by the piece.
      expect(el.querySelector('.wallet-prices').parentElement.textContent).toContain('Each web search on a paid model adds 1 to 3 cents. A picture is about 8 cents.');
      const costs = rows.map(r => {
        const m = ModelCatalog.MODEL_CATALOG.find(x => x.name === r.children[0].textContent);
        return LLMConfig.listCost(m.id);
      });
      expect(costs).toEqual([...costs].sort((x, y) => x - y));
    });
  });

  it('shows the balance and the prices in the phone apps, and sells nothing', async () => {
    vi.stubGlobal('NativeApp', { isApp: () => true });
    try {
      const { el } = await mountView(WalletView, { state: { user: USER, token_balance: BAL(12_500_000) } });
      expect(el.querySelector('.wallet-big').textContent).toBe('$12.50');
      expect(el.querySelector('.wallet-prices')).not.toBeNull();
      expect(el.querySelector('#wallet-transactions')).not.toBeNull();
      expect(el.querySelector('#wallet-slider, #wallet-buy, [data-action="buy-more"], .wallet-pack')).toBeNull();
      expect(el.textContent).not.toMatch(/add credit/i);
      const { el: out } = await mountView(WalletView, { state: { user: null, token_balance: BAL(0) } });
      expect(out.textContent).toContain('Sign in to see your balance here.');
      expect(out.textContent).not.toMatch(/add credit/i);
    } finally { vi.unstubAllGlobals(); }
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

    const ago = (ms) => new Date(Date.now() - ms).toISOString();
    const LEDGER = [
      { type: 'topup', amount_micros: 10_000_000, balance_after_micros: 10_000_000, model: null, tokens_in: null, tokens_out: null, metadata: {}, created_at: ago(5 * 86400000) },
      { type: 'charge', amount_micros: -6_400, balance_after_micros: 9_993_600, model: 'claude-4-6-sonnet', tokens_in: 100, tokens_out: 300, metadata: {}, created_at: ago(86400000) },
      { type: 'charge', amount_micros: -11_200, balance_after_micros: 9_982_400, model: 'claude-4-6-sonnet', tokens_in: 300, tokens_out: 500, metadata: {}, created_at: ago(3600000) },
      { type: 'charge', amount_micros: -1_000, balance_after_micros: 9_981_400, model: null, tokens_in: null, tokens_out: null, metadata: { source: 'nice-tts' }, created_at: ago(0) },
      { type: 'charge', amount_micros: -9_000, balance_after_micros: 0, model: 'gpt-5-mini', tokens_in: 1000, tokens_out: 1000, metadata: {}, created_at: ago(40 * 86400000) },
      { type: 'refund', amount_micros: -5_000_000, balance_after_micros: 4_981_400, model: null, tokens_in: null, tokens_out: null, metadata: {}, created_at: ago(0) },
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
    const withLedger = async (fn, rows = LEDGER, bal = BAL()) => {
      globalThis.SB.client = fakeLedger(rows);
      try {
        const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: bal } });
        await new Promise(r => setTimeout(r, 0)); // _loadTransactions is fire-and-forget
        await new Promise(r => setTimeout(r, 0));
        await fn(el);
      } finally {
        globalThis.SB.client = null;
      }
    };

    it('offers to try again when the history could not load, and keeps the button for a keyboard', async () => {
      await withLedger(async (el) => {
        const again = () => el.querySelector('#wallet-transactions button');
        const used = () => el.querySelector('#wallet-used').textContent;
        const settled = async () => { await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0)); };
        expect(el.textContent).toContain('Could not load your history.');
        expect(used()).toBe('Could not load');
        expect(again().textContent).toBe('Try again');
        again().focus(); again().click();
        expect(used()).toBe('…');
        await settled();
        expect(document.activeElement).toBe(again());
        globalThis.SB.client = fakeLedger(LEDGER);
        again().click();
        await settled();
        expect(again()).toBeNull();
        expect(el.querySelector('#wallet-transactions').textContent).toContain('$10.00');
        expect(used()).toContain('$');
      }, null);
    });

    it('prices tokens left at the shared usage, never the page\'s own read', async () => {
      // The page's read says Sonnet last; the account's (State) says Luna.
      await withLedger(async () => {
        State.set('credit_usage', { tokensIn: 10, tokensOut: 10, micros: 5, replies: 1, lastModel: 'gpt-5-mini' });
        expect(WalletView.tokensLeft().name).toBe('GPT-6 Luna');
        State.set('credit_usage', null);
        expect(WalletView.tokensLeft().name).toBe('Claude Sonnet 5.5'); // the open page's own read
        WalletView.destroy();
        expect(WalletView.tokensLeft()).toBeNull(); // gone with the page
      }, LEDGER, BAL(5_000_000));
    });

    it('says what was used in the last 30 days, and leaves the models to Usage', async () => {
      await withLedger(async (el) => {
        expect(el.querySelector('#wallet-used').textContent).toBe('$0.0186');
        expect(el.querySelector('#wallet-used-tokens').textContent).toBe('1,200 tokens · 400 in · 800 out');
        // No credit left: no "about N more tokens" line.
        expect(el.querySelector('#wallet-more-tokens').hidden).toBe(true);
        expect(el.querySelector('.wallet-usage-list')).toBeNull();
        expect(el.querySelector('.wallet-balance a[href="#/usage"]').textContent).toBe('See usage by model');
      });
    });

    describe('Usage', () => {
      const tick = () => new Promise(r => setTimeout(r, 0));
      const openUsage = async (rows, state = { user: { id: 'u1' } }) => {
        globalThis.SB.client = rows && fakeLedger(rows);
        const { el } = await mountView(UsageView, { state });
        await tick(); await tick();
        return el;
      };
      afterEach(() => { globalThis.SB.client = null; UsageView.destroy(); });

      it('groups the last 30 days of charges by model, with their tokens and cost', async () => {
        const el = await openUsage(LEDGER);
        expect(UsageView.title).toBe('Usage');
        const rows = el.querySelectorAll('.wallet-usage-row:not(.wallet-usage-head)');
        expect(rows.length).toBe(2); // Sonnet + Other; the 40-day-old GPT charge is out of range
        const cells = (r) => [...r.querySelectorAll('[role="cell"]')].map(c => c.textContent.trim());
        expect(cells(rows[0])).toEqual(['Claude Sonnet 5.5', '2', '400 in · 800 out', '$0.0176']);
        expect(cells(rows[1])).toEqual(['Other', '1', '0 in · 0 out', '$0.001']);
        expect(el.querySelector('.wallet-usage-total').textContent).toBe('$0.0186');
        expect(el.querySelector('.wallet-usage-total-label').textContent).toBe('over 3 replies · 1,200 tokens (400 in · 800 out)');
        expect(el.textContent).not.toContain('GPT-6 Luna');
      });

      it('counts a month past the 1,000-row cap', async () => {
        const busy = Array.from({ length: 1500 }, (_, i) => ({ type: 'charge', amount_micros: -1_000, model: 'gpt-5-mini', tokens_in: 10, tokens_out: 10, metadata: {}, created_at: ago(i * 60000) }));
        const el = await openUsage(busy);
        expect(el.querySelector('.wallet-usage-total').textContent).toBe('$1.50');
        expect(el.querySelector('.wallet-usage-total-label').textContent).toMatch(/^over 1,500 replies · [\d.,]+K? tokens \(/);
      });

      it('reads again when a reply elsewhere is charged', async () => {
        const rows = [...LEDGER];
        const el = await openUsage(rows);
        rows.push({ type: 'charge', amount_micros: -1_000_000, model: 'gpt-5-mini', tokens_in: 1, tokens_out: 1, metadata: {}, created_at: ago(0) });
        State.set('credit_usage', { tokensIn: 1, tokensOut: 1, micros: 1, replies: 1, lastModel: 'gpt-5-mini' });
        await tick(); await tick();
        expect(el.textContent).toContain('GPT-6 Luna');
      });

      it('reads the month once, shows the first answer to come, and never an older one over a newer', async () => {
        State.destroyScoped();
        State.set('credit_usage', { tokensIn: 0 });
        const answers = [];
        const read = vi.spyOn(WalletView, 'loadSpend').mockImplementation(() => new Promise((res, rej) => answers.push({ res, rej })));
        const drawn = vi.spyOn(WalletView, 'usageHTML').mockImplementation((s) => `<div class="wallet-usage-list">${s}</div>`);
        try {
          const el = await openUsage([]);
          expect(answers.length).toBe(1);
          const says = async () => { await tick(); return el.querySelector('#usage-models').textContent; };
          const more = () => State.set('credit_usage', { tokensIn: answers.length });
          more(); // the month's total arrives: read again
          answers[0].res('first');
          expect(await says()).toBe('first');
          more();
          answers[2].res('third');
          expect(await says()).toBe('third');
          answers[1].res('second');
          expect(await says()).toBe('third');
          more();
          answers[3].rej(new Error('down'));
          expect(await says()).toBe('third');
          more();
          State.set('user', { id: 'u2' }); // another account: a page and a read of its own
          expect(answers.length).toBe(6);
          answers[4].res('of u1');
          expect(await says()).toBe('Loading usage…');
          answers[5].res('of u2');
          expect(await says()).toBe('of u2');
        } finally { read.mockRestore(); drawn.mockRestore(); }
      });

      it('says so when nothing was spent, or the server says no', async () => {
        expect((await openUsage([])).textContent).toContain('Nothing spent in the last 30 days.');
        expect((await openUsage(null)).textContent).toContain('Could not load your usage.');
      });

      it('offers to try again when it could not load, and keeps the button for a keyboard', async () => {
        const el = await openUsage(null);
        document.body.appendChild(el);
        const again = () => el.querySelector('#usage-models button');
        expect(again().textContent).toBe('Try again');
        again().focus(); again().click();
        await tick(); await tick();
        expect(document.activeElement).toBe(again());
        globalThis.SB.client = fakeLedger(LEDGER);
        again().click();
        await tick(); await tick();
        expect(el.querySelector('.wallet-usage-total').textContent).toBe('$0.0186');
        expect(again()).toBeNull();
        el.remove();
      });

      it('asks someone signed out to sign in', async () => {
        const el = await openUsage(LEDGER, {});
        expect(el.querySelector('[data-action="sign-in"]')).toBeTruthy();
        expect(el.querySelector('.wallet-usage-row')).toBeNull();
      });
    });

    it('says about how many more tokens the credit buys on the model used last', async () => {
      await withLedger(async (el) => {
        const more = el.querySelector('#wallet-more-tokens');
        expect(more.hidden).toBe(false);
        const n = TokenConfig.tokensFor('claude-4-6-sonnet', 5_000_000);
        expect(n).toBeGreaterThan(0);
        expect(more.textContent).toBe(`About ${TokenConfig.formatTokens(n)} more tokens at Claude Sonnet 5.5's rate.`);
      }, LEDGER, BAL(5_000_000));
    });

    it('still shows the purchases after a month past the 1,000-row cap', async () => {
      const busy = Array.from({ length: 1500 }, (_, i) => ({
        type: 'charge', amount_micros: -1_000, model: 'gpt-5-mini', tokens_in: 10, tokens_out: 10, metadata: {},
        created_at: new Date(Date.now() - i * 60000).toISOString(),
      }));
      busy.push({ type: 'topup', amount_micros: 50_000_000, model: null, metadata: {}, created_at: new Date(Date.now() - 10 * 86400000).toISOString() });
      await withLedger(async (el) => {
        expect(el.querySelector('#wallet-used').textContent).toBe('$1.50');
        expect(el.querySelectorAll('#wallet-transactions .wallet-tx-row').length).toBe(1);
        expect(el.querySelector('#wallet-transactions').textContent).toContain('Added credit');
      }, busy);
    });

    it('names each kind of credit in History, with its amount', async () => {
      const now = new Date().toISOString();
      const rows = [
        { type: 'topup', amount_micros: 25_000_000, model: null, metadata: {}, created_at: now },
        { type: 'bonus', amount_micros: 2_500_000, model: null, metadata: {}, created_at: now },
        { type: 'conversion', amount_micros: 22_000_000, model: null, metadata: { tokens: 1100 }, created_at: now },
      ];
      await withLedger(async (el) => {
        const labels = [...el.querySelectorAll('#wallet-transactions .wallet-tx-label')].map(n => n.textContent);
        expect(labels).toEqual(expect.arrayContaining(['Added credit', 'Bonus credit', 'Your tokens, converted (1,100 tokens)']));
        const amounts = [...el.querySelectorAll('#wallet-transactions .wallet-tx-amount')].map(n => n.textContent.trim());
        expect(amounts).toEqual(expect.arrayContaining(['+$25.00', '+$2.50', '+$22.00']));
      }, rows);
    });

    // Six days of Opus at 5¢ a day.
    const OPUS_DAYS = () => Array.from({ length: 6 }, (_, i) => ({ type: 'charge', amount_micros: -50_000, model: 'claude-4-7-opus', tokens_in: 2500, tokens_out: 750, metadata: {}, created_at: new Date(Date.now() - i * 86400000).toISOString() }));

    it('says when the balance is running low, in the card and the header', async () => {
      const slot = document.createElement('div');
      Router.headActions = () => slot;
      globalThis.SB.client = fakeLedger(OPUS_DAYS());
      try {
        // $0.20 left at about 6¢ a day.
        const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL(200_000) } });
        await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
        expect(el.querySelector('#wallet-low').hidden).toBe(false);
        expect(el.querySelector('#wallet-low-text').textContent).toMatch(/^Running low: at this pace, about \d days? left\.$/);
        expect(slot.querySelector('.status-dot')).toBeTruthy();
      } finally {
        globalThis.SB.client = null;
        delete Router.headActions;
      }
    });

    it('says so when the credit is all gone', async () => {
      globalThis.SB.client = fakeLedger(OPUS_DAYS());
      try {
        const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL(0) } });
        await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
        expect(el.querySelector('#wallet-low').hidden).toBe(false);
        expect(el.querySelector('#wallet-low-text').textContent).toBe("You're out of credit.");
      } finally {
        globalThis.SB.client = null;
      }
    });

    it('clears the low prompt when a purchase lands while the page is open', async () => {
      globalThis.SB.client = fakeLedger(OPUS_DAYS());
      try {
        const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL(200_000) } });
        await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0));
        expect(el.querySelector('#wallet-low').hidden).toBe(false);
        State.set('token_balance', BAL(25_000_000));
        expect(el.querySelector('#wallet-low').hidden).toBe(true);
        expect(el.querySelector('.wallet-balance .wallet-big').textContent).toBe('$25.00');
      } finally {
        globalThis.SB.client = null;
        WalletView.destroy();
      }
    });

    describe('and the balance itself', () => {
      let el;
      const ticks = async () => { for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 0)); };
      const open = async (rows, state) => {
        globalThis.SB.client = fakeLedger(rows);
        localStorage.setItem('sb-test-auth-token', '{"access_token":"x"}');
        ({ el } = await mountView(WalletView, { state: { user: USER, ...state } }));
        await ticks();
      };
      const says = () => ['.wallet-balance .wallet-big', '#wallet-used', '#wallet-meter-caption', '.wallet-balance-pace', '#wallet-low'].map(q => { const n = el.querySelector(q); return n.hidden ? '' : n.textContent.trim(); });
      afterEach(() => { WalletView.destroy(); globalThis.SB.client = null; delete globalThis.NICE; localStorage.removeItem('sb-test-auth-token'); vi.useRealTimers(); });

      it('is not $0.00 when it could not be read: it says so, asks again, and shows what comes', async () => {
        globalThis.NICE = { readBalance: vi.fn() };
        await open(OPUS_DAYS(), { balance_read: false });
        expect(says()).toEqual(['Could not load', '$0.30', '', '', '']);
        expect(NICE.readBalance).toHaveBeenCalledTimes(1);
        State.set('token_balance', BAL(24_350_000));
        expect(says()).toEqual(['$24.35', '$0.30', '99% left, after $0.30 used in the last 30 days.', expect.stringContaining('At this pace'), '']);
      });

      it('is $0.00 at once for someone who never bought any', async () => {
        const began = Date.now();
        await open([], { balance_read: true });
        expect(Date.now() - began).toBeLessThan(1500);
        expect(says().slice(0, 2)).toEqual(['$0.00', 'No usage yet']);
      });

      it('lands with its purchase while the page is open, and leaves more of the history open', async () => {
        await open([], { balance_read: true });
        expect(el.querySelector('#wallet-transactions').textContent).toContain('No purchases yet.');
        const bought = { id: 'b1', type: 'topup', amount_micros: 50_000_000, model: null, metadata: {}, created_at: new Date().toISOString() };
        globalThis.SB.client = fakeLedger([bought]);
        vi.useFakeTimers();
        State.set('token_balance', BAL(50_000_000));
        expect(says()).toEqual(['$50.00', 'No usage yet', '', 'Nothing spent in the last 30 days.', '']);
        await vi.advanceTimersByTimeAsync(600);
        const row = el.querySelector('.wallet-tx-row');
        expect(row.textContent).toContain('+$50.00');
        State.set('token_balance', BAL(49_000_000)); // a reply: nothing new in the history
        await vi.advanceTimersByTimeAsync(600);
        expect(el.querySelector('.wallet-tx-row')).toBe(row);
      });
    });

    it("never shows one account's pace or models to the next, or to a guest", async () => {
      const rows = Array.from({ length: 10 }, (_, i) => ({ type: 'charge', amount_micros: -4_000, model: 'grok-4-3', tokens_in: 100, tokens_out: 300, metadata: {}, created_at: new Date(Date.now() - i * 86400000).toISOString() }));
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

    it('says one true thing of the balance, for a new account too', async () => {
      const says = async (rows, bal) => {
        let out;
        await withLedger(async (el) => { out = [el.querySelector('#wallet-meter-caption').textContent, el.querySelector('.wallet-balance-pace').textContent]; el.remove(); }, rows, bal);
        return out;
      };
      const used = (micros) => [{ type: 'charge', amount_micros: -micros, model: 'grok-4-3', metadata: {}, created_at: ago(12 * 86400000) }];
      // Nothing bought and nothing spent: $0.00 says it all.
      expect(await says([], BAL(0))).toEqual(['', '']);
      expect(await says([], BAL(5_000_000))).toEqual(['', 'Nothing spent in the last 30 days.']);
      // Credit bought 12 days ago was not there 30 days ago, and some of it is gone.
      expect((await says(used(9_620), BAL(25_000_000)))[0]).toBe('99% left, after $0.0096 used in the last 30 days.');
      expect((await says(used(5_000_000), BAL(5_000_000)))[0]).toBe('50% left, after $5.00 used in the last 30 days.');
      expect(await says(used(5_000_000), BAL(0))).toEqual(['0% left, after $5.00 used in the last 30 days.', 'All of it is used.']);
    });

    it('tells you how long a buy lasts at your pace, with your own models first', async () => {
      const rows = Array.from({ length: 10 }, (_, i) => ({ type: 'charge', amount_micros: -4_000, model: 'grok-4-3', tokens_in: 100, tokens_out: 300, metadata: {}, created_at: new Date(Date.now() - i * 86400000).toISOString() }));
      await withLedger(async (el) => {
        const pace = el.querySelector('#wallet-buys-pace');
        expect(pace.hidden).toBe(false);
        expect(pace.textContent).toMatch(/^At your pace \(about \$[\d.]+ a day\), that lasts (about|over)/);
        const first = el.querySelector('#wallet-buys .wallet-buys-item').textContent;
        expect(first).toMatch(/tokenson Grok 4.7 · about [0-9,]+ replies like yours/);
        // $25 of credit plus its bonus, at 4,000 micros a reply: 6,875, said to three figures.
        expect(first).toContain('about 6,880 replies like yours');
      }, rows);
    });

    it('counts pictures under their name, and prices no tokens by them', async () => {
      const charge = (model, i) => ({ type: 'charge', amount_micros: -77_400, model, tokens_in: 20, tokens_out: 1290, metadata: {}, created_at: ago(i * 60000) });
      const rows = [...Array.from({ length: 6 }, (_, i) => charge(ChatImage.MODEL, i)), charge('grok-4-3', 7)];
      await withLedger(async (el) => {
        const items = [...el.querySelectorAll('#wallet-buys .wallet-buys-item')].map(x => x.textContent);
        expect(items[0]).toMatch(/tokenson Grok 4.7 · about [0-9,]+ replies like yours/);
        expect(items.join()).not.toMatch(/^0 tokens|,0 tokens|image/i);
        expect(el.querySelector('#wallet-more-tokens').textContent).toMatch(/more tokens at Grok 4\.7's rate\.$/);
      }, rows, BAL(5_000_000));
      expect(WalletView.usageHTML(rows)).toContain('>Gemini 2.5 Flash Image<');
    });

    it('counts what themes\' voices spoke in characters, on one line, and not as replies', () => {
      const spoke = (model, chars) => ({ type: 'charge', amount_micros: -chars * 80, model, tokens_in: null, tokens_out: null, metadata: { source: 'voice', chars }, created_at: ago(60000) });
      const el = document.createElement('div');
      el.innerHTML = WalletView.usageHTML([spoke('eleven_flash_v2_5', 1000), spoke('eleven_v3', 234), { type: 'charge', amount_micros: -2_000, model: 'grok-4-3', tokens_in: 100, tokens_out: 100, metadata: {}, created_at: ago(60000) }]);
      const rows = [...el.querySelectorAll('.wallet-usage-row:not(.wallet-usage-head)')].map(r => [...r.querySelectorAll('[role="cell"]')].map(c => c.textContent.trim()));
      expect(rows).toEqual([['Voice', '2', '1,234 characters', '$0.0987'], ['Grok 4.7', '1', '100 in · 100 out', '$0.002']]);
      expect(el.querySelector('.wallet-usage-total-label').textContent).toBe('over 1 reply · 200 tokens (100 in · 100 out)');
    });

    it('lists purchases and refunds in History, not spend', async () => {
      await withLedger(async (el) => {
        const rows = el.querySelectorAll('#wallet-transactions .wallet-tx-row');
        expect(rows.length).toBe(2); // top-up + refund
        expect(el.querySelector('#wallet-transactions .tx-credit').textContent).toBe('+$10.00');
        expect(el.querySelector('#wallet-transactions .tx-debit').textContent).toBe('-$5.00');
        expect(el.querySelector('#wallet-transactions').textContent).toContain('Refund');
        expect(el.querySelector('#wallet-transactions').textContent).not.toContain('Sonnet');
      });
    });

    it('shows the latest 20 in History, and the rest when asked', async () => {
      const tick = () => new Promise(r => setTimeout(r, 0));
      const adds = (n) => Array.from({ length: n }, (_, i) => ({ id: 't' + i, type: 'topup', amount_micros: (i + 1) * 1_000_000, metadata: {}, created_at: ago(i * 86400000) }));
      const rows = adds(75);
      await withLedger(async (el) => {
        const shown = () => [...el.querySelectorAll('.wallet-tx-amount')].map(x => x.textContent);
        const more = () => el.querySelector('.wallet-tx-more');
        expect(shown()).toHaveLength(20);
        const real = SB.client;
        SB.client = { from: () => { throw new Error('offline'); } };
        more().click();
        await tick(); await tick();
        expect(more().textContent).toBe('Could not load. Try again');
        SB.client = real;
        // One added since, on another device, moves the rest on by one: none
        // comes twice, and pressing twice asks once.
        rows.unshift({ id: 'new', type: 'topup', amount_micros: 1_000, metadata: {}, created_at: ago(-1000) });
        more().click(); more().click();
        await tick(); await tick();
        expect(shown()).toHaveLength(69);
        expect(new Set(shown()).size).toBe(69);
        more().focus();
        more().click();
        await tick(); await tick();
        expect(shown().at(-1)).toBe('+$75.00');
        expect(shown()).toHaveLength(75);
        expect(more()).toBeNull();
        // The button that had the keyboard is gone: it goes on from what came.
        expect(document.activeElement.textContent).toContain('+$70.00');
        el.remove();
      }, rows);
      await withLedger(async (el) => {
        expect(el.querySelectorAll('.wallet-tx-row')).toHaveLength(20);
        expect(el.querySelector('.wallet-tx-more')).toBeNull();
      }, adds(20));
    });

    it('shows the offline note when there is no DB client', async () => {
      const { el } = await mountView(WalletView, { state: { user: { id: 'u1' }, token_balance: BAL() } });
      await new Promise(r => setTimeout(r, 0));
      expect(el.querySelector('#wallet-transactions').textContent).toContain('Sign in to see');
    });
  });

});
