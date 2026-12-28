// Read the pinned workers as text only when a preview opens. Only the
// sandbox frame creates workers. npm run build:workers updates the hashes.
const AppAssets = (() => {
  // BEGIN generated metadata
  const versions = Object.freeze({"dayjs":"1.11.23","lodash":"4.18.1","decimal.js":"10.6.0"});
  const sqlite = '1.17.0';
  const hashes = {"program":"Y06yuKKL9hPj+cB5Y09HZr4YRdaq8I3Tkg+Fa1cZLcU=","database":"79ehNOjwZjLQyl8kOlpa1ogHwbwrvtf/mQdj+CNb2Ko="};
  const integrity = Object.freeze({"launch":"6FYoFubYV1VWmCN4jmK+pqJhuVz4OGiTeRt/T8UlpGg=","frame":"QEOkknT91Y1WzziiHs5r3RlRGCeUZAVewYqNq+T8Keg="});
  const frameVersion = "4043a49274fdd58d";
  const launchVersion = "e8562816e6d85755";
  // END generated metadata

  // Keep a published runtime path immutable. When changing its contract,
  // bump the directory and keep serving previous versions for shared apps.
  const base = './vendor/runtime/v2/';
  let pending;
  async function asset(name) {
    const hash = hashes[name];
    const res = await fetch(base + name + '.js?v=' + encodeURIComponent(hash), {
      mode: 'same-origin', credentials: 'omit', redirect: 'error', integrity: 'sha256-' + hash,
    });
    if (!res.ok) throw new Error('Could not load the ' + name + ' worker.');
    return res.text();
  }

  function load() {
    if (!pending) {
      pending = Promise.all([asset('program'), asset('database')])
        .then(([program, database]) => Object.freeze({ program, database }))
        .catch(error => { pending = null; throw error; });
    }
    return pending;
  }

  return { load, versions, sqlite, integrity, frameVersion, launchVersion };
})();
if (typeof window !== 'undefined') window.AppAssets = AppAssets;
