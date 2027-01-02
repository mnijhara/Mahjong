const CACHE_NAME = 'mahjong-static-v57';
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
  './sw-register.js?v=20270101-2',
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


// A 200 is not proof the body is what was asked for: a host maintenance,
// challenge or SPA-fallback page is 200 text/html, and caching it under a
// script/style URL (or as the app shell after a redirect to a maintenance
// page) poisons the offline copy until the next CACHE_NAME bump — for
// ?v= cache-first assets, permanently. Only cache a response whose status
// is exactly 200 (not 204/206 partial), whose Content-Type matches the
// request destination, and whose final URL is the path that was asked for
// (index.html <-> directory canonicalisation aside). The response is
// always still served to the player; this only gates the cache write.
// Cache-Control is deliberately not consulted: .htaccess sends no-store
// for HTML, yet the shell must be cached for offline play.
const CACHEABLE_CONTENT_TYPES = {
  document: ['text/html', 'application/xhtml+xml'],
  script: ['text/javascript', 'application/javascript', 'text/ecmascript',
    'application/ecmascript', 'text/x-javascript', 'application/x-javascript'],
  style: ['text/css'],
  font: ['application/font-woff', 'application/x-font-woff',
    'application/font-woff2', 'application/vnd.ms-fontobject'],
  manifest: ['application/manifest+json', 'application/json'],
  // Precache-only destination (robots.txt): a fetch() from the worker has
  // no destination, so install infers one from the asset extension.
  text: ['text/plain']
};
function isCacheableResponse(request, response) {
  if (!response || response.status !== 200) return false;
  const destination = request.mode === 'navigate' ? 'document' : request.destination;
  const contentType = (response.headers.get('content-type') || '')
    .split(';')[0].trim().toLowerCase();
  const typeMatches = destination === 'image' ? contentType.startsWith('image/')
    : destination === 'font' ? (contentType.startsWith('font/') ||
        CACHEABLE_CONTENT_TYPES.font.includes(contentType))
    : (CACHEABLE_CONTENT_TYPES[destination] || []).includes(contentType);
  if (!typeMatches) return false;
  if (response.url) {
    try {
      const normalizePath = path => path.replace(/index\.html$/, '');
      const finalUrl = new URL(response.url);
      const askedUrl = new URL(request.url);
      // Same path on another origin (redirect off-site) is not the asset
      // that was asked for, however plausible its Content-Type looks.
      if (finalUrl.origin !== askedUrl.origin) return false;
      if (normalizePath(finalUrl.pathname) !==
          normalizePath(askedUrl.pathname)) return false;
    } catch (error) {
      return false;
    }
  }
  return true;
}

// Cache keys are the path plus the ?v= version, nothing else. The Cache
// API keys entries by full URL, so an asset requested with any extra
// query parameter (a shared link's utm_*, a cache-buster) missed its
// precached entry, went to the network, and stored a duplicate copy
// under the decorated URL — one extra copy per distinct parameter set,
// bloating the cache toward the quota prune. This is a static site:
// the host serves the same file whatever the query string, and ?v= is
// the only parameter that identifies different bytes, so it is the only
// one kept. Reads and writes both normalize through here so they agree
// on the key; precache entries are already stored in this form.
function normalizedCacheKey(key) {
  try {
    const url = new URL(typeof key === 'string' ? key : key.url, self.location.href);
    if (url.origin !== self.location.origin) return key;
    const version = url.searchParams.get('v');
    url.search = version ? '?v=' + encodeURIComponent(version) : '';
    url.hash = '';
    return url.href;
  } catch (error) {
    return key;
  }
}

// Stored copies carry no Vary header. cache.put rejects a response with
// Vary: * outright (TypeError), so a host/CDN adding it — some security
// and compression middleware does — failed the whole precache install
// (no offline shell at all) and silently dropped every runtime write.
// Lesser Vary values are no better here: reads already ignore Vary
// (matchCurrentCache), yet a stored Vary still splits one URL into
// duplicate entries when a later put's request headers differ. This is
// a static site with no content negotiation, so the URL alone
// identifies the bytes and Vary has nothing to select. Only responses
// actually carrying Vary are rebuilt (from a synchronous clone, so the
// caller's body is untouched); the rebuild also drops Content-Encoding
// and Content-Length, which describe the wire bytes, not the decoded
// body stream being stored.
function withoutVaryHeader(response) {
  const copy = response.clone();
  if (!copy.headers.has('vary')) return Promise.resolve(copy);
  const headers = new Headers(copy.headers);
  headers.delete('vary');
  headers.delete('content-encoding');
  headers.delete('content-length');
  const body = copy.body ? Promise.resolve(copy.body) : copy.blob();
  return body.then(bodyValue => new Response(bodyValue, {
    status: copy.status,
    statusText: copy.statusText,
    headers
  }));
}

// Cache writes are best-effort and must never reject waitUntil or break a
// response the player already has. On QuotaExceededError, prune the
// decorative optional PNG icons (SVG icons still cover installability)
// and retry once; any other failure, or a failed retry, is swallowed.
// Both clones are taken synchronously, before the page can consume the
// original body and make a later clone() throw. clone() itself throws
// synchronously (not a rejection) on a disturbed or locked body, and
// that throw escaped before the promise chain below existed: a fresh
// navigation fell back to the cached shell and a fresh asset to its
// stale copy (or a rejected respondWith) purely because the optional
// cache write could not start. Guard the clones so a failed copy
// simply skips the write and the response is served untouched.
function safeCachePut(key, response) {
  let firstCopy;
  let retryCopy;
  try {
    firstCopy = withoutVaryHeader(response);
    retryCopy = withoutVaryHeader(response);
  } catch (error) {
    return Promise.resolve(undefined);
  }
  const cacheKey = normalizedCacheKey(key);
  return caches.open(CACHE_NAME).then(cache => firstCopy
    .then(copy => cache.put(cacheKey, copy)).catch(error => {
    if (!error || error.name !== 'QuotaExceededError') return undefined;
    const keyUrl = typeof cacheKey === 'string' ? cacheKey : cacheKey.url;
    return Promise.all(OPTIONAL_SHELL_ASSETS
      .filter(asset => !keyUrl.endsWith(asset.replace('./', '/')))
      .map(asset => cache.delete(asset, { ignoreVary: true }).catch(() => false)))
      .then(() => retryCopy)
      .then(copy => cache.put(cacheKey, copy));
  })).catch(() => undefined);
}

// Cache reads must be scoped to this version's named cache. The global
// CacheStorage match searches every cache on the origin in creation
// order and returns the first hit, so an older foreign/legacy cache
// (activate only deletes mahjong-static-* names, so it is never swept)
// holding the same URL would win over the current shell forever — SWR
// writes land in CACHE_NAME, but the read would keep returning the
// foreign copy. Opening CACHE_NAME by name makes the current version
// the only source, matching where every write already goes. A read
// failure (storage disabled, corrupted CacheStorage, ...) is a miss,
// never a rejection: an uncaught caches.open rejection would reject
// respondWith and break every runtime asset load even while online,
// and would replace the offline/5xx navigation fallbacks with the
// browser error page. As a miss, runtime assets go to the network,
// offline navigations reach the synthetic 503, and a host 5xx passes
// through — the same degradation safeCachePut already gives writes.
// Matching also ignores Vary: the Cache API compares the request
// headers named in the stored response's Vary, but precache entries
// were stored from worker-built requests (Accept: */*, no Origin)
// while page requests carry destination-specific Accept (and Origin
// on CORS-mode loads), so a host or CDN adding Vary: Accept / Origin /
// Accept-Encoding (compression and CORS middleware do this routinely)
// makes every precached entry unmatchable — present in Cache Storage
// yet invisible offline, and the quota prune in safeCachePut cannot
// delete such entries either (hence ignoreVary there too). Ignoring
// Vary is safe here: every read is a same-origin static file with no
// content negotiation, so the URL alone identifies the bytes.
function matchCurrentCache(key) {
  return caches.open(CACHE_NAME)
    .then(cache => cache.match(normalizedCacheKey(key), { ignoreVary: true }))
    .catch(() => undefined);
}

// A cached response that arrived via a redirect cannot answer a
// navigation: navigation requests use redirect mode 'manual', and the
// browser turns a redirected respondWith response into a network error
// instead of showing the page — so the offline/5xx fallback would fail
// exactly when it is needed. Redirected entries are reachable here even
// with isCacheableResponse gating writes: it deliberately allows
// index.html <-> directory canonicalisation, so a host redirecting
// /index.html to / (or the reverse) during precache, or a redirected
// navigation-preload response stored at runtime, lands in the cache
// with redirected === true. Rebuild such a response from its body,
// status and headers so the copy served carries no redirect flag;
// non-redirected responses pass through untouched. Older browsers
// without Response.body fall back to reading the body as a blob.
function cleanRedirectedNavigationResponse(response) {
  if (!response.redirected) return response;
  const copy = response.clone();
  const body = copy.body ? Promise.resolve(copy.body) : copy.blob();
  return body.then(bodyValue => new Response(bodyValue, {
    status: copy.status,
    statusText: copy.statusText,
    headers: copy.headers
  }));
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      // Precache must bypass the HTTP cache: .htaccess serves CSS/JS/SVG/PNG
      // with max-age=604800, so precaching bare URL strings could copy a stale
      // HTTP-cached unversioned asset (styles.css, icons, ...) into the new
      // CACHE_NAME and lock that mixed old/new shell in cache-first.
      // cache:'reload' forces a fresh network copy for every shell entry.
      const precacheRequest = asset =>
        new Request(new URL(asset, self.location.href), { cache: 'reload' });
      // cache.addAll/add store any ok response unchecked, so a deploy or
      // maintenance window answering 200 text/html for styles.css (or a
      // redirect off-origin) would poison the new shell at install —
      // the one write path isCacheableResponse did not gate. Fetch and
      // validate every core asset first, and only then write any of
      // them: a bad core response rejects install with nothing stored,
      // so the previous worker keeps serving its complete shell (the
      // all-or-nothing property addAll gave, plus content validation).
      // A put failure mid-write is likewise safe: install rejects, the
      // partial new cache is never read (reads scope to the active
      // worker's CACHE_NAME), and the next install overwrites it.
      const precacheDestination = asset => {
        const path = asset.split(/[?#]/)[0];
        if (path.endsWith('/') || path.endsWith('.html')) return 'document';
        if (path.endsWith('.css')) return 'style';
        if (path.endsWith('.js')) return 'script';
        if (path.endsWith('.webmanifest')) return 'manifest';
        if (path.endsWith('.txt')) return 'text';
        return 'image';
      };
      const fetchPrecacheAsset = asset => {
        const precacheReq = precacheRequest(asset);
        return fetch(precacheReq).then(response => {
          const probe = { url: precacheReq.url, mode: '', destination: precacheDestination(asset) };
          if (!isCacheableResponse(probe, response)) {
            throw new Error('Mahjong precache response failed validation: ' + asset);
          }
          return [precacheReq, response];
        });
      };
      const coreAssets = APP_SHELL.filter(asset => !OPTIONAL_SHELL_ASSETS.includes(asset));
      return Promise.all(coreAssets.map(fetchPrecacheAsset))
        .then(entries => Promise.all(entries.map(([precacheReq, response]) =>
          withoutVaryHeader(response).then(copy => cache.put(precacheReq, copy)))))
        .then(() => Promise.allSettled(OPTIONAL_SHELL_ASSETS.map(asset =>
          fetchPrecacheAsset(asset).then(([precacheReq, response]) =>
            withoutVaryHeader(response).then(copy => cache.put(precacheReq, copy))))))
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
  // Old-cache cleanup is housekeeping, not a gate on activation: reads
  // are scoped to CACHE_NAME (matchCurrentCache), so a lingering old
  // cache is never served. If caches.keys() rejects (storage disabled,
  // corrupted CacheStorage) or one delete fails, that must not skip
  // navigation-preload enablement and clients.claim() below — without
  // claim, open tabs stay uncontrolled by the new worker until their
  // next navigation. allSettled lets every delete be attempted, and
  // the terminal catch makes the whole cleanup best-effort.
  const cleanupOldCaches = caches.keys()
    .then(keys => Promise.allSettled(keys
      .filter(key => key.startsWith('mahjong-static-') && key !== CACHE_NAME)
      .map(key => caches.delete(key))))
    .catch(() => undefined);
  event.waitUntil(
    cleanupOldCaches
      // Navigation preload starts the network fetch in parallel with SW
      // boot. It persists across updates: removing preload consumption
      // below requires navigationPreload.disable() first.
      .then(() => (self.registration.navigationPreload ? self.registration.navigationPreload.enable().catch(() => {}) : undefined))
      // Claim is best-effort like the steps above: if it rejects, open
      // tabs simply stay uncontrolled until their next navigation (the
      // pre-claim default), so it must not reject the activate
      // waitUntil either.
      .then(() => self.clients.claim().catch(() => {}))
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Range requests ask for a byte slice (206 Partial Content), which the
  // Cache API cannot store and a cached full 200 must not answer: media
  // elements (Safari/WebKit especially) abort playback/seeking when a
  // Range probe gets 200 instead of 206 + Content-Range. This worker
  // caches whole files only, so let the network serve ranges untouched
  // rather than intercepting and replaying the full cached body.
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    // Navigation fallback must match the page asked for: the game shell for
    // the app route, the privacy page for itself, and the 404 page for
    // anything else (serving the game for every failed navigation masked
    // real missing pages and the privacy page alike). A 5xx from the host
    // (deploy/maintenance) falls back to the cached page too, not just a
    // network failure; other statuses (404 etc.) are the server's real
    // answer and pass through untouched. Successful app/privacy responses
    // are stored under their canonical path, so tracking query strings
    // cannot bloat the cache with one shell copy per campaign link.
    const isAppShell = url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
    const fallbackPath = isAppShell ? './index.html'
      : url.pathname.endsWith('/privacy.html') ? './privacy.html' : './404.html';
    const cachedNavigationFallback = () => matchCurrentCache(fallbackPath).then(cached => cached ?
      cleanRedirectedNavigationResponse(cached) :
      new Response('<!doctype html><html lang="en"><head><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Mahjong · Offline</title></head><body><main><h1>You are offline</h1>' +
        '<p>Mahjong could not be loaded and no saved copy is available yet. ' +
        'Reconnect and try again.</p></main></body></html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
      }));
    event.respondWith(
      Promise.resolve(event.preloadResponse).then(preload => preload || fetch(request)).then(response => {
        // Firefox resolves an offline navigation preload with a
        // type:'error' (status 0) response instead of rejecting like
        // Chrome/Safari, so without this check the error response was
        // returned to the navigation and the cached offline shell below
        // was never reached. Treat it as the network failure it is.
        if (response.type === 'error') return cachedNavigationFallback();
        if (isCacheableResponse(request, response)) {
          // A no-store navigation must not update Cache Storage either:
          // the asset path already honours that, but a successful
          // no-store page load still overwrote the precached shell /
          // privacy copy. The precached copy itself stays readable, so
          // the offline and host-5xx fallbacks below are unchanged.
          if (fallbackPath !== './404.html' && request.cache !== 'no-store') {
            event.waitUntil(safeCachePut(fallbackPath, response));
          }
          return response;
        }
        if (response.status >= 500 && fallbackPath !== './404.html') {
          return matchCurrentCache(fallbackPath).then(cached => cached ?
            cleanRedirectedNavigationResponse(cached) : response);
        }
        return response;
      }).catch(() => cachedNavigationFallback())
    );
    return;
  }

  // Versioned (?v=) assets are immutable per URL: cache-first. Unversioned
  // assets can change under the same URL on a deploy that does not bump
  // CACHE_NAME, so serve the cached copy immediately and revalidate in
  // the background (stale-while-revalidate): the fresh copy is ready next
  // visit, offline play is untouched, and 'no-cache' forces an ETag check
  // past the 7-day HTTP cache instead of re-caching the same stale bytes.
  // This covers image/font/manifest too, not just script/style: the
  // precached icons and manifest.webmanifest are unversioned, so
  // cache-first left a replaced icon or edited manifest (name, shortcuts,
  // launch handler) stale until the next CACHE_NAME bump.
  // Exception: only-if-cached forbids the network outright (serve a cached
  // copy, fresh or stale, or fail), so the background revalidation below —
  // which overrides the mode to 'no-cache' — must not fire for it; that
  // silently spent a network request the caller explicitly ruled out. A
  // Cache Storage miss still delegates to fetch(request) untouched, so the
  // HTTP cache can answer or produce the mode's network error itself.
  // force-cache is the softer twin: a cached copy, fresh or stale, is
  // returned without contacting the network (the network is only for a
  // miss, which then updates the cache). Serving the cached copy fits,
  // but the SWR background fetch still spent exactly the network request
  // the caller asked to avoid on a hit, so it must not fire either; a
  // miss keeps delegating to fetch(request) with the mode intact.
  const revalidateInBackground = request.cache !== 'only-if-cached' &&
    request.cache !== 'force-cache' &&
    !url.searchParams.has('v') &&
    ['script', 'style', 'image', 'font', 'manifest'].includes(request.destination);
  // Respect the request's cache mode: a reload / no-cache request (the
  // player pressing reload, or a fetch asking to revalidate) must not be
  // answered with the stale cached copy while SWR quietly refreshes it
  // for next time — that made one reload after a deploy still show the
  // old unversioned CSS/JS. Such requests go network-first (fetch keeps
  // the mode, so the HTTP cache revalidates/bypasses to match), update
  // the cache with the fresh copy, and fall back to the cached copy only
  // on network failure or a host 5xx. no-store is stricter: neither read
  // nor write Cache Storage, exactly as it bypasses the HTTP cache.
  const bypassCachedCopy = ['reload', 'no-cache', 'no-store'].includes(request.cache);
  event.respondWith(
    matchCurrentCache(request).then(cached => {
      if (cached && !bypassCachedCopy) {
        if (revalidateInBackground) {
          event.waitUntil(
            fetch(request, { cache: 'no-cache' }).then(response => {
              if (isCacheableResponse(request, response)) {
                return safeCachePut(request, response);
              }
              return undefined;
            }).catch(() => {})
          );
        }
        return cached;
      }
      return fetch(request).then(response => {
        if (cached && bypassCachedCopy && request.cache !== 'no-store' &&
            response.status >= 500) {
          return cached;
        }
        if (request.cache !== 'no-store' &&
            ['script', 'style', 'image', 'font', 'manifest'].includes(request.destination) &&
            isCacheableResponse(request, response)) {
          event.waitUntil(safeCachePut(request, response));
        }
        return response;
      }).catch(error => {
        if (cached && request.cache !== 'no-store') return cached;
        throw error;
      });
    })
  );
});
