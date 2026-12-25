/* ═══════════════════════════════════════════════════════════════════
   NICE — Usage (#/usage)
   What replies cost in the last 30 days, by model: a page of its own
   since 2026-12-22, beside Credit in the account menu. The reading and
   the table are Credit's (WalletView.loadSpend, usageHTML), so the two
   pages always agree.
═══════════════════════════════════════════════════════════════════ */

const UsageView = (() => {
  const title = 'Usage';
  // Counts draws and reads, so one that comes back late (another account,
  // another page, a newer read) paints nothing.
  let _seq = 0;

  function render(el) {
    _draw(el);
    // The account loads after a page opened by its address, and can change.
    State.onScoped('user', () => _draw(el));
    // A reply elsewhere moved the total: read again, the table staying up.
    State.onScoped('credit_usage', () => { if (State.get('user')) _load(el); });
  }

  function _draw(el) {
    _seq++;
    const user = State.get('user');
    if (!user && !Utils.hasAuthSession()) {
      el.innerHTML = `
        <div class="wallet-wrap">
          <div class="wallet-card">
            <p class="wallet-signin">Sign in to see what your replies used and cost. The free models need no credit and aren't counted.</p>
            <button type="button" class="btn btn-sm btn-primary" data-action="sign-in">Sign in</button>
          </div>
        </div>`;
      el.querySelector('[data-action="sign-in"]').addEventListener('click', () => { if (typeof AuthModal !== 'undefined' && AuthModal.open) AuthModal.open(); });
      return;
    }
    el.innerHTML = `
      <div class="wallet-wrap">
        <section class="wallet-section">
          <p class="wallet-section-sub">What replies cost in the last 30 days. The free models aren't counted. <a href="#/billing" class="link">See your credit</a></p>
          <div class="wallet-usage" id="usage-models"><p class="wallet-empty">Loading usage…</p></div>
        </section>
      </div>`;
    if (user) _load(el);
  }

  async function _load(el, again) {
    const seq = ++_seq;
    const box = () => el.querySelector('#usage-models');
    try {
      if (!SB.client) throw new Error('No connection');
      const spend = await WalletView.loadSpend();
      if (seq === _seq && box()) box().innerHTML = WalletView.usageHTML(spend);
    } catch {
      // A failed reread leaves the table that is already up.
      if (seq !== _seq || !box() || box().querySelector('.wallet-usage-list')) return;
      box().innerHTML = '<p class="wallet-empty" role="alert">Could not load your usage.</p><p class="wallet-note"><button type="button" class="btn btn-sm">Try again</button></p>';
      const btn = box().querySelector('button');
      btn.addEventListener('click', () => { box().innerHTML = '<p class="wallet-empty">Loading usage…</p>'; _load(el, true); });
      if (again) btn.focus();
    }
  }

  function destroy() { _seq++; }

  return { title, render, destroy };
})();
