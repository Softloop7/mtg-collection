// Offline support. The app shell is cached on install. Card data files are
// requested with ?v=<data version> and served cache-first, so each weekly data
// build is downloaded once. meta.json is network-first so new data is noticed.
// Card images are cached as they are viewed.
const SHELL = "shell-v5";
const DATA = "data";
const IMAGES = "images";
const SHELL_FILES = ["./", "index.html", "styles.css", "store.js", "app.js", "deck.js", "wish.js", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith("shell-") && k !== SHELL) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: cacheName === SHELL });
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") cache.put(req, res.clone());
  return res;
}

self.addEventListener("message", async (e) => {
  // Drop data files from older builds once the app has loaded a new one.
  if (e.data && e.data.type === "prune-data") {
    const cache = await caches.open(DATA);
    for (const req of await cache.keys()) {
      const v = new URL(req.url).searchParams.get("v");
      if (v && v !== e.data.version) await cache.delete(req);
    }
  }
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname === "cards.scryfall.io") {
    e.respondWith(cacheFirst(req, IMAGES));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/data/meta.json")) {
    e.respondWith(networkFirst(req, DATA));
  } else if (url.pathname.includes("/data/") && url.searchParams.has("v")) {
    e.respondWith(cacheFirst(req, DATA));
  } else {
    // App files: network first so updates arrive, cache when offline.
    e.respondWith(networkFirst(req, SHELL));
  }
});
