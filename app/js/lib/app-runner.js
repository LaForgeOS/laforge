/* Fresh by default. Only a mounted app with a host storage key can
   restore its own local database. Only this session's port can
   return its state. The host sends one action or SELECT at a time and
   keeps assertions outside the app, including its database. */
const AppRunner = (() => {
  const START_MS = 20000;
  const STEP_MS = 10000;
  const infrastructure = message => Object.assign(new Error(message), { infrastructure: true });

  function snapshot(files) {
    if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('Expected app files.');
    const entries = Object.entries(files);
    const copy = Object.create(null);
    let size = 0;
    for (const [name, text] of entries) {
      if (name.length > 120 || !/^(?:package\.json|schema\.sql|style\.css|(?:[\w-]+\/)*[\w-][\w.-]*\.js)$/.test(name) || typeof text !== 'string')
        throw new Error('Use JavaScript, schema.sql, style.css and package.json files only.');
      size += text.length;
      if (entries.length > 24 || size > 256000) throw new Error('Use up to 24 files and 256,000 characters.');
      copy[name] = text;
    }
    for (const name of ['schema.sql', 'server.js', 'view.js']) {
      if (!(name in copy)) throw new Error('Missing ' + name + '.');
    }
    return copy;
  }

  async function open(files, { mount, signal, packages, storageKey, onStorage, audit = false, includeImages = false } = {}) {
    if (signal?.aborted) throw new DOMException('App cancelled.', 'AbortError');
    if (audit && (storageKey != null || mount)) throw infrastructure('Accessibility checks require a clean app.');
    const project = snapshot(files);
    const installed = packages ? structuredClone(packages) : {};
    const report = (status, message) => {
      if (!signal?.aborted) onStorage?.(status, message);
    };
    let store;
    if (storageKey != null) {
      if (!mount) throw infrastructure('Only an interactive preview can open a saved database.');
      try { store = await AppData.attach(storageKey, project, installed); }
      catch (error) {
        report('error', error.message);
        throw infrastructure(error.message);
      }
      if (signal?.aborted) throw new DOMException('App cancelled.', 'AbortError');
    }
    const restored = !!store?.bytes;
    const frame = document.createElement('iframe');
    frame.title = 'App preview';
    frame.className = 'nc-app-frame';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    function viewport(size) {
      const mobile = size === 'mobile';
      frame.style.width = mobile ? '390px' : '1280px';
      frame.style.height = mobile ? '844px' : '800px';
    }
    if (!mount) {
      // Keep layout for innerText, native controls and visibility checks.
      frame.tabIndex = -1;
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText = 'position:fixed;left:-12000px;top:0;width:1024px;height:768px;border:0;opacity:0;pointer-events:none';
      if (audit) {
        // Offscreen cross-process frames can throttle each resize by a
        // second. Keep the transparent, noninteractive frame behind chat.
        frame.style.left = '0';
        frame.style.zIndex = '-1';
        viewport('desktop');
      }
    }
    const channel = new MessageChannel();
    const port = channel.port1;
    let closed = false, state, pending;
    const abort = () => close(new DOMException('App cancelled.', 'AbortError'));
    function close(reason = new Error('The app is closed.'), keepError = false) {
      if (!keepError) {
        frame.remove();
        signal?.removeEventListener('abort', abort);
      }
      if (closed) return;
      closed = true;
      frame.onload = null;
      frame.onerror = null;
      port.close();
      if (pending) pending.reject(reason);
    }
    signal?.addEventListener('abort', abort, { once: true });

    // A mounted preview can also submit with the user's own click. Such
    // updates refresh state but never satisfy a pending host request.
    port.onmessage = async ({ data, ports }) => {
      if (closed || !data) return;
      if (data.snapshot && store && ports[0]) {
        const reply = ports[0];
        try {
          report('saving', 'Saving on this device…');
          await store.save(data.snapshot);
          reply.postMessage({ saved: true });
          if (!closed) report('saved', 'Saved on this device');
        } catch (error) {
          reply.postMessage({ error: error.message });
          if (!closed) report('error', error.message);
        } finally { reply.close(); }
        return;
      }
      if (audit && data.viewport && ports[0]) {
        viewport(data.viewport);
        // Flush iframe layout even in a background tab, where animation
        // frames may be suspended indefinitely.
        frame.getBoundingClientRect();
        ports[0].postMessage(true);
        ports[0].close();
        return;
      }
      if (data.state) {
        if ((store || Object.keys(installed).length) && data.version !== 2)
          return close(infrastructure('Reload LaForge to update the app runtime.'));
        if (audit && (data.auditVersion !== 4 || !Array.isArray(data.state.accessibility) || !Array.isArray(data.state.visual?.issues)))
          return close(infrastructure('Accessibility checks are unavailable. Reload LaForge and try again.'));
        state = data.state;
      }
      const failure = data.error && (data.infrastructure ? infrastructure(data.error) : new Error(data.error));
      if (data.fatal) return close(failure || infrastructure('The app stopped.'), !!(mount && state));
      if (data.manual || !pending) return;
      if (failure) pending.reject(failure);
      else pending.resolve(data.rows || data.state);
    };

    function request(message, start) {
      if (closed) return Promise.reject(new Error('The app is closed.'));
      if (pending) return Promise.reject(new Error('Wait for the current action to finish.'));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => close(infrastructure('The isolated app frame did not respond.')), (start ? START_MS : STEP_MS) + 3000);
        const finish = callback => result => {
          clearTimeout(timer);
          pending = null;
          callback(result);
        };
        pending = { resolve: finish(resolve), reject: finish(reject) };
        if (start) start();
        else {
          try { port.postMessage(message); }
          catch { pending.reject(new Error('App fields must be plain data.')); }
        }
      });
    }

    const session = {
      get state() { return state; },
      async act(action, fields = {}) {
        if (typeof action !== 'string' || action.length > 64 || !fields || typeof fields !== 'object' || Array.isArray(fields) ||
            Object.keys(fields).length > 128 || Object.values(fields).some(v => !['boolean', 'string', 'number'].includes(typeof v)) ||
            JSON.stringify(fields).length > 50000) throw new Error('Use a named action and simple form fields.');
        return request({ type: 'act', action, fields });
      },
      async query(sql) {
        if (typeof sql !== 'string' || sql.length > 10000 || !/^\s*select\b[^;]*;?\s*$/i.test(sql))
          throw new Error('Use one read-only SELECT query.');
        return request({ type: 'query', sql });
      },
      close: () => close(),
    };

    try {
      await request(null, () => {
        // The page itself has no network permission. Supply only the two
        // fixed worker bundles, fetched by LaForge from its own package.
        const loaded = new Promise((resolve, reject) => {
          frame.onload = resolve;
          frame.onerror = reject;
        });
        // Desktop serves just these two bundled documents on a separate
        // origin. Neither verification nor Open app needs the public site.
        const origin = window.NiceDesktop?.isDesktop ? 'nice://sandbox' : location.origin;
        frame.src = origin + (audit ? '/public/app-audit.html?v=4' : '/public/app-frame.html?v=5');
        (mount || document.body).appendChild(frame);
        Promise.all([loaded, Promise.resolve().then(() => AppAssets.load())]).then(([, assets]) => {
          if (closed) return;
          frame.onload = null;
          frame.onerror = null;
          const saved = store?.bytes;
          frame.contentWindow.postMessage({
            type: 'nice-app-open', files: project, packages: installed, assets, includeImages: audit && includeImages, persistent: !!store, saved,
          }, '*', saved ? [channel.port2, saved.buffer] : [channel.port2]);
        }).catch(() => close(infrastructure('Could not load the isolated app runtime. Reload LaForge and try again.')));
      });
      if (store) report(restored ? 'restored' : 'ready', restored ? 'Restored from this device' : 'Saved on this device');
      return session;
    } catch (error) {
      close();
      throw error;
    }
  }

  return { open };
})();
if (typeof window !== 'undefined') window.AppRunner = AppRunner;
