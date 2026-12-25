/* ═══════════════════════════════════════════════════════════════════
   NICE — Upgrade Modal
   There are no plans to upgrade to since 2026-12-03: paid models run on
   tokens bought in packs. Anything that used to open the Pro pitch now
   asks a signed-out user to sign in, and takes a signed-in one to
   Credit, where they buy it. The name stays so callers keep working.
═══════════════════════════════════════════════════════════════════ */

const UpgradeModal = (() => {
  function open(/* legacy args ignored */) {
    const user = typeof State !== 'undefined' ? State.get('user') : null;
    if (!user) {
      if (typeof AuthModal !== 'undefined' && AuthModal.open) AuthModal.open();
      else if (typeof Notify !== 'undefined') Notify.send({ title: 'Sign in to use this model', message: 'Sign in, then add credit on the Credit page.', type: 'warning' });
      return;
    }
    if (typeof Router !== 'undefined') Router.navigate('/billing');
  }

  function close() {}

  /* Back from a purchase: Stripe returns to #/billing?credit=<dollars>
     (or ?bought=<tokens> from a checkout started before the switch).
     Anyone can write that address, so the amount is said only in the tab
     that started the purchase. The desktop app's checkout is in a browser,
     which knows of none. */
  function checkReturn() {
    const hash = location.hash || '';
    const m = hash.match(/[?&](credit|bought)=(\d+)/);
    if (!m) return;
    let started = null;
    try { started = sessionStorage.getItem('nice-bought'); sessionStorage.removeItem('nice-bought'); } catch { /* storage off */ }
    if (typeof Notify !== 'undefined') {
      Notify.send(m[1] === 'credit' && started === m[2]
        ? { title: 'Credit on the way', message: `$${Number(m[2]).toLocaleString('en-US')} of credit, with any bonus, will be in your balance in a moment.`, type: 'success' }
        : { title: 'Back from checkout', message: 'What you paid for will be in your balance in a moment.', type: 'info' });
    }
    const cleanHash = hash.replace(/[?&](credit|bought)=\d+/, '').replace(/\?$/, '');
    history.replaceState(null, '', location.pathname + cleanHash);
  }

  return { open, close, checkReturn };
})();
