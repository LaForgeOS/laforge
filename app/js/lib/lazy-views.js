/* ═══════════════════════════════════════════════════════════════════
   LaForge — screens loaded when first opened
   On laforgeos.com the app ships as one script (scripts/build.js), and a
   few screens that are only reached by their own address (Models,
   Settings, Profile and the like: build.js's LAZY) ship apart from it, a
   file each, so the first visit doesn't wait for them. The page lists each
   one as <link rel="prefetch" data-view="Name" href="…">: the browser
   fetches them when it's idle, and the service worker keeps them for
   offline use.

   LazyViews.view() is what the router holds for such a screen: it has the
   screen's title, and its first draw loads the script, then draws the
   screen itself. Where the screen's script has already run (the
   repository's page, which loads every script, and the desktop and phone
   apps) it hands over at once and nothing is fetched.
═══════════════════════════════════════════════════════════════════ */

const LazyViews = (() => {
  const _loading = {};   // name → the promise of its script having run

  /* Runs the script the page lists for `name` (once), and resolves when it
     has. Fails when the page lists none, or the script can't be fetched
     (offline, never opened), so the router shows its error page. */
  function load(name) {
    if (_loading[name]) return _loading[name];
    const link = document.querySelector(`link[rel="prefetch"][data-view="${name}"]`);
    if (!link) return Promise.reject(new Error(`No script for ${name} on this page`));
    _loading[name] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      // The same address as the prefetch, so it comes from the browser's cache.
      s.src = link.href;
      s.onload = () => resolve();
      s.onerror = () => {
        delete _loading[name];
        s.remove();
        reject(new Error(`${name} could not be loaded. Check your connection and try again.`));
      };
      document.head.appendChild(s);
    });
    return _loading[name];
  }

  /**
   * The router's stand-in for a screen that may load later.
   * @param {string} name   its global, e.g. 'VaultView' (the page's data-view)
   * @param {string} title  its title, which the router reads before drawing
   * @param {function(): ?Object} get  the screen once its script has run:
   *   `() => typeof VaultView !== 'undefined' ? VaultView : null`
   */
  function view(name, title, get) {
    let draws = 0;        // each draw's number: only the latest one draws
    let shown = null;     // the screen this stand-in last drew, to tear down
    const stand = {
      title,
      // A sidebar can request the same script before this screen opens.
      ready() { return get() ? Promise.resolve() : load(name); },
      render(el, params) {
        const draw = ++draws;
        const now = get();
        if (now) { shown = now; return now.render(el, params); }
        return load(name).then(() => {
          // Left (or drawn again) while the script was on its way.
          if (draw !== draws || (typeof Router !== 'undefined' && Router.drawn && Router.drawn() !== stand)) return;
          const v = get();
          if (!v) throw new Error(`${name} did not load`);
          shown = v;
          return v.render(el, params);
        });
      },
      destroy() {
        draws++;
        const v = shown;
        shown = null;
        if (v && v.destroy) v.destroy();
      },
    };
    return stand;
  }

  return { view, load };
})();
