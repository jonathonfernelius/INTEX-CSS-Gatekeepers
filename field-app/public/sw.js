// Service worker: makes the app open with no connection and sends the
// outbox in the background when signal returns.

importScripts('outbox.js');

// Change this name to force every phone to re-download all app files.
var CACHE = 'srca-field-v14';
var APP_FILES = [
  './',
  'install',
  'app.css',
  'app.js',
  'install.js',
  'install-page.js',
  'outbox.js',
  'options.json',
  'manifest.webmanifest',
  'icons/field-lockup-white.svg',
  'icons/favicon-32.png',
  'icons/apple-touch-icon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) { return cache.addAll(APP_FILES); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

// Serve app files from the phone first, so it opens instantly even on a weak
// signal, and refresh the saved copy in the background when online
// ("stale while revalidate"). The next launch picks up any update.
self.addEventListener('fetch', function (event) {
  var req = event.request;
  var url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.indexOf('/api/') !== -1) return;

  // Every page of the app is the same index.html (screens are picked by #),
  // except the install page, which is its own page.
  var isInstallPage = /\/install(\.html)?$/.test(url.pathname);
  var key = req.mode === 'navigate'
    ? new URL(isInstallPage ? 'install' : './', self.registration.scope).href
    : req;
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(key).then(function (cached) {
      var network = fetch(req).then(function (res) {
        if (res.ok) return cache.put(key, res.clone()).then(function () { return res; });
        return res;
      }).catch(function () { return null; });
      event.waitUntil(network);
      return cached || network.then(function (res) {
        return res || new Response('Offline and this page is not saved yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      });
    });
  }));
});

// Chrome on Android fires this when the phone has a connection again, even if
// the app is closed. Rejecting tells Chrome to try again later.
self.addEventListener('sync', function (event) {
  if (event.tag !== 'srca-outbox') return;
  event.waitUntil(Outbox.sync().then(function (result) {
    if (result.waiting > 0) throw new Error('Still offline');
  }));
});
