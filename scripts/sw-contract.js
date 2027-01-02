#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');

const cacheMatch = sw.match(/const CACHE_NAME = ['"]([^'"]+)['"]/);
if (!cacheMatch) throw new Error('CACHE_NAME is missing from sw.js');
if (!/^mahjong-static-v\d+$/.test(cacheMatch[1])) {
  throw new Error(`Unexpected CACHE_NAME: ${cacheMatch[1]}`);
}

const shellMatch = sw.match(/const APP_SHELL = \[(.*?)\];/s);
if (!shellMatch) throw new Error('APP_SHELL is missing from sw.js');

const entries = [...shellMatch[1].matchAll(/["']([^"']+)["']/g)].map(match => match[1]);
const normalized = entries.map(entry => entry.replace(/^\.\//, '').split(/[?#]/)[0]);
const duplicates = [...new Set(normalized.filter((entry, index) => normalized.indexOf(entry) !== index))];

if (duplicates.length) {
  throw new Error(`APP_SHELL contains duplicate assets:\n- ${duplicates.join('\n- ')}`);
}

const required = ['index.html', 'manifest.webmanifest', 'sw-register.js', 'icons/mahjong-192.svg', 'icons/mahjong-512.svg'];
const missing = required.filter(asset => !normalized.includes(asset));
if (missing.length) {
  throw new Error(`APP_SHELL is missing required runtime assets:\n- ${missing.join('\n- ')}`);
}

// Precache resilience: cache.addAll is atomic, so the decorative PNG icons
// must be precached best-effort (Promise.allSettled), never in the same
// addAll as the core shell — one 404 icon would reject the whole install
// and leave players with no offline shell at all.
const optionalMatch = sw.match(/const OPTIONAL_SHELL_ASSETS = \[(.*?)\];/s);
if (!optionalMatch) throw new Error('OPTIONAL_SHELL_ASSETS is missing from sw.js');
const optional = [...optionalMatch[1].matchAll(/["']([^"']+)["']/g)].map(match => match[1]);
const expectedOptional = [
  './icons/mahjong-192.png',
  './icons/mahjong-512.png',
  './icons/mahjong-maskable-512.png',
  './icons/apple-touch-icon.png'
];
for (const asset of expectedOptional) {
  if (!optional.includes(asset)) {
    throw new Error(`OPTIONAL_SHELL_ASSETS must include ${asset} so a missing icon cannot break install`);
  }
  if (!entries.includes(asset)) {
    throw new Error(`APP_SHELL must still list ${asset} so it precaches when present`);
  }
}
for (const asset of optional) {
  if (!asset.endsWith('.png')) {
    throw new Error(`Only decorative PNG icons may be optional shell assets, found: ${asset}`);
  }
}
if (sw.includes('cache.addAll(') || sw.includes('cache.add(')) {
  throw new Error('sw.js must not precache via cache.addAll/cache.add: they store any ok response unchecked (maintenance HTML would poison the shell)');
}
// Validated-precache contract: every core asset is fetched and gated by
// isCacheableResponse (status/Content-Type/same-origin final URL) before
// ANY of them is written, so a bad core response rejects install with
// nothing stored and the previous worker keeps its complete shell.
// Optional icons go through the same validation, best-effort.
const installHandler = sw.slice(sw.indexOf("addEventListener('install'"),
  sw.indexOf("addEventListener('message'"));
for (const marker of ['const fetchPrecacheAsset = asset =>',
  'isCacheableResponse(probe, response)',
  'Promise.all(coreAssets.map(fetchPrecacheAsset))',
  'Promise.allSettled(OPTIONAL_SHELL_ASSETS.map']) {
  if (!installHandler.includes(marker)) {
    throw new Error(`sw.js install is missing validated-precache marker: ${marker}`);
  }
}
if (installHandler.indexOf('Promise.all(coreAssets.map(fetchPrecacheAsset))') >
    installHandler.indexOf('cache.put(precacheReq, copy)')) {
  throw new Error('sw.js must fetch+validate all core precache assets before the first cache.put');
}

for (const marker of ['navigationPreload.enable()', 'event.preloadResponse', 'navigationPreload.disable()']) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing navigation-preload marker: ${marker}`);
}
if (sw.indexOf('event.preloadResponse') > sw.indexOf('fetch(request)')) {
  throw new Error('sw.js must consume preloadResponse before any fetch(request)');
}
// Stale-while-revalidate contract: unversioned assets must revalidate in
// the background (a deploy without a CACHE_NAME bump must not strand
// players on stale CSS/JS, icons, fonts or manifest), while ?v= assets
// stay cache-first immutable. Manifest must also be runtime-cacheable
// (content type + miss-path list) or its revalidation can never land.
for (const marker of ['revalidateInBackground', "!url.searchParams.has('v')",
  "['script', 'style', 'image', 'font', 'manifest'].includes(request.destination)",
  "manifest: ['application/manifest+json', 'application/json']",
  "fetch(request, { cache: 'no-cache' })"]) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing stale-while-revalidate marker: ${marker}`);
}
// Navigation-fallback contract: a failed navigation must serve the page
// that was asked for (shell / privacy / 404), a host 5xx must fall back to
// the cached page like a network failure does, real statuses such as 404
// must pass through, and no path may resolve respondWith to undefined
// (synthetic 503 is the last resort when nothing is cached).
for (const marker of ['cachedNavigationFallback', 'response.status >= 500',
  "'./privacy.html'", "'./404.html'", 'status: 503',
  'safeCachePut(fallbackPath, response)']) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing navigation-fallback marker: ${marker}`);
}
if (sw.includes("caches.match('./index.html')")) {
  throw new Error('sw.js must not serve the app shell for every failed navigation');
}

// Quota-resilient cache writes: every runtime/navigation put goes through
// safeCachePut, which prunes the optional PNG icons and retries once on
// QuotaExceededError and never rejects waitUntil. The only bare
// cache.put calls allowed are the two inside the helper itself plus the
// two validated-precache puts in install (core + optional).
for (const marker of ['function safeCachePut(key, response)',
  "error.name !== 'QuotaExceededError'", 'cache.delete(asset, { ignoreVary: true })',
  'safeCachePut(request, response)']) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing quota-resilient cache-put marker: ${marker}`);
}
const barePuts = (sw.match(/cache\.put\(/g) || []).length;
if (barePuts !== 4) {
  throw new Error(`sw.js must route cache writes through safeCachePut or validated precache (expected 4 cache.put, found ${barePuts})`);
}

// Cacheable-response validation: a 200 maintenance/challenge/SPA-fallback
// HTML page must never be cached as a script/style or as the app shell,
// and partial (206) or redirected-to-another-path responses must not
// overwrite a good offline copy. Every cache write is gated by
// isCacheableResponse; a bare response.ok check is not enough.
for (const marker of ['function isCacheableResponse(request, response)',
  'response.status !== 200', "response.headers.get('content-type')",
  'CACHEABLE_CONTENT_TYPES', 'isCacheableResponse(request, response)']) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing cacheable-response marker: ${marker}`);
}
if (sw.includes('response.ok')) {
  throw new Error('sw.js must gate cache writes with isCacheableResponse, not response.ok');
}

// Firefox preload-error contract: an offline navigation preload resolves
// with a type:'error' response there instead of rejecting, so the
// navigation handler must route it to the cached fallback explicitly or
// offline play breaks in Firefox despite a precached shell.
if (!sw.includes("response.type === 'error'") ||
    !sw.includes('return cachedNavigationFallback();')) {
  throw new Error('sw.js must treat a type:error navigation response as a network failure (cached fallback)');
}
const navigationHandler = sw.slice(sw.indexOf("request.mode === 'navigate'"));
if (navigationHandler.indexOf("response.type === 'error'") >
    navigationHandler.indexOf('isCacheableResponse(request, response)')) {
  throw new Error('sw.js must check for a type:error navigation response before serving/caching it');
}
// Range-request contract: a Range request expects 206 Partial Content,
// which the Cache API cannot store and a cached full 200 must not answer
// (WebKit aborts media playback/seeking on a 200 reply to a Range probe).
// The fetch handler must bail out before any respondWith so the network
// serves the slice; the guard must precede the navigation branch too.
if (!sw.includes("request.headers.has('range')")) {
  throw new Error('sw.js must bypass Range requests (network serves 206; cache holds whole files only)');
}
const fetchHandler = sw.slice(sw.indexOf("addEventListener('fetch'"));
if (fetchHandler.indexOf("request.headers.has('range')") >
    fetchHandler.indexOf("request.mode === 'navigate'")) {
  throw new Error('sw.js Range bypass must come before the navigation/cache branches');
}
// Precache freshness contract: .htaccess serves CSS/JS/SVG/PNG for 7 days,
// so precaching bare URL strings could copy a stale HTTP-cached asset into
// the new CACHE_NAME. Every precache entry (core and optional PNGs) must
// go through precacheRequest with cache:'reload' (network-fresh), fetched
// via fetchPrecacheAsset so the response is validated before it is stored.
for (const marker of ['const precacheRequest = asset =>',
  "{ cache: 'reload' }", 'const precacheReq = precacheRequest(asset)',
  'fetch(precacheReq)']) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing precache-freshness marker: ${marker}`);
}
// Named-cache read contract: the global CacheStorage match searches
// every cache on the origin in creation order, so an older foreign or
// legacy cache (activate only sweeps mahjong-static-* names) holding
// the same URL would win over the current shell forever, even though
// every write lands in CACHE_NAME. All reads (runtime, offline and
// host-5xx navigation fallback) must go through matchCurrentCache,
// which opens CACHE_NAME by name; no global match call may remain.
for (const marker of ['function matchCurrentCache(key)',
  'cache.match(normalizedCacheKey(key), { ignoreVary: true })',
  'matchCurrentCache(fallbackPath)', 'matchCurrentCache(request)']) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing named-cache read marker: ${marker}`);
}
if (sw.includes('caches.match(')) {
  throw new Error('sw.js must not use the global CacheStorage match (searches all origin caches, oldest first)');
}
const scopedReads = (sw.match(/matchCurrentCache\(/g) || []).length;
if (scopedReads !== 4) {
  throw new Error(`sw.js must scope all 3 cache reads via matchCurrentCache (definition + 3 call sites, found ${scopedReads})`);
}
// Cache-read failure contract: caches.open/match can reject (storage
// disabled, corrupted CacheStorage); matchCurrentCache must degrade a
// read failure to a miss (undefined), never reject respondWith —
// otherwise runtime assets break even while online and the offline/5xx
// navigation fallbacks become the browser error page.
const matchHelper = sw.slice(sw.indexOf('function matchCurrentCache(key)'),
  sw.indexOf("addEventListener('install'"));
if (!matchHelper.includes('.catch(() => undefined)')) {
  throw new Error('sw.js matchCurrentCache must catch cache-read failures as a miss (.catch(() => undefined))');
}
// Vary-matching contract: precache entries are stored from worker-built
// requests (Accept: */*, no Origin) while page requests carry
// destination-specific Accept/Origin, so a host/CDN Vary: Accept, Origin
// or Accept-Encoding header makes stored entries unmatchable offline
// (and undeletable by the quota prune) unless matching ignores Vary.
// Safe because every read is a same-origin static file with no content
// negotiation. Exactly two ignoreVary uses: the read helper and the
// quota-prune delete.
const ignoreVaryUses = (sw.match(/ignoreVary: true/g) || []).length;
if (ignoreVaryUses !== 2) {
  throw new Error(`sw.js must ignore Vary on cache reads and the quota-prune delete (expected 2 ignoreVary: true, found ${ignoreVaryUses})`);
}
if (!matchHelper.includes('cache.match(normalizedCacheKey(key), { ignoreVary: true })')) {
  throw new Error('sw.js matchCurrentCache must match the normalized key with { ignoreVary: true }');
}
// Query-normalized cache-key contract: the Cache API keys by full URL,
// so an asset requested with extra query parameters (utm_*, a
// cache-buster) missed its precached entry and stored a duplicate copy
// per parameter set. Keys must be path + ?v= only (the one parameter
// identifying different bytes on this static site), normalized in both
// the read helper and safeCachePut so reads and writes agree.
for (const marker of ['function normalizedCacheKey(key)',
  "url.searchParams.get('v')", 'const cacheKey = normalizedCacheKey(key)',
  'cache.put(cacheKey, copy)']) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing query-normalized cache-key marker: ${marker}`);
}
const normalizedKeyUses = (sw.match(/normalizedCacheKey\(/g) || []).length;
if (normalizedKeyUses !== 3) {
  throw new Error(`sw.js must normalize cache keys in exactly the read helper and safeCachePut (definition + 2 call sites, found ${normalizedKeyUses})`);
}
// Activate-cleanup contract: deleting old caches is housekeeping (reads
// are scoped to CACHE_NAME, so a lingering old cache is never served);
// a caches.keys() rejection or one failed delete must not skip
// navigation-preload enablement or clients.claim(). Cleanup must be
// allSettled + terminal catch, completed before claim.
const activateHandler = sw.slice(sw.indexOf("addEventListener('activate'"),
  sw.indexOf("addEventListener('fetch'"));
for (const marker of ['const cleanupOldCaches = caches.keys()',
  'Promise.allSettled(keys', '.catch(() => undefined)',
  'self.clients.claim()']) {
  if (!activateHandler.includes(marker)) {
    throw new Error(`sw.js is missing best-effort activate-cleanup marker: ${marker}`);
  }
}
if (activateHandler.includes('Promise.all(keys')) {
  throw new Error('sw.js activate cleanup must not use Promise.all(keys...) (one failed delete would skip clients.claim)');
}
if (activateHandler.indexOf('.catch(() => undefined)') >
    activateHandler.indexOf('self.clients.claim()')) {
  throw new Error('sw.js activate cleanup catch must precede clients.claim()');
}
// Redirected-navigation contract: navigation requests use redirect mode
// 'manual', so answering one with a cached redirected response is a
// network error in the browser. Such entries are reachable despite
// write validation (index.html <-> directory canonicalisation is allowed,
// and a redirected preload response can be stored at runtime), so both
// cached-navigation serve paths (offline fallback and host-5xx rescue)
// must rebuild a redirected cached response without the flag.
for (const marker of ['function cleanRedirectedNavigationResponse(response)',
  'if (!response.redirected) return response;',
  'cleanRedirectedNavigationResponse(cached)']) {
  if (!sw.includes(marker)) {
    throw new Error(`sw.js is missing redirected-navigation marker: ${marker}`);
  }
}
const cleanCalls = (sw.match(/cleanRedirectedNavigationResponse\(/g) || []).length;
if (cleanCalls !== 3) {
  throw new Error(`sw.js must clean redirected cached responses on both navigation serve paths (definition + 2 call sites, found ${cleanCalls})`);
}
console.log(`Service worker contract OK: ${cacheMatch[1]}, ${entries.length} unique shell entries, ${optional.length} optional.`);

// Vary-on-store contract: cache.put rejects a Vary: * response outright,
// so a host/CDN adding it failed the whole precache install and dropped
// every runtime write; lesser Vary values split one URL into duplicate
// entries on later puts even though reads ignore Vary. Every stored copy
// (safeCachePut first + quota retry, core + optional precache) must go
// through withoutVaryHeader, which rebuilds only Vary-carrying responses
// and drops the wire-only Content-Encoding/Content-Length with it.
for (const marker of ['function withoutVaryHeader(response)',
  "headers.delete('vary')", "headers.delete('content-encoding')",
  "headers.delete('content-length')",
  'firstCopy = withoutVaryHeader(response)',
  'retryCopy = withoutVaryHeader(response)',
  'withoutVaryHeader(response).then(copy => cache.put(precacheReq, copy))']) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing Vary-on-store marker: ${marker}`);
}
const withoutVaryUses = (sw.match(/withoutVaryHeader\(/g) || []).length;
if (withoutVaryUses !== 5) {
  throw new Error(`sw.js must strip Vary on every cache store (definition + 2 safeCachePut + 2 precache, found ${withoutVaryUses})`);
}

// Request-cache-mode contract: a reload/no-cache asset request must go
// network-first instead of being answered with the stale SWR copy (one
// reload after a deploy still showed old unversioned CSS/JS), falling
// back to the cached copy on network failure or host 5xx; no-store must
// neither read nor write Cache Storage. The bypass guard must gate the
// cached-serve branch, and the no-store write gate must precede the put.
for (const marker of ['const bypassCachedCopy =',
  "['reload', 'no-cache', 'no-store'].includes(request.cache)",
  'if (cached && !bypassCachedCopy)',
  "request.cache !== 'no-store'"]) {
  if (!sw.includes(marker)) throw new Error(`sw.js is missing request-cache-mode marker: ${marker}`);
}
if (sw.indexOf('if (cached && !bypassCachedCopy)') >
    sw.indexOf('return fetch(request).then(response => {')) {
  throw new Error('sw.js cache-mode bypass must gate the cached-serve branch before the network fetch');
}

// Only-if-cached contract: that mode forbids the network outright, so a
// cached unversioned asset must be served without the SWR background
// revalidation (which overrides the mode to 'no-cache' and would spend
// exactly the network request the caller ruled out). The guard must be
// part of revalidateInBackground, ahead of the revalidation fetch; a
// Cache Storage miss still delegates to fetch(request) so the HTTP cache
// can answer or produce the mode's network error.
for (const marker of ["request.cache !== 'only-if-cached'",
  'const revalidateInBackground =']) {
  if (!sw.includes(marker)) {
    throw new Error(`sw.js is missing only-if-cached marker: ${marker}`);
  }
}
if (sw.indexOf("request.cache !== 'only-if-cached'") >
    sw.indexOf("fetch(request, { cache: 'no-cache' })")) {
  throw new Error('sw.js only-if-cached guard must gate revalidateInBackground before the SWR fetch');
}

// Force-cache contract: that mode returns a cached copy, fresh or stale,
// without contacting the network (network only on a miss, which updates
// the cache), so a cached unversioned asset must likewise be served
// without the SWR background revalidation. The guard must be part of
// revalidateInBackground, ahead of the revalidation fetch; a Cache
// Storage miss still delegates to fetch(request) with the mode intact.
if (!sw.includes("request.cache !== 'force-cache'")) {
  throw new Error('sw.js is missing force-cache marker');
}
if (sw.indexOf("request.cache !== 'force-cache'") >
    sw.indexOf("fetch(request, { cache: 'no-cache' })")) {
  throw new Error('sw.js force-cache guard must gate revalidateInBackground before the SWR fetch');
}

// No-store navigation contract: a no-store navigation must not update
// Cache Storage (the asset path already gates its write on the cache
// mode, but a successful no-store page load still overwrote the
// precached shell/privacy copy). The guard must gate the navigation
// safeCachePut; the precached copy stays readable for the offline and
// host-5xx fallbacks, which are deliberately unchanged.
if (!sw.includes("fallbackPath !== './404.html' && request.cache !== 'no-store'")) {
  throw new Error('sw.js must not write Cache Storage on a no-store navigation');
}
if (sw.indexOf("request.cache !== 'no-store'") >
    sw.indexOf('safeCachePut(fallbackPath, response)')) {
  throw new Error('sw.js no-store navigation guard must precede the navigation cache write');
}

// Best-effort claim contract: activate cleanup and navigation-preload
// enablement are already best-effort, but clients.claim() was the last
// uncaught step, so its rejection rejected the activate waitUntil. A
// failed claim only leaves open tabs uncontrolled until their next
// navigation, so the claim call itself must carry a catch, inside the
// activate handler after preload enablement.
if (!activateHandler.includes('self.clients.claim().catch(() => {})')) {
  throw new Error('sw.js clients.claim() must be best-effort (.catch) in activate');
}
if (activateHandler.indexOf('navigationPreload.enable()') >
    activateHandler.indexOf('self.clients.claim().catch(() => {})')) {
  throw new Error('sw.js clients.claim() must follow navigation-preload enablement in activate');
}

// Best-effort clone contract: clone() throws synchronously on a
// disturbed/locked body, before safeCachePut's promise chain exists, so
// an unguarded clone let an optional cache write break the fresh
// response (navigation fell back to the cached shell, asset to its
// stale copy). Both clones must be taken inside a try whose catch
// resolves without writing, inside safeCachePut itself.
const safeCachePutBody = sw.slice(sw.indexOf('function safeCachePut(key, response)'),
  sw.indexOf('function matchCurrentCache(key)'));
for (const marker of ['let firstCopy;', 'let retryCopy;',
  'firstCopy = withoutVaryHeader(response)',
  'retryCopy = withoutVaryHeader(response)',
  'return Promise.resolve(undefined);']) {
  if (!safeCachePutBody.includes(marker)) {
    throw new Error(`sw.js safeCachePut clone guard is missing marker: ${marker}`);
  }
}
if (safeCachePutBody.indexOf('try {') >
    safeCachePutBody.indexOf('firstCopy = withoutVaryHeader(response)') ||
    safeCachePutBody.indexOf('return Promise.resolve(undefined);') >
    safeCachePutBody.indexOf('return caches.open(CACHE_NAME)')) {
  throw new Error('sw.js safeCachePut must guard both clones before opening the cache');
}
