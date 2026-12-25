import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dir = dirname(fileURLToPath(import.meta.url));

// The real price list and models (setup.js mocks State and localStorage).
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

describe('Subscription with billing off (self-hosters)', () => {
  afterEach(() => { delete window.NICE_CONFIG; delete globalThis.SB; });

  it('is on unless the page says otherwise', () => {
    expect(Subscription.paywallEnabled()).toBe(true);
    window.NICE_CONFIG = { paywallEnabled: true };
    expect(Subscription.paywallEnabled()).toBe(true);
    window.NICE_CONFIG = { paywallEnabled: false };
    expect(Subscription.paywallEnabled()).toBe(false);
  });

  it('starts no checkout, as the Credit page says there', async () => {
    window.NICE_CONFIG = { paywallEnabled: false };
    State.set('user', { id: 'u1', email: 'a@b.c' });
    const invoke = vi.fn(async () => ({ data: { url: 'https://checkout.stripe.com/x' } }));
    globalThis.SB = { isReady: () => true, client: { functions: { invoke } } };
    expect(await Subscription.buyCredit(25)).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('Subscription.init: the models an account starts with', () => {
  const KEY = 'nice-subscription-last-entitlement';
  beforeEach(() => { State.set('enabled_models', undefined); });
  const saved = () => JSON.parse(localStorage.getItem('nice-enabled-models'));

  it('switches every model on, once, for a new account', async () => {
    await Subscription.init();
    const on = State.get('enabled_models');
    for (const id of Object.keys(TokenConfig.MODELS)) expect(on[id], id).toBe(true);
    expect(saved()).toEqual(on);
    expect(localStorage.getItem(KEY)).toBe('tokens');
  });

  it('switches every model on, once, for an account last seen under a plan', async () => {
    localStorage.setItem(KEY, 'pro|claude,premium');
    localStorage.setItem('nice-enabled-models', JSON.stringify({ 'gemini-2-5-flash': true, 'gpt-5-mini': false }));
    await Subscription.init();
    expect(State.get('enabled_models')['gpt-5-mini']).toBe(true);
    expect(State.get('enabled_models')['claude-5-2-fable']).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('tokens');
  });

  it("then leaves the user's own switches alone, and reads them back on a fresh page", async () => {
    localStorage.setItem(KEY, 'tokens');
    localStorage.setItem('nice-enabled-models', JSON.stringify({ 'gemini-2-5-flash': true, 'gpt-5-mini': false }));
    await Subscription.init();
    expect(State.get('enabled_models')).toEqual({ 'gemini-2-5-flash': true, 'gpt-5-mini': false });
    expect(saved()).toEqual({ 'gemini-2-5-flash': true, 'gpt-5-mini': false });
  });

  it('starts from what is in use when saved switches cannot be read', async () => {
    localStorage.setItem(KEY, 'tokens');
    localStorage.setItem('nice-enabled-models', '{not json');
    await Subscription.init();
    expect(State.get('enabled_models')).toEqual({});
    State.set('enabled_models', { 'gpt-5-mini': true });
    await Subscription.init();
    expect(State.get('enabled_models')).toEqual({ 'gpt-5-mini': true });
  });
});

// Stripe checkout opens in the CURRENT tab, so the flow stays in one tab; the
// success_url returns to a fresh app load that reads the balance again.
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

  it('does not go to a checkout address that is not Stripe\'s', async () => {
    State.set('user', { id: 'u1', email: 'a@b.c' });
    globalThis.SB = { isReady: () => true, client: { functions: { invoke: async () => ({ data: { url: 'https://evil.example.com/x' }, error: null }) } } };
    await Subscription.buyCredit(25);
    expect(window.location.href).toBe('');
    expect(Notify.send).toHaveBeenCalled();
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
});
