/* ═══════════════════════════════════════════════════════════════════
   NICE — Service Worker (auto-versioned by CI)
   Keeps the page and everything it loads, so the app opens offline.
   A release's own JS/CSS come from the copy kept, the page from the
   network first, so a new release is seen.
   Includes offline fallback page, periodic sync, Badge API support.
   Bump CACHE_VERSION to force a full cache refresh on deploy.
═══════════════════════════════════════════════════════════════════ */

// AUTO-STAMPED by CI — do not edit manually. Bumped on each deploy.
const CACHE_VERSION = 48;
const CACHE_NAME = `nice-v${CACHE_VERSION}`;
const DATA_CACHE = `nice-v${CACHE_VERSION}-data`;
// A deploy is stamped with the time it was built (build-site.js), and so is
// the ?v= on every script and stylesheet of its page. The number above is
// what the repository's own files run under, and their ?v= does not change
// as they are edited.
const DEPLOYED = CACHE_VERSION > 1e12;

// Always kept, whatever the page lists.
const PRECACHE_ASSETS = [
  '/app/',
  '/app/manifest.json',
  '/app/icons/icon-192.png',
  '/app/icons/icon-512.png',
];

// The page's own scripts and stylesheets, read from the page itself so the
// list can never fall behind it. Each is kept at the exact address the
// page asks for, the ?v= a deploy stamps on it included: a copy kept
// without it is not the copy the page gets back offline. (A hand-kept list
// here once held half the scripts, under addresses the page never used:
// opened offline after a first visit or an update, the app was bare HTML.)
function shellAssets(html) {
  const out = new Set();
  for (const m of String(html).matchAll(/<(?:script[^>]*\ssrc|link[^>]*\shref)="([^"]+)"/g)) {
    let u;
    try { u = new URL(m[1], self.location.origin + '/app/'); } catch { continue; }
    if (u.origin !== self.location.origin || !/\.(?:js|css)$/.test(u.pathname)) continue;
    out.add(u.pathname + u.search);
  }
  return [...out];
}

// Offline fallback HTML
const OFFLINE_HTML = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>La Forge, offline</title>
<style>
  body{background:#080808;color:#f0f0f0;font-family:'Inter',sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;text-align:center}
  .wrap{max-width:420px;padding:40px 24px}
  h1{font-size:2rem;margin:0 0 12px}
  p{color:#888;margin:0 0 24px;line-height:1.6}
  .btn{display:inline-block;padding:10px 24px;border:1px solid #fff;color:#fff;text-decoration:none;border-radius:4px;font-size:.9rem;cursor:pointer;background:none}
  .btn:hover{background:#fff;color:#080808}
</style>
</head>
<body>
<div class="wrap">
  <h1>You're offline</h1>
  <p>La Forge could not load without a connection. Your chats on this device are still here. Try again when you're back online.</p>
  <a href="/app/" class="btn">Try again</a>
</div>
</body>
</html>`;

// Install — precache all app assets + offline page.
// NOTE: no skipWaiting() here. A new SW deployed over an open tab must WAIT
// (not steal control mid-session) — otherwise it serves fresh assets to a
// page still running the old in-memory code, the exact stale-state mismatch
// that surfaced phantom "X is not defined" errors. The client prompts the
// user, and only on "Reload" do we post SKIP_WAITING (below) to activate.
// First installs (no existing controller) activate immediately regardless.
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.put('/app/offline.html', new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html' } }));
    await cache.addAll(PRECACHE_ASSETS.map(u => new Request(u, { cache: 'reload' })));
    // Then everything the page loads. One file that fails to save must not
    // fail the install (the worker would never update): the page fetches
    // it again when it asks for it.
    const shell = await cache.match('/app/');
    const assets = shell ? shellAssets(await shell.text()) : [];
    await Promise.all(assets.map(u => fetch(u).then(resp => keep(u, resp)).catch(() => {})));
  })());
});

let forgotten = 0; // times an account went out since this worker started

// The client posts this when the user accepts the update prompt — activate
// the waiting worker now, which fires controllerchange and triggers one reload.
// It may first ask whether it is the only La Forge window open: a page that
// has only just opened, with nothing else running the old files, takes the
// update at once instead of showing the prompt.
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
  // The account is out (signed out, or deleted): what was kept of its API
  // answers goes, and one still on its way is not kept. The app itself
  // stays kept.
  if (e.data && e.data.type === 'FORGET_ACCOUNT_DATA') { forgotten++; e.waitUntil(caches.delete(DATA_CACHE)); }
  if (e.data && e.data.type === 'ALONE?' && e.ports && e.ports[0]) {
    const port = e.ports[0];
    // A waiting worker controls no window yet, so it counts every app
    // window of this origin, whichever worker runs it.
    const scope = new URL(self.registration.scope).pathname;
    e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(cs => port.postMessage({ alone: cs.filter(c => new URL(c.url).pathname.startsWith(scope)).length <= 1 }))
      .catch(() => port.postMessage({ alone: false })));
  }
});

// Activate — purge this app's older caches, and only those: the voice and
// speech models a person downloaded are in caches of their own. The files of
// the release before stay, for a window that still runs it.
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => {
      const old = keys.filter(k => /^nice-v\d+(-data)?$/.test(k) && k !== CACHE_NAME && k !== DATA_CACHE);
      const before = old.filter(k => !k.endsWith('-data')).sort((a, b) => a.slice(6) - b.slice(6)).pop();
      return Promise.all(old.filter(k => k !== before).map(k => caches.delete(k)));
    }).then(() => self.clients.claim())
  );
});

// Where a copy is looked for: `own` in this release's cache alone, `kept`
// in the one of the release before too. A page is only ever this release's.
const own = (request, opts) => caches.open(CACHE_NAME).then(cache => cache.match(request, opts));
const kept = (request, opts) => own(request, opts).then(hit => hit || caches.match(request, opts));

// A copy kept here for a request: the exact address first; failing that
// the same file under another ?v= (the page and this cache can be one
// deploy apart, and a link back into the app can carry a query).
function cachedCopy(request, from) {
  return from(request).then(hit => hit || from(request, { ignoreSearch: true }));
}

// Keeps a copy of an answer. Not of the page a network that wants a sign-in,
// or a company's filter, gives for every address as a 200: that is shown,
// but kept it would open in place of the app offline.
async function keep(request, resp, name = CACHE_NAME, key = request) {
  if (!resp || resp.status !== 200) return;
  const copy = resp.clone();
  const ours = request.mode === 'navigate'
    ? (await resp.clone().text()).includes('id="app-view"')
    : !(resp.headers.get('content-type') || '').includes('text/html');
  if (ours) await (await caches.open(name)).put(key, copy);
}

// Network first, but not for ever. On a connection that has stalled, a copy
// already kept under this exact address is served after WAIT ms, while the
// request carries on and refreshes the copy for next time. `cache:'reload'`
// goes past the browser's own HTTP cache, so a reload after a deploy gets
// the new file. When the network fails outright, `offline` says what to
// serve instead.
const WAIT = 4000;
function networkFirst(e, from, offline) {
  const net = fetch(e.request, { cache: 'reload' }).then(resp => {
    e.waitUntil(keep(e.request, resp));
    return resp;
  });
  const stalled = new Promise(resolve => setTimeout(resolve, WAIT))
    .then(() => from(e.request))
    .then(hit => hit || net);
  return Promise.race([net, stalled]).catch(offline);
}

// Whose answer a request to the API gets, read from the token it carries:
// the account's id, 'anon' when nobody is signed in (the token is the
// project's own key, or there is none), or null when it cannot be told.
// No address names the account, so a copy kept by address alone would be
// served to whoever asks next: on a shared browser, one person's chats
// and profile to another.
function whose(request) {
  const h = request.headers;
  const auth = (h && h.get('authorization')) || '';
  if (!auth) return 'anon';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (token === (h.get('apikey') || null)) return 'anon';
  try {
    const claims = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return claims && typeof claims.sub === 'string' && claims.sub ? claims.sub : null;
  } catch (_) {
    return null;
  }
}
// Never answered from a kept copy, and never kept:
//  - synced chats and their files (ChatSync, FileSync). They are on the
//    device already, and an old answer read as news from another device put
//    old chats back over newer ones;
//  - connections, whose rows hold the keys to the user's other accounts.
const NOT_KEPT = /^\/(?:rest\/v1\/(?:chat_sync_items|mcp_connections)|storage\/v1)(?:\/|$)/;
// Where an API answer is kept: its address, and whose it is. Without the
// time in "since 30 days ago", which is another address a moment later: kept
// with it, each look left one more copy that was never found again.
const dataKey = (url, who) => url.replace(/\b(gte?|lte?)\.\d{4}-\d\d-\d\dT[^&]*/g, '$1.then')
  + (url.includes('?') ? '&' : '?') + 'sw-kept-for=' + encodeURIComponent(who);

// Fetch strategy:
// - Supabase API: network-first; when the network fails, the copy kept for
//   the same account (never another's, and nothing when it cannot be told whose)
// - JS/CSS files of a deploy: the kept copy, which is the right one for the
//   page that asks for that ?v=; otherwise network-first
// - Navigation requests: network-first, then the kept app, then the offline page
// - Everything else: stale-while-revalidate
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  // Supabase API calls: network-first, with the same account's kept copy
  // when the network fails. A request whose account cannot be told is left
  // to the network alone. So is what must be fresh or not kept at all
  // (NOT_KEPT).
  if (url.hostname.includes('supabase')) {
    if (NOT_KEPT.test(url.pathname)) return;
    const who = whose(e.request);
    if (!who) return;
    const key = dataKey(e.request.url, who);
    const asked = forgotten;
    e.respondWith(
      fetch(e.request).then(resp => {
        if (asked === forgotten) e.waitUntil(keep(e.request, resp, DATA_CACHE, key).catch(() => {}));
        return resp;
      }).catch(() => caches.open(DATA_CACHE).then(cache => cache.match(key)))
    );
    return;
  }

  // Skip other external requests
  if (url.hostname !== location.hostname) return;

  // Vendored files carry their version in the name: cache-first, they never change.
  if (url.pathname.startsWith('/app/vendor/')) {
    e.respondWith(
      caches.match(e.request).then(cached => cached || fetch(e.request).then(resp => {
        if (resp && resp.status === 200 && (resp.headers.get('content-type') || '').includes('javascript')) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(e.request, clone));
        }
        return resp;
      }))
    );
    return;
  }

  const isCodeAsset = url.pathname.endsWith('.js') || url.pathname.endsWith('.css');
  const isNavigation = e.request.mode === 'navigate';

  if (isNavigation) {
    // The app is one page: any address inside it opens from the kept copy
    // when the network is gone or the server is failing, whatever query the
    // address carries. The offline page is for when nothing is kept yet.
    const page = () => cachedCopy(e.request, own).then(hit => hit || own('/app/'));
    e.respondWith(
      networkFirst(e, page, () => page().then(hit => hit || own('/app/offline.html')))
        .then(resp => (resp && resp.status >= 500 ? page().then(hit => hit || resp) : resp))
    );
  } else if (isCodeAsset) {
    // The site answers every ?v= with the newest release's file: a window
    // still running an older one would be handed a file that is not its own.
    const mine = DEPLOYED && url.searchParams.has('v') ? kept(e.request) : Promise.resolve();
    e.respondWith(mine.then(hit => hit || networkFirst(e, kept, () => cachedCopy(e.request, kept))));
  } else {
    // Stale-while-revalidate for HTML, images, fonts
    e.respondWith(
      kept(e.request).then(cached => {
        const fetched = fetch(e.request).then(resp => {
          keep(e.request, resp);
          return resp;
        }).catch(() => cached);

        return cached || fetched;
      })
    );
  }
});

// Background sync — notify clients when back online
self.addEventListener('sync', e => {
  if (e.tag === 'nice-sync-queue') {
    e.waitUntil(
      self.clients.matchAll().then(clients => {
        clients.forEach(client => client.postMessage({ type: 'SYNC_READY' }));
      })
    );
  }
});

// Periodic background sync (12h interval)
self.addEventListener('periodicsync', e => {
  if (e.tag === 'nice-sync') {
    e.waitUntil(
      self.clients.matchAll().then(clients => {
        clients.forEach(client => client.postMessage({ type: 'PERIODIC_SYNC' }));
      })
    );
  }
});

// Push notification support (placeholder for future)
self.addEventListener('push', e => {
  const data = e.data ? e.data.json() : { title: 'La Forge', body: 'New activity' };
  e.waitUntil(
    self.registration.showNotification(data.title || 'La Forge', {
      body: data.body || 'You have new activity.',
      icon: '/app/icons/icon-192.png',
      badge: '/app/icons/icon-192.png',
      tag: 'nice-notification',
    })
  );
});

// Notification click — focus or open NICE
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
      const niceClient = clients.find(c => c.url.includes('/app/'));
      if (niceClient) {
        return niceClient.focus();
      }
      return self.clients.openWindow('/app/');
    })
  );
});
