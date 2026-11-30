// TES Staff web app — service worker.
// Network-first for everything same-origin (shift and pay data is never
// served stale while online); the cache is only an offline fallback for
// the app shell. Cross-origin traffic (Firebase, the Apps Script sync
// endpoint) is never intercepted.
var CACHE = "tes-app-v1";
var SHELL = [
  "./",
  "portal/",
  "portal/portal.js",
  "tower/",
  "tower/tower.js",
  "tower/owed.html",
  "tower/owed.js",
  "tower/sync.js",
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

self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  if (e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request).then(function (res) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true });
    })
  );
});
