const CACHE = "atelier-noel-v4-shell-2";
const ASSETS = [
  "./index.html", "./style.css", "./app.js", "./model.js", "./preparation.js", "./views.js", "./sharing.js", "./manifest.json",
  "./vendor/brand.webp", "./vendor/icon-192.png", "./vendor/icon-512.png",
  "./vendor/instrument-serif.woff2", "./vendor/instrument-serif-latin-ext.woff2", "./vendor/space-grotesk-latin.woff2", "./vendor/space-grotesk-latin-ext.woff2",
  ...["archive", "calendar", "chart-bar", "check", "chevron-down", "columns-3", "dots", "external-link",
    "filter", "gift", "link", "palette", "pencil", "plus", "search", "settings", "share", "truck", "users", "x"]
    .map(name => `./vendor/icons/${name}.svg`),
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key !== CACHE && (key.startsWith("atelier-noel-") || key.startsWith("xmas-gifts-cache-"))) {
        await caches.delete(key);
      }
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!url.href.startsWith(self.registration.scope)) return;
  const path = url.href.slice(self.registration.scope.length);
  if (path.startsWith("api/")) return;
  const shell = new URL("./index.html", self.registration.scope).href;
  if (request.mode === "navigate" && ["", "index.html"].includes(path.split(/[?#]/u, 1)[0])) {
    event.respondWith(caches.open(CACHE).then(async cache => await cache.match(shell) ?? fetch(request)));
  } else if (ASSETS.includes(url.href)) {
    event.respondWith(caches.open(CACHE).then(async cache => await cache.match(request) ?? fetch(request)));
  }
});
