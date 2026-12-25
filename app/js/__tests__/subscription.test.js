import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));

// Stub globals that subscription.js's IIFE accesses at definition time.
// Everything is optional (the module guards with `typeof X !== 'undefined'`),
// but providing them gets us predictable behavior in tests.
globalThis.window = globalThis;
globalThis.localStorage = {
  _s: {},
  getItem(k) { return this._s[k] ?? null; },
  setItem(k, v) { this._s[k] = v; },
  removeItem(k) { delete this._s[k]; },
};
globalThis.Utils = { KEYS: { plan: 'nice-plan', enabledModels: 'nice-enabled-models' } };

// Do NOT redefine localStorage or State — the global setup.js already
// provides mocks for both (with State._reset for beforeEach cleanup).
// Patch localStorage._s onto the global mock so our existing tests'
// reset semantics still work the way they used to.
if (!globalThis.localStorage._s) globalThis.localStorage._s = {};
const _realGet = globalThis.localStorage.getItem.bind(globalThis.localStorage);
const _realSet = globalThis.localStorage.setItem.bind(globalThis.localStorage);
// Bridge the _s proxy for tests that poke it directly.
globalThis.localStorage._s = new Proxy({}, {
  get: (_, k) => _realGet(k),
  set: (_, k, v) => { _realSet(k, v); return true; },
  deleteProperty: (_, k) => { globalThis.localStorage.removeItem(k); return true; },
});

// TokenConfig is needed by _autoEnableEntitled but isn't in setup.
{
  let tcCode = readFileSync(resolve(__dir, '../lib/token-config.js'), 'utf-8');
  tcCode = tcCode.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
  eval(tcCode);
}

// Load subscription.js as an IIFE.
let code = readFileSync(resolve(__dir, '../lib/subscription.js'), 'utf-8');
code = code.replace(/^const (\w+)\s*=/gm, 'globalThis.$1 =');
eval(code);

describe('Subscription.handleBillingError', () => {
  beforeEach(() => {
    globalThis.Notify = { send: vi.fn() };
  });

  it('returns false and does not toast when code is missing', () => {
    const handled = Subscription.handleBillingError({ error: 'no code here' });
    expect(handled).toBe(false);
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('returns false for null/undefined bodies', () => {
    expect(Subscription.handleBillingError(null)).toBe(false);
    expect(Subscription.handleBillingError(undefined)).toBe(false);
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('speaks of credit only when credit is what is missing', () => {
    // nice-ai's own answers, then the ones the platform gives for it.
    for (const body of [
      { code: 'mfa_required', error: 'Enter your two-step sign-in code first.' },
      { code: 'price_changed', error: 'This message would cost at least $0.42, more than the $0.40 shown.' },
      { code: 'step_too_long', error: 'This step is long.' },
      { code: 'IDLE_TIMEOUT', message: 'Request idle timeout limit (150s) reached' },
      { code: 'WORKER_ERROR', message: 'Function exited due to an error' },
    ]) expect(Subscription.handleBillingError(body), body.code).toBe(false);
    expect(Notify.send).not.toHaveBeenCalled();
  });

  it('says it is out of credit, in the server words, with no plan to buy', () => {
    Subscription.handleBillingError({ code: 'insufficient_credit', error: 'This message could cost up to $0.08 and you have $0.03 available.' });
    expect(Notify.send).toHaveBeenCalledTimes(1);
    const arg = Notify.send.mock.calls[0][0];
    expect(arg.title).toBe('Not enough credit');
    expect(arg.message).toContain('$0.03 available');
    expect(arg.actionLabel).toBe('Add credit');
    expect(`${arg.title} ${arg.message}`).not.toMatch(/\bPro\b|add-on|standard/i);
  });

  it('says the free messages are used up, in the server words, with credit as the way on', () => {
    const error = "You've used your 100 free messages for today. Add credit on the Billing page to keep going with any model, or come back later: each free message comes back a day after it was sent.";
    Subscription.handleBillingError({ code: 'free_limit', error, reset_at: '2026-12-12T18:00:00.000Z', limit: 100 });
    const arg = Notify.send.mock.calls[0][0];
    expect(arg.title).toBe('Free messages used up');
    // The server still calls the page Billing; the app says what the menu does.
    expect(arg.message).toBe(error.replace('Billing page', 'Credit page'));
    expect(arg.actionLabel).toBe('Add credit');
    Notify.send.mockClear();
    Subscription.handleBillingError({ code: 'free_limit' });
    expect(Notify.send.mock.calls[0][0].message).toMatch(/free messages for today/);
  });

  it('points someone out of free messages who has credit to a paid model, not to buying more', () => {
    const body = { code: 'free_limit', error: "You've used your 100 free messages for today. Add credit on the Credit page to keep going with any model, or come back later." };
    State.set('token_balance', { balance_micros: 24_350_000, held_micros: 0 });
    try {
      Subscription.handleBillingError(body);
      const arg = Notify.send.mock.calls.at(-1)[0];
      expect(arg.message).toBe("You've used your free messages for today. Pick a paid model to go on with your credit, or come back later.");
      expect(arg.undo).toBeUndefined();
      expect(Subscription.creditPage(body.error, body.code)).toBe(arg.message); // the reply says the same
    } finally { State.set('token_balance', null); }
    Subscription.handleBillingError(body);
    expect(Notify.send.mock.calls.at(-1)[0]).toMatchObject({ message: body.error, actionLabel: 'Add credit' });
  });

  it('reads an old plan code from a stale server the same way', () => {
    for (const code of ['insufficient_tokens', 'subscription_required', 'addon_required', 'past_due']) {
      Notify.send.mockClear();
      Subscription.handleBillingError({ code });
      const arg = Notify.send.mock.calls[0][0];
      expect(arg.title).toBe('Not enough credit');
      expect(arg.message).toBe("You're out of credit. Add credit on the Credit page, or switch to a free model.");
      expect(arg.message).not.toMatch(/\bPro\b|add-on|subscribe/i);
    }
  });

  it('attaches a persistent Add credit button the user can act on', () => {
    globalThis.Router = { navigate: vi.fn() };
    Subscription.handleBillingError({ code: 'insufficient_credit' });
    const arg = Notify.send.mock.calls[0][0];
    expect(arg.persistent).toBe(true);
    expect(arg.actionLabel).toBe('Add credit');
    expect(typeof arg.undo).toBe('function');
    arg.undo();
    expect(Router.navigate).toHaveBeenCalledWith('/billing');
  });

  it('passes an explicit error message through as the toast body when provided', () => {
    Subscription.handleBillingError({
      code: 'insufficient_credit',
      error: 'Bespoke server message.',
    });
    const arg = Notify.send.mock.calls[0][0];
    expect(arg.message).toBe('Bespoke server message.');
  });

  it('does not throw when Notify is missing entirely', () => {
    delete globalThis.Notify;
    expect(() => Subscription.handleBillingError({ code: 'past_due' })).not.toThrow();
    // The function still returns true (body had a code) so the caller can
    // stop treating this as an unexpected error.
    expect(Subscription.handleBillingError({ code: 'past_due' })).toBe(true);
    // Restore for later tests
    globalThis.Notify = { send: vi.fn() };
  });

  it('returns true once it has decided to handle the body', () => {
    expect(Subscription.handleBillingError({ code: 'subscription_required' })).toBe(true);
    expect(Subscription.handleBillingError({ code: 'addon_required' })).toBe(true);
    expect(Subscription.handleBillingError({ code: 'insufficient_credit' })).toBe(true);
    expect(Subscription.handleBillingError({ code: 'past_due' })).toBe(true);
  });
});

// The phone apps sell nothing: Apple and Google allow only their own payment
// there, and no word that sends people elsewhere to pay.
describe('Subscription in the phone apps', () => {
  beforeEach(() => {
    globalThis.Notify = { send: vi.fn() };
    vi.stubGlobal('NativeApp', { isApp: () => true });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['This message needs at least $0.01 of credit and you don\'t have that much left. Add credit on the Billing page, or switch to a free model.', 'This message needs at least $0.01 of credit and you don\'t have that much left. Switch to a free model.'],
    ['You\'ve used your 100 free messages for today. Add credit on the Billing page to keep going with any model, or come back later: each comes back a day after it was sent.', 'You\'ve used your 100 free messages for today. Come back later: each comes back a day after it was sent.'],
    ['This image needs at least $0.08 of credit and you don\'t have that much left. Add credit on the Billing page.', 'This image needs at least $0.08 of credit and you don\'t have that much left.'],
    // What a chat says under a reply the credit did not cover (nice-chat.js).
    ['Your credit ran out part-way through this reply. Add credit for the rest.', 'Your credit ran out part-way through this reply.'],
    ['Your credit ran out before this reply began. Add credit, or pick a free model.', 'Your credit ran out before this reply began. Pick a free model.'],
    ['Something else went wrong.', 'Something else went wrong.'],
  ])('leaves buying out of what the server says: %s', (said, shown) => {
    expect(Subscription.creditPage(said)).toBe(shown);
  });

  it('says what ran out, with no button to buy more', () => {
    Subscription.handleBillingError({ code: 'insufficient_credit' });
    Subscription.handleBillingError({ code: 'free_limit' });
    Subscription.handleDowngrade({ from: 'claude-4-6-sonnet' });
    const sent = Notify.send.mock.calls.map(c => c[0]);
    expect(sent.map(n => n.message)).toEqual([
      "You're out of credit. Switch to a free model.",
      "You've used your free messages for today. Come back later.",
      "Your balance didn't cover Claude Sonnet 5.5, so a free model answered.",
    ]);
    expect(sent.some(n => n.actionLabel || n.undo)).toBe(false);
  });

  it('starts no checkout', async () => {
    const invoke = vi.fn(async () => ({ data: { url: 'https://checkout.stripe.com/x' } }));
    vi.stubGlobal('State', { get: () => ({ id: 'u1' }) });
    vi.stubGlobal('SB', { isReady: () => true, client: { functions: { invoke } } });
    vi.stubGlobal('TokenConfig', { validDollars: () => true });
    expect(await Subscription.buyCredit(25)).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('Subscription._aggregate (multi-row status)', () => {
  it('keeps an active Pro user active when a SEPARATE add-on row is past_due', () => {
    // Regression: subscriptions are multi-row (one Stripe sub per Payment
    // Link). A past_due Claude add-on must not downgrade a paid, active Pro.
    const agg = Subscription._aggregate([
      { plan: 'pro', status: 'active', addons: [] },
      { plan: 'free', status: 'past_due', addons: ['claude'] },
    ]);
    expect(agg.plan).toBe('pro');
    expect(agg.status).toBe('active');
    expect(agg.addons).toEqual([]); // the dunning add-on is not a live entitlement
  });

  it('surfaces past_due only when no row is live', () => {
    const agg = Subscription._aggregate([
      { plan: 'free', status: 'past_due', addons: ['claude'] },
    ]);
    expect(agg.status).toBe('past_due');
  });

  it('is active when every entitlement-bearing row is active', () => {
    const agg = Subscription._aggregate([
      { plan: 'pro', status: 'active', addons: [] },
      { plan: 'free', status: 'active', addons: ['claude'] },
    ]);
    expect(agg.plan).toBe('pro');
    expect(agg.status).toBe('active');
    expect(agg.addons).toEqual(['claude']);
  });

  it('falls back to the first row status when nothing is live or past_due', () => {
    const agg = Subscription._aggregate([
      { plan: 'pro', status: 'canceled', addons: [] },
    ]);
    expect(agg.status).toBe('canceled');
  });

  it('normalizes add-on identity casing/whitespace so the entitlement check matches', () => {
    // Regression: the entitlement check matches against lowercase pool keys
    // from TokenConfig. A webhook row writing 'Claude' or ' premium ' must not
    // silently revoke a paying customer's models.
    const agg = Subscription._aggregate([
      { plan: 'pro', status: 'active', addons: ['Claude', ' PREMIUM '] },
    ]);
    expect(agg.addons).toEqual(['claude', 'premium']);
  });

  it('ignores non-string and empty add-on entries', () => {
    const agg = Subscription._aggregate([
      { plan: 'pro', status: 'active', addons: ['claude', '', null, 42, '  '] },
    ]);
    expect(agg.addons).toEqual(['claude']);
  });

  it('surfaces trialing as its real status, not a synthetic active', () => {
    // A trial grants no paid access (isPro gates on 'active'). The plan still
    // reflects the subscription they hold, but the status must stay 'trialing'
    // so isPro() can deny premium access until the trial converts.
    const agg = Subscription._aggregate([
      { plan: 'pro', status: 'trialing', addons: ['claude'] },
    ]);
    expect(agg.status).toBe('trialing');
    expect(agg.plan).toBe('pro');
  });

  it('lets an active row outrank a separate trialing row', () => {
    const agg = Subscription._aggregate([
      { plan: 'pro', status: 'active', addons: [] },
      { plan: 'free', status: 'trialing', addons: ['premium'] },
    ]);
    expect(agg.status).toBe('active');
  });
});

describe('Subscription._tryStripeSubscribe (fallback-safe edge fn call)', () => {
  afterEach(() => { delete globalThis.SB; });

  it('returns null when SB is not ready (caller falls back to the Payment Link)', async () => {
    globalThis.SB = { isReady: () => false, client: {} };
    expect(await Subscription._tryStripeSubscribe({ planId: 'pro' })).toBeNull();
  });

  it('returns the checkout url when the function responds with one', async () => {
    globalThis.SB = { isReady: () => true, client: { functions: { invoke: async () => ({ data: { url: 'https://checkout.x' }, error: null }) } } };
    expect(await Subscription._tryStripeSubscribe({ planId: 'pro' })).toBe('https://checkout.x');
  });

  it('returns null when the function errors (missing / undeployed)', async () => {
    globalThis.SB = { isReady: () => true, client: { functions: { invoke: async () => ({ data: null, error: { message: 'Function not found' } }) } } };
    expect(await Subscription._tryStripeSubscribe({ planId: 'pro' })).toBeNull();
  });

  it('returns null when the response carries no url', async () => {
    globalThis.SB = { isReady: () => true, client: { functions: { invoke: async () => ({ data: {}, error: null }) } } };
    expect(await Subscription._tryStripeSubscribe({ action: 'addon_add', addonId: 'claude' })).toBeNull();
  });

  it('swallows a thrown invoke (network failure) and returns null', async () => {
    globalThis.SB = { isReady: () => true, client: { functions: { invoke: async () => { throw new Error('network down'); } } } };
    expect(await Subscription._tryStripeSubscribe({ planId: 'pro' })).toBeNull();
  });
});

describe('Subscription.getActiveShipLimit (Free = 1, Pro = unlimited)', () => {
  beforeEach(() => {
    globalThis.Notify = { send: vi.fn() };
    // Plain store — the file's localStorage Proxy recurses on a real getItem,
    // and the free path reads localStorage.getItem(plan). Mirrors the
    // auto-enable suite's reset.
    globalThis.localStorage._s = {};
    delete window.NICE_CONFIG;
  });

  it('returns 1 for a free user (paywall on, no Pro subscription)', () => {
    expect(Subscription.isPro()).toBe(false);
    expect(Subscription.getActiveShipLimit()).toBe(1);
  });

  it('returns Infinity for a Pro user', () => {
    window.NICE_CONFIG = { paywallEnabled: false };
    expect(Subscription.isPro()).toBe(true);
    expect(Subscription.getActiveShipLimit()).toBe(Infinity);
    delete window.NICE_CONFIG;
  });
});

describe('Subscription paywall-disabled bypass (self-hosters)', () => {
  beforeEach(() => {
    globalThis.Notify = { send: vi.fn() };
  });

  it('reports Pro + all add-ons when paywall is disabled via window.NICE_CONFIG', async () => {
    window.NICE_CONFIG = { paywallEnabled: false };
    // getSubscription caches, so we call it then inspect shape.
    const sub = await Subscription.getSubscription();
    expect(sub.plan).toBe('pro');
    expect(sub.status).toBe('active');
    expect(sub.addons).toEqual(expect.arrayContaining(['claude', 'premium']));
    expect(Subscription.isPro()).toBe(true);
    expect(Subscription.hasAddon('claude')).toBe(true);
    expect(Subscription.hasAddon('premium')).toBe(true);
    // Clean up the global so unrelated tests aren't affected.
    delete window.NICE_CONFIG;
  });

  it('respects paywallEnabled:true as the default when no config is set', () => {
    delete window.NICE_CONFIG;
    expect(Subscription.paywallEnabled()).toBe(true);
  });

  it('respects an explicit paywallEnabled:true setting', () => {
    window.NICE_CONFIG = { paywallEnabled: true };
    expect(Subscription.paywallEnabled()).toBe(true);
    delete window.NICE_CONFIG;
  });
});

describe('Subscription auto-enable hydrates State on repeat init', () => {
  beforeEach(() => {
    globalThis.Notify = { send: vi.fn() };
    localStorage._s = {};
    State.set('enabled_models', undefined);
  });

  it('populates State.enabled_models from localStorage when fingerprint already matches', async () => {
    // Simulates the production bug: a returning user lands on the app
    // with localStorage carrying an entitlement fingerprint from a prior
    // session. State is fresh (undefined). Without the hydration fix,
    // the fingerprint-matches early-return would leave State empty and
    // the prompt-panel dropdown would show only the default Gemini.

    window.NICE_CONFIG = { paywallEnabled: false }; // forces pro+both add-ons
    localStorage._s['nice-enabled-models'] = JSON.stringify({
      'gemini-2-5-flash': true,
      'gpt-5-mini': true,
      'llama-4-scout': true,
      'claude-4-6-sonnet': false,
    });
    localStorage._s['nice-subscription-last-entitlement'] = 'pro|claude,premium';
    State.set('enabled_models', undefined);

    await Subscription.init();

    const afterInit = State.get('enabled_models');
    expect(afterInit).toBeDefined();
    expect(typeof afterInit).toBe('object');
    expect(afterInit['gemini-2-5-flash']).toBe(true);
    expect(afterInit['gpt-5-mini']).toBe(true);
    expect(afterInit['llama-4-scout']).toBe(true);

    delete window.NICE_CONFIG;
  });

  it('switches every model on once for an account last seen under a plan', async () => {
    // One token balance since 2026-12-03: an account from the plan days
    // (fingerprint 'free|') gets every model on, and the fingerprint moves
    // to 'tokens' so its own switches stand afterwards.

    window.NICE_CONFIG = { paywallEnabled: false };
    localStorage._s['nice-subscription-last-entitlement'] = 'free|';
    localStorage._s['nice-enabled-models'] = JSON.stringify({
      'gemini-2-5-flash': true,
    });

    await Subscription.init();

    const afterInit = State.get('enabled_models');
    expect(afterInit['gpt-5-mini']).toBe(true);
    expect(afterInit['claude-4-6-sonnet']).toBe(true);
    expect(afterInit['claude-5-2-fable']).toBe(true);
    expect(localStorage._s['nice-subscription-last-entitlement']).toBe('tokens');

    delete window.NICE_CONFIG;
  });

  it('is a no-op when fingerprint matches and State already has the data', async () => {
    window.NICE_CONFIG = { paywallEnabled: false };
    const pristine = { 'gemini-2-5-flash': true, 'gpt-5-mini': true };
    State.set('enabled_models', pristine);
    localStorage._s['nice-subscription-last-entitlement'] = 'tokens';
    localStorage._s['nice-enabled-models'] = JSON.stringify(pristine);

    await Subscription.init();

    // State is resynced from current state — the same object shape.
    const afterInit = State.get('enabled_models');
    expect(afterInit['gemini-2-5-flash']).toBe(true);
    expect(afterInit['gpt-5-mini']).toBe(true);

    delete window.NICE_CONFIG;
  });
});

describe('Subscription.setAddon (Pro gate)', () => {
  beforeEach(() => { globalThis.Notify = { send: vi.fn() }; });
  afterEach(() => { delete globalThis.SB; });

  it('blocks adding an add-on when the user is signed in but not Pro', async () => {
    delete globalThis.window.NICE_CONFIG; // paywall on
    State.set('user', { id: 'u1', email: 'a@b.c' });
    // Establish a deterministic FREE state: getSubscription with no rows sets
    // the module's _subscription to the free fallback (a prior init test may
    // have left it Pro — module state persists across tests in a file).
    globalThis.SB = {
      isReady: () => true,
      client: {
        auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
        from: () => ({ select: () => ({ eq: async () => ({ data: [] }) }) }),
      },
    };
    await Subscription.getSubscription();
    // Add-ons require base Pro, so setAddon must refuse to start a checkout
    // that would orphan the add-on on a free account.
    await Subscription.setAddon('claude', true);
    expect(Notify.send).toHaveBeenCalledTimes(1);
    expect(Notify.send.mock.calls[0][0].title).toMatch(/Pro/i);
  });
});

describe('Subscription.subscribe (legacy plan-alias resolution)', () => {
  beforeEach(() => { globalThis.Notify = { send: vi.fn() }; });
  afterEach(() => { delete globalThis.SB; delete globalThis.StripeConfig; });

  it('maps a legacy plan name down to its modern plan before the Stripe call', async () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    // subscribe() resolves the alias, then hands the resolved planId to the
    // stripe-subscribe edge function. Return no url so we skip navigation and
    // only assert the planId ('pro', not 'cruiser') that reached the function.
    const invoke = vi.fn(async () => ({ data: { url: null }, error: null }));
    globalThis.SB = { isReady: () => true, client: { functions: { invoke } } };
    await Subscription.subscribe('cruiser'); // legacy alias for 'pro'
    expect(invoke).toHaveBeenCalledWith('stripe-subscribe', expect.objectContaining({
      body: expect.objectContaining({ planId: 'pro' }),
    }));
  });
});

describe('Subscription.subscribe (Payment-Link fallback retired)', () => {
  beforeEach(() => { globalThis.Notify = { send: vi.fn() }; });
  afterEach(() => { delete globalThis.SB; delete globalThis.StripeConfig; });

  it('surfaces a retryable error instead of fragmenting via a Payment Link', async () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    // SB not ready -> _tryStripeSubscribe resolves null (no checkout url).
    globalThis.SB = { isReady: () => false, client: {} };
    // A Payment Link is available, but the retired fallback must NOT open it —
    // doing so would mint a separate customer + subscription (the #715/#797 bug).
    globalThis.StripeConfig = { getSubscription: vi.fn(() => ({ paymentLinkUrl: 'https://buy.stripe.com/x' })) };
    await Subscription.subscribe('pro');
    expect(StripeConfig.getSubscription).not.toHaveBeenCalled();
    expect(Notify.send).toHaveBeenCalledTimes(1);
    const arg = Notify.send.mock.calls[0][0];
    expect(arg.title).toMatch(/unavailable/i);
    expect(typeof arg.undo).toBe('function'); // retry CTA
  });
});

// Stripe checkout full-navigates the CURRENT tab (same as the billing portal),
// so the flow stays in one tab; the success_url returns to a fresh app load
// that re-fetches billing state on init.
describe('Subscription checkout navigation', () => {
  let _origLocation;
  beforeEach(() => {
    globalThis.Notify = { send: vi.fn() };
    delete globalThis.window.NICE_CONFIG; // paywall on
    _origLocation = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { href: '' } });
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: _origLocation });
    delete globalThis.SB;
    delete globalThis.StripeConfig;
  });

  it('navigates the current tab to a valid Stripe checkout URL', () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    globalThis.StripeConfig = { getTopUp: () => ({ paymentLinkUrl: 'https://buy.stripe.com/test_123' }) };
    Subscription.buyTopUp('standard-boost');
    expect(window.location.href).toContain('buy.stripe.com/test_123');
  });

  it('does not navigate when the checkout URL is on an unexpected domain', () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    globalThis.StripeConfig = { getTopUp: () => ({ paymentLinkUrl: 'https://evil.example.com/x' }) };
    Subscription.buyTopUp('standard-boost');
    expect(window.location.href).toBe('');
    expect(globalThis.Notify.send).toHaveBeenCalled();
  });

  it('buyCredit() opens the checkout stripe-tokens returns for a whole-dollar amount', async () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    const invoke = vi.fn(async () => ({ data: { url: 'https://checkout.stripe.com/c/pay_1' }, error: null }));
    globalThis.SB = { isReady: () => true, client: { functions: { invoke } } };
    globalThis.StripeConfig = { activeMode: () => 'test' };
    expect(await Subscription.buyCredit(25)).toBe(true);
    expect(invoke).toHaveBeenCalledWith('stripe-tokens', { body: { dollars: 25, mode: 'test' } });
    expect(window.location.href).toBe('https://checkout.stripe.com/c/pay_1');
    expect(sessionStorage.getItem('nice-bought')).toBe('25'); // UpgradeModal.checkReturn goes by it
  });

  it('buyCredit() signed out asks for a sign-in, and keeps the amount for after it', async () => {
    State.set('user', null);
    globalThis.AuthModal = { open: vi.fn() };
    try {
      expect(await Subscription.buyCredit(50)).toBe(false);
      expect(AuthModal.open).toHaveBeenCalledTimes(1);
      expect(sessionStorage.getItem('nice-buy')).toBe('50');
    } finally { delete globalThis.AuthModal; sessionStorage.clear(); }
  });

  it('buyCredit() refuses an amount outside $5 to $1,000, or not whole dollars', async () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    const invoke = vi.fn();
    globalThis.SB = { isReady: () => true, client: { functions: { invoke } } };
    for (const d of [4, 1001, 10.5, '25']) expect(await Subscription.buyCredit(d), String(d)).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('buyCredit() says so when checkout cannot start', async () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    globalThis.SB = { isReady: () => true, client: { functions: { invoke: async () => ({ data: null, error: new Error('down') }) } } };
    expect(await Subscription.buyCredit(10)).toBe(false);
    expect(window.location.href).toBe('');
    expect(Notify.send).toHaveBeenCalledWith(expect.objectContaining({ title: "Couldn't start checkout" }));
  });

  it('refresh() re-fetches the subscription so a just-purchased Pro reflects', async () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    globalThis.SB = {
      isReady: () => true,
      client: {
        auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
        from: () => ({ select: () => ({ eq: async () => ({ data: [] }) }) }),
      },
    };
    await Subscription.refresh();
    expect(Subscription.isPro()).toBe(false);

    // Webhook has since written a live Pro row; refresh() must pick it up.
    globalThis.SB.client.from = () => ({ select: () => ({ eq: async () => ({ data: [{ plan: 'pro', status: 'active', addons: [] }] }) }) });
    await Subscription.refresh();
    expect(Subscription.isPro()).toBe(true);
  });
});

// End-to-end gate for the product decision: a trialing subscription grants no
// paid access (free Gemini only) until it converts to an active status.
describe('Subscription.isPro — trialing grants no paid access', () => {
  beforeEach(() => { delete globalThis.window.NICE_CONFIG; }); // paywall on
  afterEach(() => { delete globalThis.SB; });

  async function hydrate(rows) {
    globalThis.SB = {
      isReady: () => true,
      client: {
        auth: { getSession: async () => ({ data: { session: { user: { id: 'u1' } } } }) },
        from: () => ({ select: () => ({ eq: async () => ({ data: rows }) }) }),
      },
    };
    await Subscription.getSubscription();
  }

  it('denies Pro while a subscription is only trialing', async () => {
    await hydrate([{ plan: 'pro', status: 'trialing', addons: ['claude'] }]);
    expect(Subscription.isPro()).toBe(false);
  });

  it('grants Pro once the trial converts to an active status', async () => {
    await hydrate([{ plan: 'pro', status: 'active', addons: [] }]);
    expect(Subscription.isPro()).toBe(true);
  });
});
