/* ═══════════════════════════════════════════════════════════════════
   NICE — Upgrade Modal
   There are no plans to upgrade to since 2026-12-03: paid models run on
   tokens bought in packs. Anything that used to open the Pro pitch now
   asks a signed-out user to sign in, and takes a signed-in one to
   Billing, where they buy tokens. The name stays so callers keep working.
═══════════════════════════════════════════════════════════════════ */

const UpgradeModal = (() => {
  function open(/* legacy args ignored */) {
    const user = typeof State !== 'undefined' ? State.get('user') : null;
    if (!user) {
      if (typeof AuthModal !== 'undefined' && AuthModal.open) AuthModal.open();
      else if (typeof Notify !== 'undefined') Notify.send({ title: 'Sign in to use this model', message: 'Sign in, then add credit on the Billing page.', type: 'warning' });
      return;
    }
    if (typeof Router !== 'undefined') Router.navigate('/billing');
  }

  function close() {}

  /* Back from a purchase: Stripe returns to #/billing?credit=<dollars>
     (or ?bought=<tokens> from a checkout started before the switch). */
  function checkReturn() {
    const hash = location.hash || '';
    const m = hash.match(/[?&](credit|bought)=(\d+)/);
    if (!m) return;
    if (typeof Notify !== 'undefined') {
      const n = Number(m[2]).toLocaleString('en-US');
      Notify.send(m[1] === 'credit'
        ? { title: 'Credit on the way', message: `$${n} of credit, with any bonus, will be in your balance in a moment.`, type: 'success' }
        : { title: 'Credit on the way', message: `What you paid for ${n} tokens will be in your balance in a moment.`, type: 'success' });
    }
    const cleanHash = hash.replace(/[?&](credit|bought)=\d+/, '').replace(/\?$/, '');
    history.replaceState(null, '', location.pathname + cleanHash);
  }

  return { open, close, checkReturn };
})();
