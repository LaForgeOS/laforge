/* ═══════════════════════════════════════════════════════════════════
   NICE — Confirm
   The app's own "are you sure?" box, in place of window.confirm, which
   some windows answer "no" without showing anything (the desktop app,
   embedded browsers). Confirm.ask resolves true for the confirm button,
   false for Cancel, Escape, a click outside or leaving the page.

     if (!await Confirm.ask({ title: 'Delete the chat?', message: '…', confirm: 'Delete', danger: true })) return;

   unasked: the box comes up by itself (a model wants to send an email), and
   may do so while someone types. No button has the focus then, so the space
   or Enter meant for the message answers nothing.

   cancel: '' leaves one button, for something to be told, not asked.

   dismissed: what Escape, a click outside and leaving the page answer, where
   that is not the same as pressing the second button.

   One is asked at a time: the next waits until the first has its answer.
═══════════════════════════════════════════════════════════════════ */

const Confirm = (() => {
  let _open = null; // the overlay while a box is up
  const _waiting = []; // what shows each question asked under it, in turn
  const SETTLE_MS = 500;

  function ask(opts = {}) {
    if (opts.signal?.aborted) return Promise.resolve(false);
    if (!_open || !_open.isConnected) return _show(opts);
    const here = location.hash;
    return new Promise((resolve) => _waiting.push(() => {
      // One about a page that is gone by now is not asked any more.
      if (opts.signal?.aborted) { resolve(false); _next(); }
      else if (!opts.unasked && location.hash !== here) { resolve(opts.dismissed === undefined ? false : opts.dismissed); _next(); }
      else resolve(_show(opts, true));
    }));
  }
  const _next = () => { const show = _waiting.shift(); if (show) show(); };

  function _show({ title = 'Are you sure?', message = '', confirm = 'OK', cancel = 'Cancel', danger = false, unasked = false, dismissed = false, signal, files } = {}, waited = false) {
    const back = document.activeElement;
    const shown = Date.now();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open confirm-overlay';
    overlay.innerHTML = `
      <div class="modal-box confirm-box" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title"${message ? ' aria-describedby="confirm-msg"' : ''}>
        <div class="modal-body">
          <h3 class="modal-title" id="confirm-title">${Utils.esc(title)}</h3>
          ${message ? `<p class="confirm-msg" id="confirm-msg">${Utils.esc(message)}</p>` : ''}
          <div class="confirm-acts">
            ${cancel ? `<button type="button" class="btn btn-sm" data-answer="no">${Utils.esc(cancel)}</button>` : ''}
            <button type="button" class="btn btn-sm btn-primary" data-answer="yes">${Utils.esc(confirm)}</button>
          </div>
        </div>
      </div>`;
    // Review source as inert text. Never render, execute or fetch a site
    // supplied by a tool. Users can inspect every file before publishing.
    if (files?.length) {
      overlay.querySelector('.confirm-box').classList.add('confirm-site');
      const list = document.createElement('div');
      list.className = 'confirm-files';
      for (const { path, content } of files) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = path;
        const pre = document.createElement('pre');
        pre.textContent = content;
        details.append(summary, pre);
        list.append(details);
      }
      overlay.querySelector('.confirm-acts').before(list);
    }
    Utils.toFront(overlay);

    return new Promise((resolve) => {
      let done = false;
      const finish = (yes) => {
        if (done) return;
        done = true;
        signal?.removeEventListener('abort', abort);
        overlay.remove();
        document.removeEventListener('keydown', onKey, true);
        stay();
        if (_open === overlay) _open = null;
        if (back && back.isConnected && back.focus) back.focus({ preventScroll: true, focusVisible: Utils.byKey() });
        resolve(yes);
        if (!_open) _next();
      };
      // Come right after another, it lies where that one was answered: the
      // second press of a double click is not an answer to it.
      const tooSoon = () => waited && Date.now() - shown < SETTLE_MS;
      const box = overlay.querySelector('.confirm-box');
      const buttons = () => [...overlay.querySelectorAll('summary, [data-answer]')];
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!tooSoon()) finish(dismissed); }
        else if (e.key === 'Tab') {
          // Focus stays inside the box.
          const [first, last] = [buttons()[0], buttons().at(-1)];
          if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      };
      overlay.addEventListener('click', (e) => {
        if (tooSoon()) return;
        const b = e.target.closest('[data-answer]');
        if (b) finish(b.dataset.answer === 'yes');
        else if (e.target === overlay) finish(dismissed);
      });
      document.addEventListener('keydown', onKey, true);
      // One that came up by itself is about a chat, wherever the reader is.
      const abort = () => finish(false);
      signal?.addEventListener('abort', abort);
      const stay = unasked ? () => {} : Utils.onLeave(() => finish(dismissed));
      _open = overlay;
      if (unasked) { box.tabIndex = -1; box.focus(); return; }
      // A destructive answer is never the one Enter lands on by default.
      (danger ? buttons()[0] : buttons().at(-1)).focus();
    });
  }

  return { ask };
})();
