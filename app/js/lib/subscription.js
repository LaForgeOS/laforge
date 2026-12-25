/* ═══════════════════════════════════════════════════════════════════
   NICE — Credit: adding it, and what is said when it runs out
   There are no plans: every model is open to everyone and is paid from
   one balance in dollars (token-config.js). This file starts the checkout
   that adds credit, puts the server's "not enough credit" into words, and
   switches a new account's models on.
   Self-hosters can turn billing off by setting
     window.NICE_CONFIG = { paywallEnabled: false }
   in their HTML; the Credit page then says so, and its buttons do nothing.
═══════════════════════════════════════════════════════════════════ */

const Subscription = (() => {

  /* Self-hosters: window.NICE_CONFIG.paywallEnabled === false means
     nothing is sold here (wallet.js says so). */
  function _paywallEnabled() {
    if (typeof window === 'undefined') return true;
    const cfg = window.NICE_CONFIG;
    if (!cfg) return true;
    return cfg.paywallEnabled !== false;
  }

  /** Send the user to Stripe Checkout in the CURRENT tab. Full-navigation
      (not a new tab) keeps the whole flow in one tab: Stripe's success_url
      returns to a fresh app load, which reads the balance again, so the
      purchase shows without any cross-tab refresh machinery. */
  function _openCheckout(url) {
    if (!url) return;
    try {
      const h = new URL(url).hostname;
      // Test-mode Checkout Sessions open on the account's custom billing
      // domain (billing.nicespaceship.ai).
      if (!(h.endsWith('.stripe.com') || h === 'billing.nicespaceship.ai')) {
        throw new Error('Unexpected redirect domain: ' + h);
      }
      window.location.href = url;
    } catch (e) {
      if (typeof Notify !== 'undefined') {
        Notify.send({ title: 'Invalid checkout URL', message: e.message || 'Could not open Stripe', type: 'error' });
      }
    }
  }

  /** The phone apps sell no credit: Apple and Google allow only their own
      payment there, and no word that sends people elsewhere to pay. */
  function canBuy() { return !(typeof NativeApp !== 'undefined' && NativeApp.isApp()); }

  /** The server's messages call the Credit page by its old name, Billing.
      And they ask anyone out of free messages to add credit: someone who
      has some only needs a paid model. Where nothing is sold, what a message
      says of adding credit is left out: "…, or switch to a free model"
      stays, as a sentence. */
  function creditPage(text, code) {
    if (code === 'free_limit' && _hasCredit()) return "You've used your free messages for today. Pick a paid model to go on with your credit, or come back later.";
    if (typeof text !== 'string') return text;
    const said = text.replace(/\bBilling page\b/g, 'Credit page');
    if (canBuy()) return said;
    return said.replace(/\bAdd credit\b.*?(?:, or (\w)|\.(?=\s|$))/g, (_, w) => (w ? w.toUpperCase() : '')).trim();
  }
  const _hasCredit = () => typeof TokenConfig !== 'undefined' && TokenConfig.availableMicros(State.get('token_balance')) > 0;

  // The refusals that credit ends (nice-ai's 402s, an older server's too).
  // Any other code, such as a changed price, a two-step code still owed or
  // the platform's IDLE_TIMEOUT, is for the reply to say.
  const BILLING_CODES = new Set(['insufficient_credit', 'free_limit', 'insufficient_tokens', 'subscription_required', 'addon_required', 'past_due']);

  /** Translate a 402 response from `nice-ai` into an actionable toast.
      Returns true if the body was a billing error and was handled. */
  function handleBillingError(body) {
    if (!body || !BILLING_CODES.has(body.code)) return false;
    if (typeof Notify === 'undefined') return true;

    // One balance in dollars (billing by real tokens): every block is "not
    // enough credit", and the way out is the Credit page. Older codes from
    // a stale server read the same way.
    // free_limit: the day's free messages are used up (nice-ai,
    // _shared/free-limit.ts); credit is still the way on.
    const freeLimit = body.code === 'free_limit';
    const title   = freeLimit ? 'Free messages used up' : 'Not enough credit';
    const message = creditPage(body.error || (freeLimit
      ? "You've used your free messages for today. Add credit on the Credit page to keep going with any model, or come back later."
      : "You're out of credit. Add credit on the Credit page, or switch to a free model."), body.code);
    // Persistent, with a way to act on it: Credit, where credit is added.
    const add = canBuy() && !(freeLimit && _hasCredit()) ? { actionLabel: 'Add credit', undo: () => { if (typeof Router !== 'undefined') Router.navigate('/billing'); } } : {};
    Notify.send({ title, message, type: 'budget_alert', persistent: true, ...add });
    return true;
  }

  /** Track which from-models we've already warned about so the
      auto_downgrade toast doesn't fire on every step of a long mission. */
  const _downgradeNotified = new Set();

  /** Surface a single toast per (from) model when nice-ai's auto_downgrade
      kicked in. Body shape from nice-ai v85:
        { from, to, reason, message }
      Reason is insufficient_credit (insufficient_tokens from an older server). */
  function handleDowngrade(downgraded) {
    if (!downgraded || typeof downgraded.from !== 'string') return false;
    if (typeof Notify === 'undefined') return false;
    if (_downgradeNotified.has(downgraded.from)) return false;
    _downgradeNotified.add(downgraded.from);

    // The balance didn't cover the model, so nice-ai answered on the free
    // model instead.
    const name = typeof LLMConfig !== 'undefined' && LLMConfig.label ? LLMConfig.label(downgraded.from) : downgraded.from;
    const title = 'Switched to a free model';
    const message = creditPage(`Your balance didn't cover ${name}, so a free model answered. Add credit on the Credit page to use ${name} again.`);
    Notify.send({ title, message, type: 'budget_alert' });
    return true;
  }

  /** Add `dollars` of La Forge credit (whole dollars, $5 to $1,000), with
      its volume bonus (TokenConfig.bonusCents). The stripe-tokens function
      prices the purchase itself and returns a Stripe Checkout URL; the
      webhook credits the balance once it's paid. Resolves false when it
      couldn't start, or where nothing is sold (canBuy). */
  async function buyCredit(dollars) {
    if (!canBuy() || !_paywallEnabled()) return false;
    const user = typeof State !== 'undefined' ? State.get('user') : null;
    if (!user) {
      // Signed in, they come back to Credit with the amount still picked.
      try { sessionStorage.setItem('nice-buy', String(dollars)); } catch { /* storage off */ }
      if (typeof AuthModal !== 'undefined' && AuthModal.open) AuthModal.open();
      else if (typeof Notify !== 'undefined') Notify.send({ title: 'Sign in to add credit', message: 'Sign in first, then add credit.', type: 'warning' });
      return false;
    }
    if (typeof TokenConfig === 'undefined' || !TokenConfig.validDollars(dollars)) return false;
    if (typeof SB === 'undefined' || !SB.isReady || !SB.isReady()) return false;
    const mode = (typeof StripeConfig !== 'undefined' && StripeConfig.activeMode) ? StripeConfig.activeMode() : 'live';
    try {
      const { data, error } = await SB.client.functions.invoke('stripe-tokens', { body: { dollars, mode } });
      if (error || !data || !data.url) throw error || new Error('no checkout');
      try { sessionStorage.setItem('nice-bought', String(dollars)); } catch { /* storage off */ }
      _openCheckout(data.url);
      return true;
    } catch {
      if (typeof Notify !== 'undefined') Notify.send({ title: "Couldn't start checkout", message: 'Try again in a moment.', type: 'error' });
      return false;
    }
  }

  /* ── The models a new account starts with ──
     Every model is open to everyone, so an account gets them all switched
     on once. After that its own switches stand: the key says it was done.
     (Its name and value are from the days of plans; an account last seen
     under one gets every model once too.) */
  const _MODELS_ON_KEY = 'nice-subscription-last-entitlement';
  const _MODELS_ON = 'tokens';

  function _switchModelsOn() {
    if (typeof TokenConfig === 'undefined' || !TokenConfig.MODELS) return;
    const key = (typeof Utils !== 'undefined' && Utils.KEYS && Utils.KEYS.enabledModels) || 'nice-enabled-models';
    let done = null;
    try { done = localStorage.getItem(_MODELS_ON_KEY); } catch { /* storage off */ }

    // State is empty on a fresh page load; what was saved is not.
    let models = typeof State !== 'undefined' ? State.get('enabled_models') : null;
    if (!models) {
      try { models = JSON.parse(localStorage.getItem(key) || 'null'); } catch { /* storage off, or not JSON */ }
    }
    models = models || {};

    if (done !== _MODELS_ON) {
      models = { ...models, ...TokenConfig.defaultEnabledModels() };
      try {
        localStorage.setItem(key, JSON.stringify(models));
        localStorage.setItem(_MODELS_ON_KEY, _MODELS_ON);
      } catch { /* storage off */ }
    }
    if (typeof State !== 'undefined') State.set('enabled_models', models);
  }

  /** Called when someone has signed in (nice.js). */
  async function init() {
    _switchModelsOn();
  }

  return {
    init,
    buyCredit,
    handleBillingError,
    canBuy,
    creditPage,
    handleDowngrade,
    paywallEnabled: _paywallEnabled,
  };
})();
