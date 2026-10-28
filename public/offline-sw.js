// Bump this version when changing any precached shell asset.
const CACHE = "novi-offline-shell-2026-10-21-v8";
const ASSETS = ["/offline.html", "/offline-player.css", "/offline-player.js", "/offline-core.js", "/offline-sync.js", "/offline-recovery.js", "/viewing-history-core.js", "/watch-time-core.js", "/resume-core.js"];
self.addEventListener("install", (event) => { event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("novi-offline-shell-") && key !== CACHE).map((key) => caches.delete(key)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (event) => {
  const request = event.request; const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (ASSETS.includes(url.pathname)) { event.respondWith(caches.open(CACHE).then(async (cache) => (await cache.match(url.pathname)) || fetch(request))); return; }
  if (request.mode === "navigate") event.respondWith((async () => {
    // Mobile app wake-up can race network reconnection or server warm-up.
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const response = await fetch(request, { signal: controller.signal, cache: "no-store" });
        if (attempt === 0 && [502, 503, 504].includes(response.status)) await response.body?.cancel();
        else return response;
      } catch { /* Retry once before offering the cached player. */ }
      finally { clearTimeout(timer); }
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 300));
    }
    return (await caches.open(CACHE)).match("/offline.html");
  })());
});
