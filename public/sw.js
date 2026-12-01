/* Public app files only. Stocktake uploads have their own IndexedDB queue. */
const CACHE = "asset-management-static-v4";
const OFFLINE_PAGE = "/offline.html";
const OFFLINE_FILES = [OFFLINE_PAGE, "/offline.css"];
const PUBLIC_FILES = new Set([...OFFLINE_FILES, "/igt-logo.png", "/Back%20ground.jpg", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"]);

async function publicAsset(url) {
  const request = new Request(url, { credentials: "omit" });
  const cache = await caches.open(CACHE).catch(() => null);
  const cached = await cache?.match(request).catch(() => undefined);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok && !response.redirected && cache) {
    await cache.put(request, response.clone()).catch(() => undefined);
  }
  return response;
}

self.addEventListener("install", (event) => {
  // Retire the old worker even if an offline shell file is temporarily unavailable.
  event.waitUntil(Promise.allSettled(OFFLINE_FILES.map(file => publicAsset(new URL(file, self.location.origin))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name !== CACHE && (name.startsWith("asset-management-") || name.startsWith("assethalo-"))).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (!url.search && (PUBLIC_FILES.has(url.pathname) || url.pathname.startsWith("/_next/static/"))) {
    event.respondWith(publicAsset(url));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE).catch(() => null);
      return (await cache?.match(OFFLINE_PAGE).catch(() => undefined)) || new Response(
        "You’re offline. Reconnect and reopen Stocktakes to sync captures saved on this device.",
        { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } },
      );
    }));
  }
});
