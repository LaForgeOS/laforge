/* ═══════════════════════════════════════════════════════════════════
   NICE — DesktopUpdate
   The desktop app's banner for a newer release. The app asks for the
   newest release soon after it starts and twice a day while it runs.

   A Mac app signed with the Developer ID downloads it by itself: the
   banner comes once it is ready, with Restart. Elsewhere (Windows) the
   banner links to the download page.

   macOS can still turn a downloaded update away (La Forge run from its
   disk image or from Downloads can't be replaced where it is). Then
   Restart would do nothing, so the banner takes it back and links to the
   download page. The app says so (onUpdateRefused); and a Restart that
   comes back false asks again what there is, whatever the reason.

   Dismissing the banner hides that version's banner for good; a
   downloaded update still installs when La Forge quits. "Ready" and "is
   out" are dismissed apart: someone who waved "ready" away still has to
   hear that the update was not installed after all.

     DesktopUpdate.watch(window.NiceDesktop, { stack, remove, resized })
       stack()     → the element banners are put in
       remove(id)  → takes a banner out
       resized()   → called after the stack changed
═══════════════════════════════════════════════════════════════════ */

const DesktopUpdate = (() => {
  const BANNER_ID = 'desktop-update-banner';
  const DISMISSED_KEY = 'nice-desktop-update-dismissed';
  const FIRST_ASK_MS = 5000;
  const EVERY_MS = 12 * 3600 * 1000;

  function watch(D, { stack, remove, resized = () => {}, setTimer = setTimeout, setRepeat = setInterval } = {}) {
    if (!D || typeof D.latestRelease !== 'function') return false;

    const drop = () => remove(BANNER_ID);
    // What a dismissal is kept as. "Is out" keeps the bare version, as it
    // always was.
    const mark = (kind, version) => (kind === 'ready' ? 'ready:' : '') + version;

    const ask = async () => {
      let r = null;
      try { r = await D.latestRelease(); } catch { return; }
      if (!r || !r.newer) return;
      // Downloading by itself: nothing to do until it's ready.
      if (r.auto && !r.ready) return;
      show(r);
    };

    function show(r) {
      const kind = r.ready ? 'ready' : 'out';
      const old = document.getElementById(BANNER_ID);
      // The same notice is left as it is. Another one takes its place: a
      // Restart that no longer works must not stay because it came first.
      if (old && old.dataset.kind === kind && old.dataset.version === r.latest) return;
      if (old) drop();
      try { if (localStorage.getItem(DISMISSED_KEY) === mark(kind, r.latest)) return; } catch { /* storage off */ }
      const banner = document.createElement('div');
      banner.id = BANNER_ID;
      banner.className = 'app-banner update-banner';
      banner.setAttribute('role', 'status');
      banner.dataset.kind = kind;
      banner.dataset.version = r.latest;
      const text = document.createElement('span');
      let action;
      if (r.ready) {
        text.textContent = 'La Forge ' + r.latest + ' is ready. Restart to finish updating.';
        action = document.createElement('button');
        action.type = 'button';
        action.textContent = 'Restart';
        action.addEventListener('click', async () => {
          let going = true;
          try { going = await D.installUpdate(); } catch { return; }
          // Nothing was ready to install after all. Say what there is now.
          if (going === false && banner.isConnected) { drop(); ask(); }
        });
      } else {
        text.textContent = 'La Forge ' + r.latest + ' is out. You have ' + r.current + '.';
        action = document.createElement('a');
        action.href = r.url;
        action.target = '_blank';
        action.rel = 'noopener';
        action.textContent = 'Download';
      }
      action.className = 'btn btn-xs btn-primary';
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'update-banner-dismiss';
      close.setAttribute('aria-label', 'Dismiss');
      close.textContent = '×';
      close.addEventListener('click', () => {
        try { localStorage.setItem(DISMISSED_KEY, mark(kind, r.latest)); } catch { /* storage off */ }
        drop();
      });
      banner.append(text, action, close);
      stack().append(banner);
      resized();
    }

    if (typeof D.onUpdateReady === 'function') {
      D.onUpdateReady((r) => { if (r && r.latest) show({ ...r, ready: true, newer: true }); });
    }
    if (typeof D.onUpdateRefused === 'function') {
      D.onUpdateRefused((r) => { if (r && r.latest) show({ ...r, ready: false, newer: true }); });
    }
    setTimer(ask, FIRST_ASK_MS);
    setRepeat(ask, EVERY_MS);
    return true;
  }

  return { watch, BANNER_ID, DISMISSED_KEY, FIRST_ASK_MS, EVERY_MS };
})();
