/* ═══════════════════════════════════════════════════════════════════
   NICE — Hash Router
   SPA routing with param extraction and view lifecycle.
═══════════════════════════════════════════════════════════════════ */

/**
 * @typedef {Object} RouterModule
 * @property {function(string, Object): void} on — Register a route pattern with a view object
 * @property {function(string): void} navigate — Navigate to a hash path programmatically
 * @property {function(): string} path — Get the current hash path (without query params)
 * @property {function(): Object.<string,string>} query — Parse query params from window.location.search
 * @property {function(): Object.<string,string>} hashQuery — Parse query params after the hash path
 * @property {function(HTMLElement): void} init — Start the router, rendering into the given container element
 * @property {function(): void} focusPage — Put the keyboard on the page as a whole
 * @property {function(): ?Object} drawn — The view the router has drawn (null while a swap is on its way)
 */

const Router = (() => {
  const _routes = [];
  // The view whose render ran, so the one to tear down: a route replaced
  // while its animated swap was still waiting never drew, and is not torn down.
  let _currentView = null;
  let _el = null;

  /* Register a route: Router.on('/chat/:id', NiceChatView) */
  function on(pattern, view) {
    const keys = [];
    const regex = new RegExp(
      '^' + pattern.replace(/:([^/]+)/g, (_m, key) => {
        keys.push(key);
        return '([^/]+)';
      }) + '$'
    );
    _routes.push({ pattern, regex, keys, view });
  }

  /* Navigate programmatically */
  function navigate(path) {
    window.location.hash = path;
  }

  /* Get current path (strip leading # and any query params after hash path) */
  function path() {
    const raw = window.location.hash.replace(/^#/, '') || '/';
    // A sign-in callback (#access_token=…, or #error_description=… when the
    // provider refuses) isn't a route: Supabase reads the fragment and clears
    // it. Show home meanwhile, so no Page not found prints the tokens.
    if (/(?:^|[#&/])(?:access_token|error_description)=/.test(raw)) return '/';
    return raw.split('?')[0] || '/';
  }

  /* Decode a query token. In query strings '+' means a space (form-encoding;
     URLSearchParams does the same) — plain decodeURIComponent leaves it
     literal, corrupting e.g. utm_campaign=spring+launch. Tolerate a malformed
     '%' rather than throwing and losing the whole param set. */
  function _dec(s) {
    try { return decodeURIComponent((s || '').replace(/\+/g, ' ')); }
    catch { return (s || '').replace(/\+/g, ' '); }
  }

  /* Parse query string from window.location.search (e.g. ?ref=dashboard&utm_source=twitter) */
  function query() {
    const params = {};
    const qs = window.location.search.replace(/^\?/, '');
    if (!qs) return params;
    qs.split('&').forEach(pair => {
      const [k, v] = pair.split('=');
      if (k) params[_dec(k)] = _dec(v);
    });
    return params;
  }

  /* Parse query params after hash path (e.g. #/bridge?bp=code-reviewer) */
  function hashQuery() {
    const params = {};
    const hash = window.location.hash.replace(/^#/, '');
    const idx = hash.indexOf('?');
    if (idx === -1) return params;
    const qs = hash.slice(idx + 1);
    qs.split('&').forEach(pair => {
      const [k, v] = pair.split('=');
      if (k) params[_dec(k)] = _dec(v);
    });
    return params;
  }

  /* Match current hash to a route */
  function _match(p) {
    for (const route of _routes) {
      const m = p.match(route.regex);
      if (m) {
        const params = {};
        route.keys.forEach((key, i) => { try { params[key] = decodeURIComponent(m[i + 1]); } catch { params[key] = m[i + 1]; } });
        return { view: route.view, params };
      }
    }
    return null;
  }

  // A path with no view gets this page, through the same steps as a view.
  function _notFound(p) {
    return {
      title: 'Page not found',
      render: (el) => {
        el.innerHTML = `<div class="app-empty"><h2>Page not found</h2>`
          + `<p>There is no page at <code>${Utils.esc(p)}</code>. The link may be old or mistyped.</p>`
          + `<div class="app-empty-acts"><a href="#/" class="btn btn-primary btn-sm">New chat</a></div></div>`;
      },
    };
  }

  let _swapTimer = 0; // the animated swap still waiting to draw the last route

  /* Where the keyboard is on the page, as a call that puts it back once the
     page is drawn again: the control with that id, and the cursor in it. */
  function _place() {
    const on = document.activeElement;
    if (!on || !on.id || !_el.contains(on)) return () => {};
    const { id, selectionStart: from, selectionEnd: to } = on;
    return () => {
      const now = document.activeElement === document.body && document.getElementById(id);
      if (!now) return;
      now.focus({ preventScroll: true });
      if (typeof from === 'number' && now.setSelectionRange) now.setSelectionRange(from, to);
    };
  }

  /* What the open page is called, in the tab, the browser's history and for
     a screen reader. A view whose pages have names of their own (a chat's)
     gives them in nameOf(params), and calls retitle when one changes. */
  let _params = {};
  const _nameOf = (view) => (view.nameOf && view.nameOf(_params)) || view.title || 'LaForge';
  function _entitle(name) {
    const srTitle = document.getElementById('app-page-title');
    if (srTitle && srTitle.textContent !== name) srTitle.textContent = name;
    const tab = `${name} — LaForge`;
    if (document.title !== tab) document.title = tab;
  }
  function retitle() {
    if (_currentView) _entitle(_nameOf(_currentView));
  }

  /* Render the matched view (or the not-found page). `again` is the page
     that is up drawn once more. */
  function _render(again) {
    const p = path();
    const match = _match(p);
    const view = match ? match.view : _notFound(p);
    const params = match ? match.params : {};

    // A newer route wins: a swap still waiting from the last one must not
    // draw its view over this one.
    if (_swapTimer) {
      clearTimeout(_swapTimer);
      _swapTimer = 0;
      _el.classList.remove('view-exit');
    }

    // Teardown previous view safely
    if (_currentView && _currentView.destroy) {
      try { _currentView.destroy(); } catch(e) { console.error('[NICE] View destroy error:', e); }
    }
    _currentView = null;
    // Clean up any scoped State subscriptions from the previous view
    if (typeof State !== 'undefined' && State.destroyScoped) {
      State.destroyScoped();
    }

    // The tab and the screen-reader title change now; the visible header
    // changes with the view (_drawHead).
    _params = params;
    const title = _nameOf(view);
    _entitle(title);

    // Announce route change to screen readers: a page drawn again is none.
    const announcer = document.getElementById('sr-announcer');
    if (announcer && !again) announcer.textContent = 'Navigated to ' + title;

    // Update active states in sidebar + tab bar
    _updateNav(p);

    // Audit log: record navigation, without the name of a chat
    if (typeof AuditLog !== 'undefined') {
      AuditLog.log('navigation', { path: Utils.loggedPath('#' + p), description: 'Navigated to ' + (view.title || 'LaForge') });
    }

    // Render new view with error boundary + transition
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hasContent = _el.children.length > 0;

    // Clean up view-specific state from previous render
    _el.classList.remove('view-no-scroll');
    document.getElementById('app-fixed-tabs')?.replaceChildren();

    if (reducedMotion || !hasContent || !match) {
      // Instant swap (first render, reduced motion, or the not-found page)
      const back = again ? _place() : null;
      _el.innerHTML = '';
      _el.scrollTop = 0;
      _currentView = view;
      _drawHead(view);
      _draw(view, params, p, back);
    } else {
      // Animated transition
      _el.classList.add('view-exit');
      _swapTimer = setTimeout(() => {
        _swapTimer = 0;
        const back = again ? _place() : null;
        _el.innerHTML = '';
        _el.scrollTop = 0;
        _el.classList.remove('view-exit');
        _currentView = view;
        _drawHead(view);
        _draw(view, params, p, back);
        requestAnimationFrame(() => {
          _el.classList.add('view-enter');
          setTimeout(() => _el.classList.remove('view-enter'), 200);
        });
      }, 120);
    }
  }

  /* Draw a view. A render that throws shows the error page. So does one
     that hands back a promise which fails later (Credit's render is
     async: its failure went unhandled and left a blank page), as long as
     its page is still the one showing. */
  function _draw(view, params, p, back) {
    const fail = (err) => {
      const label = Utils.loggedPath('#' + p);
      console.error('[NICE] View render error on %s:', label, err);
      if (_currentView === view) _showError(label, err);
    };
    try {
      const out = view.render ? view.render(_el, params) : null;
      if (out && typeof out.then === 'function') out.then(back, fail);
      if (back) back();
    } catch (err) {
      fail(err);
    }
  }

  /* The page's header row: its name, and an empty actions slot the view
     fills (headActions). Drawn with the view, not before it, so the old
     page keeps its header while it fades out. */
  function _drawHead(view) {
    const head = document.getElementById('app-page-head');
    if (head) head.hidden = !!view.ownHead;
    const titleEl = document.getElementById('app-page-head-title');
    if (titleEl) titleEl.textContent = view.title || 'LaForge';
    document.getElementById('app-page-actions')?.replaceChildren();
  }

  function headActions() {
    return document.getElementById('app-page-actions');
  }

  function _showError(path, err) {
    // A view that threw may already have filled the header's actions.
    document.getElementById('app-page-actions')?.replaceChildren();
    _el.innerHTML = _renderError(path, err);
    // Retry draws the current route again; the hash usually has not changed,
    // so navigating to it would do nothing.
    _el.querySelector('[data-err-action="retry"]')?.addEventListener('click', () => _render());
    _el.querySelector('[data-err-action="reload"]')?.addEventListener('click', () => location.reload());
  }

  function _renderError(path, err) {
    // Log render error to DB (non-blocking)
    try {
      if (typeof SB !== 'undefined' && SB.isReady()) {
        const user = typeof State !== 'undefined' ? State.get('user') : null;
        SB.db('error_log').create({
          user_id: user ? user.id : null,
          message: ('View render error: ' + (err.message || err)).slice(0, 500),
          source: 'router._renderError',
          stack: (err.stack || '').slice(0, 2000),
          url: location.origin + location.pathname + '#' + Utils.loggedPath(),
          user_agent: navigator.userAgent.slice(0, 200),
        }).catch(() => {});
      }
    } catch { /* don't recurse */ }

    const _e = (s) => { const t = document.createElement('div'); t.textContent = String(s); return t.innerHTML; };
    return '<div class="err-boundary">' +
      '<div class="err-boundary-icon">\u26A0</div>' +
      '<h2 class="err-boundary-title">Something went wrong</h2>' +
      '<p class="err-boundary-msg">' + _e(typeof Utils !== 'undefined' && Utils.isNetworkError(err)
        ? Utils.plainError(err)
        : 'This page could not be shown. Try again, or reload LaForge.') + '</p>' +
      '<details class="err-boundary-more"><summary>Technical details</summary>' +
        '<pre class="err-boundary-detail">' + _e(path) + '\n' + _e((err && err.message) || err) + '</pre></details>' +
      '<div class="err-boundary-actions">' +
        '<button type="button" class="btn btn-sm btn-primary" data-err-action="retry">Retry</button>' +
        '<button type="button" class="btn btn-sm" data-err-action="reload">Reload</button>' +
        '<a href="#/" class="btn btn-sm">Go Home</a>' +
      '</div>' +
    '</div>';
  }

  /* Update active link in sidebar and tab bar. The single owner of nav
     highlighting: .active for styling, aria-current for screen readers.
     Links whose href carries a query (spaceship links: #/crew?ship=…)
     never match a bare path here; their owner highlights them on the
     nice:navsync event. */
  function _setCurrent(a, on) {
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }

  function _updateNav(p) {
    // Only links: a side-link button (New chat, Search) is never the page.
    document.querySelectorAll('a.side-link[href]').forEach(a => {
      const href = a.getAttribute('href').replace('#', '');
      _setCurrent(a, href === p || (!a.hasAttribute('data-exact') && p.startsWith(href + '/') && href !== '/'));
    });

    // Home has no nav item; NICE in the sidebar header links there. It gets aria-current
    // only (no .active), so the mark looks the same on every page.
    document.querySelectorAll('[data-home-link]').forEach(a => {
      if (p === '/') a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });

    window.dispatchEvent(new CustomEvent('nice:navsync', { detail: { path: p } }));
  }

  /* Re-highlight the nav for the current URL without re-rendering, for
     views that rewrite the URL with history.replaceState. */
  function syncNav() {
    _updateNav(path());
  }

  /* The view the router has drawn, or null while a swap is still on its
     way. A view that redraws itself from outside the router (Space on a new
     chat) checks this first, so it never draws over a view the router owns
     and then goes untorn-down. */
  function drawn() {
    return _currentView;
  }

  /* Re-render the current view (e.g. after a theme change so any
     theme-specific DOM the previous view rendered gets rebuilt fresh). */
  function refresh() {
    if (_el) _render(true);
  }

  /* The keyboard on the page as a whole, so Tab goes on to its first
     control: for the skip link, a page picked in the sidebar, or a control
     that goes when it is pressed. */
  function focusPage() {
    if (!_el) return;
    if (!_el.hasAttribute('tabindex')) _el.setAttribute('tabindex', '-1');
    _el.focus({ preventScroll: true });
  }

  /* Start listening */
  function init(containerEl) {
    _el = containerEl;
    window.addEventListener('hashchange', () => _render());
    // path() normalizes empty hash to '/', so we don't force '#/' onto the URL
    // on first load — that was cosmetically polluting the address bar.
    _render();
  }

  return { on, navigate, path, query, hashQuery, init, refresh, retitle, focusPage, syncNav, drawn, headActions };
})();
