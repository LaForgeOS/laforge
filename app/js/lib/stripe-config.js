/* ═══════════════════════════════════════════════════════════════════
   NICE — Which of Stripe's two modes a purchase runs in
   Credit is the only thing sold, at a price the stripe-tokens function
   works out itself, so the app holds no product, price or payment link.
   It only says which mode to use: live for everyone, or test for trying
   the checkout without real money. The webhook credits nothing for a test
   payment by someone who isn't on the test list, so saying "test" here
   gives nobody free credit.
═══════════════════════════════════════════════════════════════════ */

const StripeConfig = (() => {
  /** 'live', unless one of these asks for 'test':
        1. window.NICE_CONFIG.stripeMode === 'test'  (a test build)
        2. localStorage 'nice-stripe-mode' === 'test', admins only */
  function activeMode() {
    try {
      if (typeof window !== 'undefined' && window.NICE_CONFIG && window.NICE_CONFIG.stripeMode === 'test') {
        return 'test';
      }
      const user = (typeof State !== 'undefined' && State.get) ? State.get('user') : null;
      if (user && user.is_admin && typeof localStorage !== 'undefined') {
        const key = (typeof Utils !== 'undefined' && Utils.KEYS && Utils.KEYS.stripeMode) || 'nice-stripe-mode';
        if (localStorage.getItem(key) === 'test') return 'test';
      }
    } catch (_) { /* fall through to live */ }
    return 'live';
  }

  return { activeMode };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = StripeConfig;
