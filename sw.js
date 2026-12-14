// TES Staff web app — service worker.
// Network-first for everything same-origin (shift and pay data is never
// served stale while online); the cache is only an offline fallback for
// the app shell. Cross-origin traffic (Firebase, the Apps Script sync
// endpoint) is never intercepted.
var CACHE = "tes-app-v38";
var SHELL = [
  "./",
  "portal/",
  "portal/portal.js",
  "tower/",
  "tower/build.json",
  "tower/tower.js",
  "tower/owed.html",
  "tower/owed.js",
  "tower/trackers.html",
  "tower/trackers.js",
  "tower/board.html",
  "tower/board.js",
  "tower/sync.js",
  "tower/messaging.js",
  "tower/auth.js",
  "tower/firebase-config.js",
  "tower/tower.css",
  "assets/styles.css",
  "assets/tes-logo.svg",
  "manifest.json"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) {
        return k === CACHE ? null : caches.delete(k);
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

/* Web push (Phase 3): the payload is {title, body, url} JSON. */
self.addEventListener("push", function (e) {
  var data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) {}
  var title = data.title || "Travel Event Staffing";
  var opts = {
    body: data.body || "",
    icon: "assets/tes-logo.svg",
    data: { url: data.url || "portal/" }
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || "portal/";
  e.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].url.indexOf("portal") >= 0 && "focus" in list[i]) return list[i].focus();
      }
      return clients.openWindow(url);
    })
  );
});

self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  if (e.request.method !== "GET") return;
  /* Dec 12 2026: Danielle's Android home lacked the Dec 11 boxes —
   * a stale cached shell. Revalidate HTML/JS/CSS against the
   * network on every load (no-cache) so structure updates land
   * immediately; cache remains the offline fallback only. */
  var revalidate = /\.(html|js|css)$/.test(url.pathname) || url.pathname.endsWith("/");
  /* Build markers drive the self-busting shells — never serve one
   * from any cache, or a stale copy thinks it is current. */
  var noStore = /\/build\.json$/.test(url.pathname);
  e.respondWith(
    fetch(e.request, noStore ? { cache: "no-store" } : revalidate ? { cache: "no-cache" } : undefined).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true });
    })
  );
});
