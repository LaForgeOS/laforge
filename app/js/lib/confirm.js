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
═══════════════════════════════════════════════════════════════════ */

const Confirm = (() => {
  let _open = null; // { overlay, finish } while a box is up

  function ask({ title = 'Are you sure?', message = '', confirm = 'OK', cancel = 'Cancel', danger = false, unasked = false } = {}) {
    if (_open) _open.finish(false);
    const back = document.activeElement;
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
    Utils.toFront(overlay);

    return new Promise((resolve) => {
      const finish = (yes) => {
        if (!_open || _open.overlay !== overlay) return;
        overlay.remove();
        document.removeEventListener('keydown', onKey, true);
        stay();
        _open = null;
        if (back && back.isConnected && back.focus) back.focus();
        resolve(!!yes);
      };
      const box = overlay.querySelector('.confirm-box');
      const buttons = () => [...overlay.querySelectorAll('[data-answer]')];
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        else if (e.key === 'Tab') {
          // Focus stays inside the box.
          const [first, last] = [buttons()[0], buttons().at(-1)];
          if (e.shiftKey && (document.activeElement === first || document.activeElement === box)) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      };
      overlay.addEventListener('click', (e) => {
        const b = e.target.closest('[data-answer]');
        if (b) finish(b.dataset.answer === 'yes');
        else if (e.target === overlay) finish(false);
      });
      document.addEventListener('keydown', onKey, true);
      // One that came up by itself is about a chat, wherever the reader is.
      const stay = unasked ? () => {} : Utils.onLeave(() => finish(false));
      _open = { overlay, finish };
      if (unasked) { box.tabIndex = -1; box.focus(); return; }
      // A destructive answer is never the one Enter lands on by default.
      (danger ? buttons()[0] : buttons().at(-1)).focus();
    });
  }

  return { ask };
})();
