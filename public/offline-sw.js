// Bump this version when changing any precached shell asset.
const CACHE = "novi-offline-shell-2026-10-13-v2";
const ASSETS = ["/offline.html", "/offline-player.css", "/offline-player.js", "/offline-core.js", "/offline-sync.js"];
self.addEventListener("install", (event) => { event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("novi-offline-shell-") && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (event) => {
  const request = event.request; const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (ASSETS.includes(url.pathname)) { event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(url.pathname)) || fetch(request))); return; }
  if (request.mode === "navigate") event.respondWith((async () => {
    const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 5000);
    try { return await fetch(request, { signal: controller.signal }); }
    catch { return (await caches.open(CACHE)).match("/offline.html"); }
    finally { clearTimeout(timer); }
  })());
});
