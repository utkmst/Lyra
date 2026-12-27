const CACHE_NAME = 'lyra-cache-v10';
const PRECACHE_URLS = [
  './',
  './index.html',
  './script.js',
  './manifest.json',
  './assets/logo.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key.startsWith('lyra-cache-') && key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin ||
      request.headers.has('range') || !PRECACHE_URLS.some(path =>
        new URL(path, self.registration.scope).pathname === url.pathname)) return;

  // Fetch current desktop and installed mobile app files on every online visit.
  event.respondWith(fetch(request).catch(() => caches.match(request, { ignoreSearch: true })));
});
