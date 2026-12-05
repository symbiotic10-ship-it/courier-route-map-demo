'use strict';

var CACHE = 'crm-static-v464';
var TILES = 'crm-tiles-v1';
var MAX_TILES = 400;
var ASSETS = [
  './',
  './index.html',
  './style.css?v=445',
  './app.js?v=445',
  './route-logic.js',
  './pay-reckoner.js',
  './address-notes.js',
  './expense-ledger.js',
  './log-backup.js',
  './html-report.js',
  './manifest.json',
  './vendor/leaflet.js',
  './vendor/leaflet.css',
  './vendor/maplibre-gl.js',
  './vendor/maplibre-gl.css',
  './vendor/leaflet-maplibre-gl.js',
  './vendor/images/marker-icon.png',
  './vendor/images/marker-icon-2x.png',
  './vendor/images/marker-shadow.png',
  './vendor/images/layers.png',
  './vendor/images/layers-2x.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) { return cache.addAll(ASSETS.map(function (u) { return new Request(u, { cache: 'reload' }); })); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE && k !== TILES; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function trimTiles(cache) {
  return cache.keys().then(function (keys) {
    if (keys.length <= MAX_TILES) return;
    return Promise.all(keys.slice(0, keys.length - MAX_TILES).map(function (k) { return cache.delete(k); }));
  });
}

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);

  if (url.hostname.endsWith('openfreemap.org')) {
    event.respondWith(
      caches.open(TILES).then(function (cache) {
        return cache.match(req).then(function (hit) {
          if (hit) return hit;
          return fetch(req).then(function (res) {
            if (res.ok) {
              cache.put(req, res.clone()).then(function () { return trimTiles(cache); });
            }
            return res;
          });
        });
      })
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (hit) {
      return hit || fetch(req).catch(function () {
        if (req.mode === 'navigate') return caches.match('./index.html');
      });
    })
  );
});



