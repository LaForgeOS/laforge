/* Device preferences are shared across tabs. Each NICE page owns its own
   in-flight work. An app awaiting a local model uses one slot of each kind. */
const ComputeControls = (() => {
  const key = Utils.KEYS.compute;
  const modes = ['eco', 'auto', 'performance'];
  const mode = value => modes.includes(value) ? value : 'auto';

  function read() {
    let data;
    try { data = JSON.parse(localStorage.getItem(key)); } catch { /* unavailable or malformed */ }
    return { local: mode(data?.local), build: mode(data?.build) };
  }
  let current = read();
  function apply(next) {
    if (next.local === current.local && next.build === current.build) return;
    current = next;
    document.dispatchEvent(new Event('nc-compute-change'));
  }
  function setModes({ local = current.local, build = current.build }) {
    const next = { local: mode(local), build: mode(build) };
    let saved = true;
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { saved = false; }
    apply(next);
    return saved;
  }
  window.addEventListener('storage', e => {
    if (e.key === key || e.key === null) apply(read());
  });

  // Limit whole jobs, never individual steps inside a verification sequence.
  // Raising the limit starts waiting work immediately. Lowering it lets
  // active jobs finish before the next one can start.
  function queue(limit) {
    const pending = new Set();
    let running = 0;
    function drain() {
      for (const start of pending) {
        if (running >= limit()) break;
        start();
      }
    }
    document.addEventListener('nc-compute-change', drain);

    async function run(task) {
      running++;
      try { return await task(); }
      finally { running--; drain(); }
    }
    function submit({ signal, active, onQueue }, task) {
      return new Promise((resolve, reject) => {
        let timer;
        function remove() {
          pending.delete(start);
          signal?.removeEventListener('abort', abort);
          if (timer !== undefined) clearInterval(timer);
        }
        function abort() {
          remove();
          reject(new DOMException('Canceled.', 'AbortError'));
        }
        function ready() {
          try {
            if (!signal?.aborted && (!active || active())) return true;
            abort();
          } catch (error) {
            remove();
            reject(error);
          }
          return false;
        }
        function start() {
          if (!ready()) return;
          remove();
          resolve(run(task));
        }
        pending.add(start);
        drain();
        if (!pending.has(start) || !ready()) return;
        signal?.addEventListener('abort', abort, { once: true });
        // Some desktop calls expose only a shouldStop callback.
        if (active && !signal) timer = setInterval(ready, 150);
        try { onQueue?.(); } catch (error) { remove(); reject(error); }
      });
    }
    return { submit, running: () => running, waiting: () => pending.size };
  }

  const localMode = () => current.local;
  const buildMode = () => current.build;
  const localLimit = () => modes.indexOf(localMode()) + 1;
  const buildLimit = () => modes.indexOf(buildMode()) + 1;
  return {
    localMode, buildMode, localLimit, buildLimit, setModes,
    localQueue: queue(localLimit), buildQueue: queue(buildLimit),
  };
})();
if (typeof window !== 'undefined') window.ComputeControls = ComputeControls;
