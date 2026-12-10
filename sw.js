// Offline-first service worker: cache the app shell, serve from cache, refresh in background.
const CACHE = 'shemsu-__VERSION__'; // stamped by scripts/build.sh on every release
const ASSETS = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'logo.svg',
  'fonts/sans-ethiopic.woff2', 'fonts/sans-latin.woff2', 'fonts/serif-ethiopic-700.woff2', 'fonts/serif-latin-700.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return; // only our own files
  const isPage = e.request.mode === 'navigate';
  e.respondWith(
    // Pages: ignore ?query so links like /?v=2 still open instantly from cache.
    caches.match(isPage ? './' : e.request, { ignoreSearch: isPage }).then((cached) => {
      const fetched = fetch(e.request, { cache: 'no-cache' })
        .then((res) => {
          // A page must be the app itself: opening e.g. /sw.js or /logo.svg as a page must not replace it.
          if (res.ok && (!isPage || (res.headers.get('content-type') || '').includes('text/html'))) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(isPage ? './' : e.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetched;
    })
  );
});
