// TES Staff web app — service worker.
// Network-first for everything same-origin (shift and pay data is never
// served stale while online); the cache is only an offline fallback for
// the app shell. Cross-origin traffic (Firebase, the Apps Script sync
// endpoint) is never intercepted.
var CACHE = "tes-app-v14";
var SHELL = [
  "./",
  "portal/",
  "portal/portal.js",
  "tower/",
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
  "assets/logo-black.svg",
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
    icon: "assets/logo-black.svg",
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
  // Page loads always revalidate (Dec 7 2026): Tower updates were
  // reaching Bismark up to 10 minutes late because the page HTML sat
  // in the HTTP cache. Scripts/styles keep their ?v= stamps; only
  // navigations force a freshness check.
  var req = e.request;
  if (e.request.mode === "navigate") {
    try { req = new Request(e.request, { cache: "no-cache" }); } catch (err) {}
  }
  e.respondWith(
    fetch(req).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true });
    })
  );
});
