/* ═══════════════════════════════════════════════════════════════════
   NICE — CodeRunner
   Runs JavaScript a model wrote (the run_code tool in a chat with data
   files) and answers with what it printed and returned. The code runs in
   public/code-frame.html, framed hidden and sandboxed to scripts with no
   origin, in a worker it starts per run: it can't reach La Forge's
   storage, session or the network, and a run past MS is stopped. La
   Forge's own policy would refuse to run it at all, which is why it goes
   to a frame with a policy of its own.
═══════════════════════════════════════════════════════════════════ */
const CodeRunner = (() => {
  const MS = 10000;
  const CODE_MAX = 100000;
  let _frame = null;
  let _ready = null;
  let _seq = 0;
  const _waiting = new Map(); // run id → resolve

  function _url() {
    const desk = typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.isDesktop;
    const origin = desk && Utils.publicOrigin ? Utils.publicOrigin() : location.origin;
    return origin + '/public/code-frame.html';
  }

  function _onMessage(e) {
    if (!_frame || e.source !== _frame.contentWindow || !e.data) return;
    if (e.data.type === 'nice-run-ready' && _ready) { _ready.resolve(); return; }
    if (e.data.type !== 'nice-run-result') return;
    const done = _waiting.get(e.data.id);
    if (!done) return;
    _waiting.delete(e.data.id);
    const { type, id, ...r } = e.data;
    done(r);
  }

  function _open() {
    if (_ready) return _ready.promise;
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    _ready = { promise, resolve };
    window.addEventListener('message', _onMessage);
    _frame = document.createElement('iframe');
    _frame.setAttribute('sandbox', 'allow-scripts');
    _frame.setAttribute('referrerpolicy', 'no-referrer');
    _frame.setAttribute('aria-hidden', 'true');
    _frame.tabIndex = -1;
    _frame.title = 'Code runner';
    _frame.className = 'nc-code-frame';
    _frame.hidden = true;
    _frame.src = _url();
    document.body.appendChild(_frame);
    return promise;
  }

  /** Runs code with the files ({ name: text }): { output, result?, error?, cut? }. */
  async function run(code, files) {
    const src = String(code == null ? '' : code);
    if (!src.trim()) return { error: 'There is no code to run.' };
    if (src.length > CODE_MAX) return { error: 'The code is too long to run (' + CODE_MAX.toLocaleString() + ' characters at most).' };
    const opened = _open();
    const late = new Promise((r) => setTimeout(() => r('late'), 8000));
    if (await Promise.race([opened.then(() => 'ok'), late]) === 'late') { _close(); return { error: 'The code runner did not start. Try again.' }; }
    const id = 'r' + (++_seq);
    return new Promise((resolve) => {
      // A frame that never answers still lets the turn go on.
      const timer = setTimeout(() => { if (_waiting.delete(id)) resolve({ error: 'Stopped: the code ran past ' + Math.round(MS / 1000) + ' seconds.' }); }, MS + 3000);
      _waiting.set(id, (r) => { clearTimeout(timer); resolve(r); });
      _frame.contentWindow.postMessage({ type: 'nice-run', id, code: src, files: files || {}, ms: MS }, '*');
    });
  }

  function _close() {
    if (_frame) _frame.remove();
    _frame = null;
    _ready = null;
    window.removeEventListener('message', _onMessage);
  }

  return { run, MS, _close };
})();

if (typeof window !== 'undefined') window.CodeRunner = CodeRunner;
