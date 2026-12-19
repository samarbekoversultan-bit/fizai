const CACHE_NAME = 'fizai-v13-google-avatar';
const PRECACHE = ['/', '/index.html', '/manifest.json', '/favicon.ico', '/icon.svg', '/icon-192.png', '/icon-512.png', '/quiz-extra.js', '/standings.js', '/duels.js', '/duels.css', '/academy.js', '/academy.css', '/admin-tools.js', '/admin-tools.css'];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(PRECACHE).catch(function () {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE_NAME; }).map(function (k) { return caches.delete(k); }));
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  // Netlify Functions (аватарки, ИИ) — динамические ответы, никогда не кешируем через SW
  if (url.origin === self.location.origin && url.pathname.indexOf('/.netlify/functions/') === 0) return;
  // Network-first for Firebase and CDN dynamic data; cache-first for same-origin assets
  if (url.origin !== self.location.origin) {
    // network with cache fallback for CDN assets
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy).catch(function(){}); });
        return res;
      }).catch(function () { return caches.match(req); })
    );
    return;
  }
  var isCode = req.mode === 'navigate' || url.pathname === '/' || /\.(?:html|js|json|css)$/i.test(url.pathname);
  if (isCode) {
    event.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy).catch(function(){}); });
        return res;
      }).catch(function () {
        return caches.match(req).then(function (cached) { return cached || caches.match('/index.html'); });
      })
    );
    return;
  }
  event.respondWith(
    caches.match(req).then(function (cached) {
      var fetchPromise = fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy).catch(function(){}); });
        return res;
      }).catch(function () { return cached; });
      return cached || fetchPromise;
    })
  );
});
