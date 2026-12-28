/* Resolve exact public npm versions as inert data. Only the isolated app
   worker can import the installed modules. Never invoke an installer,
   follow package-provided URLs, run lifecycle hooks or write to disk. */
const AppNpm = (() => {
  const REGISTRY = 'https://registry.npmjs.org/';
  const MAX_CODE = 160 * 1024;
  const INTEGRITY = /^sha512-[a-zA-Z0-9+/]{86}==$/;
  const NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
  const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
  const plain = x => x !== null && typeof x === 'object' && !Array.isArray(x);
  const pathOK = path => typeof path === 'string' && path.length <= 200 &&
    path.split('/').every(segment => /^[a-zA-Z0-9_.@-]+$/.test(segment) &&
      !['.', '..', '__proto__', 'node_modules'].includes(segment));
  const modulePath = path => pathOK(path) && /\.m?js$/.test(path);
  const size = s => new TextEncoder().encode(s).length;
  const decode = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const invalid = () => { throw new Error('Invalid npm archive. Use a small browser ES module.'); };

  function parse(files) {
    if (!Object.hasOwn(files, 'package.json')) return {};
    const raw = files['package.json'];
    let manifest;
    if (typeof raw === 'string' && raw.length <= 4096) {
      try { manifest = JSON.parse(raw); } catch { /* report the supported shape below */ }
    }
    if (!plain(manifest) || !plain(manifest.dependencies) ||
        Object.keys(manifest).some(k => !['name','version','type','private','description','dependencies'].includes(k)))
      throw new Error('Use a small package.json with a dependencies object, no scripts or install settings.');
    const deps = manifest.dependencies;
    if (Object.keys(deps).length > 4) throw new Error('Install up to four browser npm packages per app.');
    for (const [name, version] of Object.entries(deps)) {
      if (!NAME.test(name) || name.length > 214 || ['constructor','prototype','node_modules'].includes(name) ||
          typeof version !== 'string' || version.length > 64 || !VERSION.test(version))
        throw new Error('Use public npm package names with exact versions, such as "camelcase": "8.0.0".');
      if (['dayjs','lodash','decimal.js','sql.js'].includes(name))
        throw new Error(name + ' is already provided by LaForge. Remove it from package.json.');
    }
    return deps;
  }

  // Recheck stored records before passing a project to another worker.
  // This validates the shape and bounds, not the trustworthiness of code.
  function validate(files, packages = {}) {
    const deps = parse(files);
    const fail = () => { throw new Error('Installed packages do not match package.json. Recheck the app.'); };
    if (!plain(packages) || Object.keys(packages).length !== Object.keys(deps).length) fail();
    let total = 0;
    for (const [name, version] of Object.entries(deps)) {
      if (!Object.hasOwn(packages, name)) fail();
      const pkg = packages[name];
      if (!plain(pkg) || Object.keys(pkg).length !== 5 || pkg.version !== version ||
          typeof pkg.integrity !== 'string' || !INTEGRITY.test(pkg.integrity) ||
          typeof pkg.license !== 'string' || pkg.license.length > 20000 ||
          !plain(pkg.files) || Object.keys(pkg.files).length > 128 ||
          !modulePath(pkg.entry) || !Object.hasOwn(pkg.files, pkg.entry)) fail();
      total += size(pkg.license);
      for (const [path, body] of Object.entries(pkg.files)) {
        if (!modulePath(path) || typeof body !== 'string' || body.length > MAX_CODE) fail();
        total += size(body) + size(path);
        if (total > MAX_CODE) throw new Error('Keep installed npm modules and licenses under 160 KiB total.');
      }
    }
    return packages;
  }

  async function bounded(stream, limit, signal) {
    const reader = stream.getReader();
    const output = new Uint8Array(limit);
    let at = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) return output.subarray(0, at);
        if (at + value.length > limit) throw new Error('npm download or unpacked archive exceeds the size limit.');
        output.set(value, at);
        at += value.length;
      }
    } finally { await reader.cancel().catch(() => {}); }
  }

  async function get(path, limit, signal) {
    const res = await fetch(REGISTRY + path, {
      mode: 'cors', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal,
    });
    if (!res.ok || !res.body) throw new Error('npm registry returned HTTP ' + res.status + '.');
    return bounded(res.body, limit, signal);
  }

  // Only support plain ustar records. No symlinks, hard links, extended
  // headers, nested archives, path traversal or special file types.
  function unpack(bytes) {
    const result = new Map();
    let at = 0, records = 0;
    if (bytes.length % 512) invalid();
    while (at + 512 <= bytes.length && ++records <= 512) {
      const h = bytes.subarray(at, at + 512);
      if (h.every(n => n === 0)) {
        if (at + 1024 > bytes.length || bytes.subarray(at).some(n => n !== 0)) invalid();
        return result;
      }
      const field = (start, end) => decode(h.subarray(start, end)).split('\0')[0];
      const octal = (start, end) => {
        const str = field(start, end).trim();
        if (!/^[0-7]+$/.test(str)) invalid();
        return parseInt(str, 8);
      };
      const sum = h.reduce((n, c, i) => n + (i >= 148 && i < 156 ? 32 : c), 0);
      if (field(257, 263) !== 'ustar' || sum !== octal(148, 156)) invalid();
      const length = octal(124, 136);
      const prefix = field(345, 500);
      const path = (prefix ? prefix + '/' : '') + field(0, 100);
      at += 512;
      if (!path.startsWith('package/') || at + length > bytes.length) invalid();
      const name = path.slice(8);
      if (h[156] === 53 && !length && (!name || pathOK(name.replace(/\/$/, '')))) continue;
      if (![0, 48].includes(h[156]) || !pathOK(name) || result.has(name)) invalid();
      result.set(name, bytes.subarray(at, at + length));
      at += Math.ceil(length / 512) * 512;
    }
    invalid();
  }

  function target(value, depth = 0) {
    if (typeof value === 'string') return value;
    if (depth > 6 || !plain(value)) return;
    for (const condition of ['browser','import','module','default']) {
      const path = target(value[condition], depth + 1);
      if (path) return path;
    }
  }

  function extract(bytes, name, version, integrity) {
    const records = unpack(bytes);
    if (!records.has('package.json')) invalid();
    const meta = JSON.parse(decode(records.get('package.json')));
    if (!plain(meta) || meta.name !== name || meta.version !== version) invalid();
    const root = meta.exports?.['.'] ?? meta.exports;
    const entry = (target(root) || target(meta.module) || target(meta.browser) ||
      target(meta.main) || 'index.js').replace(/^\.\//, '');
    if (!modulePath(entry) || !records.has(entry) ||
        !(entry.endsWith('.mjs') || meta.type === 'module' || target(meta.module) || target(root?.import)))
      throw new Error(name + ' needs a browser-ready ES module entry point.');
    const files = {};
    let license = '';
    for (const [path, content] of records) {
      if (modulePath(path)) files[path] = decode(content);
      if (/^licen[sc]e(?:\.(?:md|txt))?$/i.test(path)) license = decode(content);
    }
    if (!license && typeof meta.license === 'string') license = meta.license;
    return { version, integrity, entry, files, license };
  }

  async function download(name, version, signal) {
    const metadata = await get(name.replaceAll('/', '%2F') + '/' + version, 256 * 1024, signal);
    const meta = JSON.parse(decode(metadata));
    const archive = name + '/-/' + name.split('/').pop() + '-' + version + '.tgz';
    const integrity = meta?.dist?.integrity;
    if (meta?.name !== name || meta.version !== version || meta.dist?.tarball !== REGISTRY + archive ||
        typeof integrity !== 'string' || !INTEGRITY.test(integrity))
      throw new Error('Invalid registry metadata or missing SHA-512 integrity.');
    const bytes = await get(archive, 512 * 1024, signal);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', bytes));
    if ('sha512-' + btoa(String.fromCharCode(...digest)) !== integrity)
      throw new Error('npm archive integrity check failed.');
    // Feed the inflater small chunks and also bound the decompressed stream.
    let at = 0;
    const compressed = new ReadableStream({
      pull(controller) {
        if (at >= bytes.length) return controller.close();
        controller.enqueue(bytes.subarray(at, at += 4096));
      },
    });
    const tar = await bounded(compressed.pipeThrough(new DecompressionStream('gzip')), 2 * 1024 * 1024, signal);
    return extract(tar, name, version, integrity);
  }

  async function install(files, { signal } = {}) {
    const deps = parse(files);
    const result = {};
    if (!Object.keys(deps).length) return result;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.throwIfAborted();
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, 30000);
    try {
      for (const [name, version] of Object.entries(deps)) {
        try { result[name] = await download(name, version, controller.signal); }
        catch (err) {
          signal?.throwIfAborted();
          const reason = controller.signal.aborted ? 'Download timed out.' : err.message;
          throw new Error('Could not install ' + name + '@' + version + '. ' + reason);
        }
      }
      return validate(files, result);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
    }
  }

  return { parse, install, validate };
})();
if (typeof window !== 'undefined') window.AppNpm = AppNpm;
