// =============================================================================
// sw.js — THE APP'S SERVICE WORKER (makes KDU Events installable + work offline)
// -----------------------------------------------------------------------------
// Registered by js/pwa.js on every page. What it does:
//   • pages, scripts and styles: try the internet first (always the newest
//     version), fall back to the saved copy when offline
//   • pictures, icons and fonts: use the saved copy, refresh it in the background
//   • no internet and no saved copy of a page → offline.html
//   • the server (API on Render), payments (Toss) and videos are NEVER saved:
//     events, logins and passes always come live from the server
// Change VERSION to throw away all saved copies after a big update.
// =============================================================================
const VERSION = 'kdu-v1';
const PAGES = `${VERSION}-pages`;
const STATIC = `${VERSION}-static`;
const PRECACHE = ['offline.html', 'assets/logo.svg', 'assets/icons/icon-192.png', 'assets/icons/icon-512.png'];
const CDN_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', 'unpkg.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const networkFirst = async (request, cacheName) => {
  try {
    const res = await fetch(request);
    if (res.ok) (await caches.open(cacheName)).put(request, res.clone());
    return res;
  } catch (err) {
    const saved = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (saved) return saved;
    if (request.mode === 'navigate') return caches.match('offline.html');
    throw err;
  }
};

const staleWhileRevalidate = async (request) => {
  const cache = await caches.open(STATIC);
  const saved = await cache.match(request);
  const fresh = fetch(request)
    .then((res) => { if (res.ok || res.type === 'opaque') cache.put(request, res.clone()); return res; })
    .catch(() => saved);
  return saved || fresh;
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    if (/\.(mp4|webm|mov)$/i.test(url.pathname)) return;              // videos: straight from the network
    if (request.mode === 'navigate') return event.respondWith(networkFirst(request, PAGES));
    if (/\.(js|css|webmanifest)$/i.test(url.pathname)) return event.respondWith(networkFirst(request, STATIC));
    return event.respondWith(staleWhileRevalidate(request));          // images, icons, svg
  }
  if (CDN_HOSTS.includes(url.hostname)) return event.respondWith(staleWhileRevalidate(request));
  // anything else (the API on Render, Toss Payments, …) is left alone: always live
});
