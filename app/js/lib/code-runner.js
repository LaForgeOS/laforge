/* ═══════════════════════════════════════════════════════════════════
   NICE — CodeRunner
   The code runs in public/code-frame.html, framed hidden and sandboxed
   to scripts with no origin, in a worker it starts per run. It can't
   reach LaForge's storage, session or the network. Only run() receives
   files. check() invokes a function and returns its actual value. The
   expected answer and the comparison stay outside the sandbox.
═══════════════════════════════════════════════════════════════════ */
const CodeRunner = (() => {
  const MS = 10000;
  const CODE_MAX = 100000;
  const READY_MS = 8000;
  const START_ERROR = 'The code runner did not start. Try again.';
  const CANCELLED = 'Code execution cancelled.';
  let _frame = null;
  let _ready = null;
  let _seq = 0;
  const _waiting = new Map(); // run id → finish

  function _url() {
    const desk = typeof window !== 'undefined' && window.NiceDesktop && window.NiceDesktop.isDesktop;
    const origin = desk && Utils.publicOrigin ? Utils.publicOrigin() : location.origin;
    return origin + '/public/code-frame.html?v=2';
  }

  function _onMessage(e) {
    if (!_frame?.contentWindow || e.source !== _frame.contentWindow || !e.data) return;
    if (e.data.type === 'nice-run-ready' && _ready) {
      clearTimeout(_ready.timer);
      _ready.resolve(e.data.version);
      return;
    }
    if (e.data.type !== 'nice-run-result') return;
    const done = _waiting.get(e.data.id);
    if (!done) return;
    const { type, id, ...r } = e.data;
    done(r);
  }

  function _open() {
    if (_ready) return _ready.promise;
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    _ready = { promise, resolve, timer: setTimeout(_close, READY_MS) };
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

  async function _send(code, input, signal) {
    if (signal && signal.aborted) return { error: CANCELLED };
    const src = String(code == null ? '' : code);
    if (!src.trim()) return { error: 'There is no code to run.' };
    if (src.length > CODE_MAX) return { error: 'The code is too long to run (' + CODE_MAX.toLocaleString() + ' characters at most).' };
    const id = 'r' + (++_seq);
    return new Promise((resolve) => {
      let timer;
      const finish = (result) => {
        if (!_waiting.delete(id)) return;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', abort);
        resolve(result);
      };
      const cancel = (error) => {
        if (timer && _frame?.contentWindow) _frame.contentWindow.postMessage({ type: 'nice-run-cancel', id }, '*');
        finish({ error });
      };
      const abort = () => cancel(CANCELLED);
      _waiting.set(id, finish);
      if (signal) signal.addEventListener('abort', abort, { once: true });
      _open().then((version) => {
        if (!_waiting.has(id)) return;
        // A cached, older frame runs a file script. Don't send it a check.
        if (input.name && version !== 2) return finish({ error: 'Reload LaForge to update the code runner.' });
        timer = setTimeout(() => cancel('Stopped: the code ran past ' + Math.round(MS / 1000) + ' seconds.'), MS + 3000);
        try {
          _frame.contentWindow.postMessage({ type: 'nice-run', id, code: src, ms: MS, ...input }, '*');
        } catch {
          finish({ error: 'The code runner could not read its input.' });
        }
      });
    });
  }

  /** Runs code with the files ({ name: text }): { output, result?, error?, cut? }. */
  function run(code, files) {
    return _send(code, { files: files || {} });
  }

  /** A fresh worker per example. Resolves to { value, output, cut } or { error, ... }. */
  async function check(code, name, args, signal) {
    if (typeof name !== 'string' || !/^[A-Za-z_$][\w$]{0,127}$/.test(name)) return { error: 'Invalid JavaScript function name.' };
    if (!Array.isArray(args)) return { error: 'Expected a JSON array of arguments.' };
    try {
      if (JSON.stringify(args).length > 50000) return { error: 'The arguments exceed 50,000 characters.' };
    } catch {
      return { error: 'Expected a JSON array of arguments.' };
    }
    return _send(code, { name, args }, signal);
  }

  function _close() {
    if (_ready) {
      clearTimeout(_ready.timer);
      _ready.resolve();
    }
    if (_frame) _frame.remove();
    _frame = null;
    _ready = null;
    window.removeEventListener('message', _onMessage);
    for (const finish of _waiting.values()) finish({ error: START_ERROR });
  }

  return { run, check, MS, _close };
})();

if (typeof window !== 'undefined') window.CodeRunner = CodeRunner;
