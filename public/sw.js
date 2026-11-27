/* Igt Asset Management offline shell and stocktake outbox. */
const CACHE = "assethalo-v3";
const STATIC = ["/offline.html", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(STATIC)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then((names) => Promise.all(names.filter((name) => (name.startsWith("asset-management-") || name.startsWith("assethalo-")) && name !== CACHE).map((name) => caches.delete(name)))),
    self.clients.claim(),
  ]));
});

function cacheable(request, response) {
  return response.ok && !response.redirected && request.url.startsWith(self.location.origin);
}

async function networkFirst(request, fallback) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (cacheable(request, response)) await cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request)) || (fallback ? await cache.match(fallback) : undefined) || Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icon")) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then(async (response) => {
      if (cacheable(request, response)) await (await caches.open(CACHE)).put(request, response.clone());
      return response;
    })));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirst(request, "/offline.html"));
    return;
  }

  if (url.pathname === "/api/operations" || url.pathname === "/api/stocktake-photos") {
    event.respondWith(networkFirst(request));
  }
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "CACHE_URLS") {
    event.waitUntil(Promise.all((event.data.urls || []).map(async (url) => {
      const request = new Request(new URL(url, self.location.origin), { credentials: "same-origin" });
      const response = await fetch(request);
      if (cacheable(request, response)) await (await caches.open(CACHE)).put(request, response);
    })).catch(() => undefined));
  }
});
