const CACHE_NAME = 'mahjong-static-v32';
const APP_SHELL = [
  './',
  './index.html',
  './404.html',
  './404.css',
  './privacy.html',
  './privacy.css',
  './styles.css',
  './style-picker.css',
  './tile-studio.css',
  './chinese-table.css',
  './american.css?v=20260830-7',
  './american-ux.css?v=20260830-7',
  './american-live.css?v=20260830-5',
  './american-live-viewport.css?v=20260830-1',
  './american-tile-legibility.css?v=20260831-1',
  './american-tile-polish.css?v=20260905-1',
  './american-table-polish.css?v=20260905-1',
  './american-charleston-immersive.css',
  './mahjong-codex.css',
  './solitaire-layouts.css',
  './mahjong-daily.css',
  './mahjong-stats.css',
  './mahjong-audio.js',
  './tile-studio.js?v=20261231-2',
  './chinese-game.js?v=20261231-3',
  './american-game.js?v=20261231-3',
  './american-card-engine.js?v=20260830-7',
  './american-insights.js?v=20260830-7',
  './solitaire-layouts.js',
  './mahjong-daily.js?v=20261231-1',
  './mahjong-stats.js?v=20261231-1',
  './game.js?v=20261231-1',
  './solitaire-a11y.js?v=20260920-3',
  './style-selector.js?v=20261231-1',
  './new-game.js?v=20260830-7',
  './solitaire-fit.js?v=20260830-1',
  './american-ux.js?v=20260830-7',
  './american-tile-polish.js?v=20260905-1',
  './american-table-polish.js?v=20260905-1',
  './mahjong-codex.js?v=20261231-4',
  './sw-register.js?v=20261231-1',
  './manifest.webmanifest',
  './icons/mahjong-192.svg',
  './icons/mahjong-512.svg',
  './icons/mahjong-192.png',
  './icons/mahjong-512.png',
  './icons/mahjong-maskable-512.png',
  './icons/apple-touch-icon.png',
  './robots.txt',
  './accessibility.css',
  './pwa-prompt.css'
];

// The PNG icons are decorative: the SVG icons cover installability, and a
// missing PNG must never take the whole offline shell down with it.
// cache.addAll is atomic, so precaching everything in one call meant a
// single 404 icon rejected the install and cached nothing at all.
const OPTIONAL_SHELL_ASSETS = [
  './icons/mahjong-192.png',
  './icons/mahjong-512.png',
  './icons/mahjong-maskable-512.png',
  './icons/apple-touch-icon.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      const coreAssets = APP_SHELL.filter(asset => !OPTIONAL_SHELL_ASSETS.includes(asset));
      // Core shell stays atomic: if any of it fails, install rejects and
      // the previous service worker keeps serving a complete shell.
      return cache.addAll(coreAssets)
        .then(() => Promise.allSettled(OPTIONAL_SHELL_ASSETS.map(asset => cache.add(asset))))
        .then(results => {
          results.forEach((result, index) => {
            if (result.status === 'rejected') {
              console.warn('Mahjong optional shell asset not precached:', OPTIONAL_SHELL_ASSETS[index], result.reason);
            }
          });
        });
    }).catch(error => {
      console.error('Mahjong app shell installation failed:', error);
      throw error;
    })
  );
});

// Updates wait for the player's Refresh tap (see sw-register.js) so assets
// never swap mid-game; a first install still activates immediately.
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('mahjong-static-') && key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).then(response => {
        if (response.ok) event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone())));
        return response;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached;
      return fetch(request).then(response => {
        if (response.ok && ['script', 'style', 'image', 'font'].includes(request.destination)) {
          event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.put(request, response.clone())));
        }
        return response;
      });
    })
  );
});
