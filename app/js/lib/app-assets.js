// Read the pinned workers as text only when a preview opens. Only the
// sandbox frame creates workers. npm run build:workers updates the hashes.
const AppAssets = (() => {
  // BEGIN generated metadata
  const versions = Object.freeze({"dayjs":"1.11.23","lodash":"4.18.1","decimal.js":"10.6.0"});
  const sqlite = '1.17.0';
  const hashes = {"program":"YdQlBRP/YPiLlKKHdtI8XH8UAt84rPUfyIvilpDS3xQ=","database":"aZqGXebuVB/YRWahDSVK3DZhAzurTAs2KewpnZeUSMI="};
  // END generated metadata

  let pending;
  async function asset(name) {
    const hash = hashes[name];
    const res = await fetch('./vendor/app-' + name + '.js?v=' + encodeURIComponent(hash), {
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

  return { load, versions, sqlite };
})();
if (typeof window !== 'undefined') window.AppAssets = AppAssets;
