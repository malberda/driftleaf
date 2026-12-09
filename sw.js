/* Service worker.
   - App shell (html/css/js/icons) is precached under a versioned cache.
     Bump VERSION whenever you change any of those files.
   - Content (data/...) lives in a separate "driftleaf-data" cache that the
     page fills as you pick genres, so app updates never wipe downloaded books. */
const VERSION = "driftleaf-shell-v29"; // bump on shell changes
const DATA_CACHE = "driftleaf-data";
const SHELL = [
  "./",
  "index.html",
  "styles.css",
  "app.js",
  "rest.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== VERSION && k !== DATA_CACHE && k !== "bloomscroll-data" /* pre-rename downloads */).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Other sites (museum images, LibriVox audio): the saved copy if there is one, else the network.
  if (url.origin !== self.location.origin) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
    return;
  }

  // The genre menu: always try the network first so new content shows up.
  if (url.pathname.endsWith("/data/genres.json")) {
    e.respondWith(fetch(req).catch(() => caches.match(req)));
    return;
  }
  // Content: exact match (version query included) from the data cache.
  if (url.pathname.includes("/data/")) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
    return;
  }
  // App shell
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) => hit || fetch(req).catch(() => caches.match("index.html"))
    )
  );
});
