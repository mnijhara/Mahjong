const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
// Icon PNGs are stored base64-encoded (.png.b64) because the push route is
// text-only; materialize the real PNGs before any asset checks run.
for (const name of ['og-image.png', 'mahjong-192.png', 'mahjong-512.png', 'mahjong-maskable-512.png', 'apple-touch-icon.png']) {
  const pngPath = path.join(root, 'icons', name);
  const b64Path = `${pngPath}.b64`;
  if (fs.existsSync(b64Path)) {
    fs.writeFileSync(pngPath, Buffer.from(fs.readFileSync(b64Path, 'utf8').replace(/\s/g, ''), 'base64'));
  }
}
const required = [
  'index.html',
  'styles.css',
  'style-picker.css',
  'tile-studio.css',
  'chinese-table.css',
  'american.css',
  'american-insights.js',
  'game.js',
  'american-game.js',
  'chinese-game.js',
  'tile-studio.js',
  'mahjong-audio.js',
  'style-selector.js',
  'manifest.webmanifest',
  'robots.txt',
  'icons/mahjong-192.svg',
  '404.html',
  '404.css',
  'privacy.html',
  'privacy.css',
  'sitemap.xml',
  '.htaccess',
  'solitaire-a11y.js',
  'mahjong-codex.css',
  'mahjong-codex.js',
  'solitaire-layouts.css',
  'solitaire-layouts.js',
  'american-charleston-immersive.css',
  'mahjong-daily.css',
  'mahjong-daily.js',
  'mahjong-stats.css',
  'mahjong-stats.js',
  'pwa-prompt.css',
  'sw-register.js',
  'scripts/static-server.js'
];

for (const file of required) {
  const full = path.join(root, file);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    throw new Error(`Required production file is missing or empty: ${file}`);
  }
}

for (const file of [
  'game.js',
  'american-game.js',
  'chinese-game.js',
  'tile-studio.js',
  'mahjong-audio.js',
  'american-insights.js',
  'style-selector.js',
  'solitaire-a11y.js',
  'mahjong-codex.js',
  'solitaire-layouts.js',
  'mahjong-daily.js',
  'mahjong-stats.js',
  'sw-register.js',
  'sw.js',
  'scripts/static-server.js',
  'scripts/chinese-regression.js',
  'scripts/full-crawler-audit.js'
]) {
  execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'inherit' });
}

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const requiredMarkup = ['id="board"', 'id="startGame"', 'id="undo"', 'id="hint"', 'id="shuffle"', 'id="playAgain"', 'id="gameStyle"', 'id="styleDescription"', 'id="americanTable"', 'id="americanHand"', 'id="americanPass"', 'id="americanCombinations"', 'id="americanDirections"'];
for (const marker of requiredMarkup) {
  if (!html.includes(marker)) throw new Error(`Required game control is missing: ${marker}`);
}

const expectedStyles = ['american', 'solitaire', 'riichi', 'hong-kong', 'chinese-classical', 'taiwanese', 'sichuan', 'singapore'];
for (const style of expectedStyles) {
  if (!html.includes(`value="${style}"`)) throw new Error(`Mahjong style option is missing: ${style}`);
}

const american = fs.readFileSync(path.join(root, 'american-game.js'), 'utf8');
for (const marker of ['152', 'joker', 'charleston', 'americanPass', 'East', 'updateAmericanInsights']) {
  if (!american.toLowerCase().includes(marker.toLowerCase())) throw new Error(`American mode marker is missing: ${marker}`);
}

const insights = fs.readFileSync(path.join(root, 'american-insights.js'), 'utf8');
for (const marker of ['Pung', 'Kong', 'Quint', 'Joker', 'americanDirections']) {
  if (!insights.toLowerCase().includes(marker.toLowerCase())) throw new Error(`American insights marker is missing: ${marker}`);
}

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
for (const key of ['name', 'short_name', 'start_url', 'display']) {
  if (!manifest[key]) throw new Error(`Manifest field is missing: ${key}`);
}
if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) {
  throw new Error('Manifest must define at least one application icon.');
}
for (const icon of manifest.icons) {
  if (!icon.src || !icon.sizes || !icon.type) throw new Error('Manifest icon is missing src, sizes, or type.');
  const iconPath = path.resolve(root, icon.src);
  if (!iconPath.startsWith(root + path.sep) || !fs.existsSync(iconPath) || fs.statSync(iconPath).size === 0) {
    throw new Error(`Manifest icon asset is missing or invalid: ${icon.src}`);
  }
}

const iconSvg = fs.readFileSync(path.join(root, 'icons/mahjong-192.svg'), 'utf8');
if (!/<svg\b/i.test(iconSvg) || !/viewBox=/i.test(iconSvg)) {
  throw new Error('Mahjong app icon must be a valid SVG with a viewBox.');
}

// Keep local CSS/JS/manifest/icon references in index.html synchronized with the shipped asset set.
const localReferences = [];
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  const raw = match[1].split('#')[0].split('?')[0];
  if (!raw || raw.startsWith('/') || raw.startsWith('//') || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
  localReferences.push(raw);
}
for (const reference of localReferences) {
  const assetPath = path.resolve(root, decodeURIComponent(reference));
  if (!assetPath.startsWith(root + path.sep) || !fs.existsSync(assetPath) || !fs.statSync(assetPath).isFile()) {
    throw new Error(`Referenced local asset is missing: ${reference}`);
  }
}

// Deployment contract: protect the HTML/service-worker/manifest update path while
// allowing versioned static assets to remain cacheable on Apache/LiteSpeed hosts.
const htaccess = fs.readFileSync(path.join(root, '.htaccess'), 'utf8');
const requiredHeaderBlocks = [
  ['<FilesMatch "\\.(html?)$">', 'Header set Cache-Control "no-cache, no-store, must-revalidate"'],
  ['<FilesMatch "\\.(css|js|svg)$">', 'Header set Cache-Control "public, max-age=604800"'],
  ['<FilesMatch "^sw\\.js$">', 'Header set Cache-Control "no-cache, no-store, must-revalidate"'],
  ['<FilesMatch "^manifest\\.webmanifest$">', 'Header set Cache-Control "no-cache, max-age=0, must-revalidate"']
];
for (const [matcher, header] of requiredHeaderBlocks) {
  const matcherIndex = htaccess.indexOf(matcher);
  if (matcherIndex === -1 || !htaccess.slice(matcherIndex, matcherIndex + 240).includes(header)) {
    throw new Error(`Production cache/header contract is missing: ${matcher} -> ${header}`);
  }
}

// SEO/trust contract: canonical domain, social cards, sitemap and privacy page
// must stay pointed at the production site, and repo-only paths stay blocked.
for (const marker of ['rel="canonical" href="https://letsmahjong.online/"', 'property="og:url" content="https://letsmahjong.online/"', 'name="twitter:card"', 'href="privacy.html"']) {
  if (!html.includes(marker)) throw new Error(`index.html is missing SEO/trust marker: ${marker}`);
}
const robots = fs.readFileSync(path.join(root, 'robots.txt'), 'utf8');
if (!robots.includes('Sitemap: https://letsmahjong.online/sitemap.xml')) throw new Error('robots.txt is missing the production sitemap URL');
const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
for (const url of ['https://letsmahjong.online/', 'https://letsmahjong.online/privacy.html']) {
  if (!sitemap.includes(`<loc>${url}</loc>`)) throw new Error(`sitemap.xml is missing ${url}`);
}
const daily = fs.readFileSync(path.join(root, 'mahjong-daily.js'), 'utf8');
if (daily.includes('github.io') || !daily.includes('https://letsmahjong.online/')) {
  throw new Error('Daily share text must link to https://letsmahjong.online/, not a personal GitHub Pages URL');
}
// Share contract: daily result uses the native share sheet where available
// (canShare-guarded, AbortError = user cancelled) with an honest clipboard
// fallback — never an unhandled rejection or a false "copied" claim.
for (const marker of ['navigator.share', 'navigator.canShare', 'AbortError', 'clipboard.writeText']) {
  if (!daily.includes(marker)) throw new Error(`mahjong-daily.js is missing share marker: ${marker}`);
}
// Local-data contract: daily dates are local calendar dates (UTC via
// UTC ISO strings shifted streaks/calendar by a day outside UTC), stored
// daily/stats JSON is sanitised on load, and the stats bestSeconds
// Infinity->null storage round-trip can never block a new best time.
if (daily.includes('.toISOString(')) {
  throw new Error('mahjong-daily.js must not use UTC ISO strings for local daily dates');
}
for (const marker of ['formatLocalDate', 'previousDateString']) {
  if (!daily.includes(marker)) throw new Error(`mahjong-daily.js is missing local-date marker: ${marker}`);
}
const statsSource = fs.readFileSync(path.join(root, 'mahjong-stats.js'), 'utf8');
for (const marker of ['Number.isFinite(entry.bestSeconds)', 'bestSeconds,']) {
  if (!statsSource.includes(marker)) throw new Error(`mahjong-stats.js is missing storage-sanitisation marker: ${marker}`);
}
const accessibilityCss = fs.readFileSync(path.join(root, 'accessibility.css'), 'utf8');
for (const marker of ['prefers-contrast: more', 'forced-colors: active', 'Highlight', 'ButtonBorder']) {
  if (!accessibilityCss.includes(marker)) throw new Error(`accessibility.css is missing contrast marker: ${marker}`);
}
const notFound = fs.readFileSync(path.join(root, '404.html'), 'utf8');
if (/<style[\s>]/i.test(notFound)) throw new Error('404.html must not use inline <style> (blocked by production CSP style-src)');
if (!notFound.includes('href="/"')) throw new Error('404.html home link must be absolute so deep missing paths still return home');
for (const marker of ['RewriteRule ^(scripts|test-results|\\.github)/ - [R=404,L]', 'Require all denied']) {
  if (!htaccess.includes(marker)) throw new Error(`.htaccess is missing repo-path protection: ${marker}`);
}


// Share/install contract: social crawlers (WhatsApp/X/LinkedIn/Facebook) and
// iOS home-screen icons ignore SVG, and Chrome installability needs raster
// icons — the PNG share card and PWA icons must exist at exact dimensions.
function pngDimensions(file) {
  const buf = fs.readFileSync(path.join(root, file));
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 24 || signature.some((byte, i) => buf[i] !== byte) || buf.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error(`Expected a valid PNG file: ${file}`);
  }
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}
for (const [file, width, height] of [
  ['icons/og-image.png', 1200, 630],
  ['icons/mahjong-192.png', 192, 192],
  ['icons/mahjong-512.png', 512, 512],
  ['icons/mahjong-maskable-512.png', 512, 512],
  ['icons/apple-touch-icon.png', 180, 180]
]) {
  const [actualWidth, actualHeight] = pngDimensions(file);
  if (actualWidth !== width || actualHeight !== height) {
    throw new Error(`${file} must be ${width}x${height}, got ${actualWidth}x${actualHeight}`);
  }
}
for (const marker of [
  'property="og:image" content="https://letsmahjong.online/icons/og-image.png"',
  'property="og:image:width" content="1200"',
  'property="og:image:height" content="630"',
  'name="twitter:card" content="summary_large_image"',
  'name="twitter:image" content="https://letsmahjong.online/icons/og-image.png"',
  'rel="apple-touch-icon" href="icons/apple-touch-icon.png"'
]) {
  if (!html.includes(marker)) throw new Error(`index.html is missing share/install marker: ${marker}`);
}
if (/(?:og:image|twitter:image)" content="[^"]*\.svg"/.test(html)) {
  throw new Error('Social card images must be PNG, not SVG (crawlers do not render SVG)');
}
const manifestIcons = manifest.icons.map(icon => `${icon.src}|${icon.sizes}|${icon.type}|${icon.purpose || ''}`);
for (const expected of [
  'icons/mahjong-192.png|192x192|image/png|any',
  'icons/mahjong-512.png|512x512|image/png|any',
  'icons/mahjong-maskable-512.png|512x512|image/png|maskable'
]) {
  if (!manifestIcons.includes(expected)) throw new Error(`Manifest is missing install icon: ${expected}`);
}
if (!/<FilesMatch[^>]*png/.test(htaccess)) {
  throw new Error('.htaccess is missing PNG cache headers for the share/install icons');
}

// Deep-link contract: every style stays linkable at #/<style>, the last
// chosen style is remembered locally, and the shipped script version in
// index.html matches the service-worker shell (stale shell = stale routing).
const styleSelector = fs.readFileSync(path.join(root, 'style-selector.js'), 'utf8');
for (const marker of ['styleFromHash', 'mahjong-game-style', 'hashchange', 'pushState', 'styleTitles']) {
  if (!styleSelector.includes(marker)) throw new Error(`style-selector.js is missing deep-link marker: ${marker}`);
}
for (const style of expectedStyles) {
  if (!styleSelector.includes(`${style}:`) && !styleSelector.includes(`'${style}':`)) {
    throw new Error(`style-selector.js has no title/route entry for style: ${style}`);
  }
}
const swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const selectorVersion = html.match(/style-selector\.js\?v=([\w-]+)/)?.[1];
if (!selectorVersion || !swSource.includes(`./style-selector.js?v=${selectorVersion}`)) {
  throw new Error('index.html and sw.js style-selector.js versions are out of sync');
}

// PWA prompt contract: install is offered only via the browser's own
// beforeinstallprompt (never in standalone, dismissal remembered locally),
// and a service-worker update waits for the player's Refresh tap instead of
// swapping assets mid-game. index.html/sw.js asset versions must stay in sync
// or returning players keep the stale cached prompt script.
const swRegister = fs.readFileSync(path.join(root, 'sw-register.js'), 'utf8');
for (const marker of ['beforeinstallprompt', 'appinstalled', 'display-mode: standalone',
  'mahjong-pwa-install-dismissed-at', 'SKIP_WAITING', 'controllerchange', 'updateRequested',
  'navigator.storage.persist', 'navigator.storage.persisted']) {
  if (!swRegister.includes(marker)) throw new Error(`sw-register.js is missing PWA prompt marker: ${marker}`);
}
if (!swSource.includes("event.data.type === 'SKIP_WAITING'")) {
  throw new Error('sw.js must activate a waiting update only on the SKIP_WAITING message');
}
if (/addEventListener\('install'[\s\S]*?skipWaiting/.test(swSource.split("addEventListener('message'")[0])) {
  throw new Error('sw.js install handler must not skipWaiting (updates would swap assets mid-game)');
}
// Launch-handler contract: relaunching the installed app focuses the open
// window (no duplicate diverging on saved state); the launchQueue consumer
// honours only known style deep links, so a plain relaunch never resets a
// game in progress and a shortcut still switches style.
if (!manifest.launch_handler || !Array.isArray(manifest.launch_handler.client_mode) ||
    manifest.launch_handler.client_mode[0] !== 'focus-existing') {
  throw new Error('Manifest launch_handler must prefer focus-existing');
}
for (const marker of ['launchQueue', 'setConsumer', 'targetURL', 'LAUNCH_STYLES']) {
  if (!swRegister.includes(marker)) throw new Error(`sw-register.js is missing launch-handler marker: ${marker}`);
}
for (const style of expectedStyles) {
  if (!swRegister.includes(`'${style}'`)) throw new Error(`sw-register.js launch allowlist is missing style: ${style}`);
}
const registerVersion = html.match(/sw-register\.js\?v=([\w-]+)/)?.[1];
if (!registerVersion || !swSource.includes(`./sw-register.js?v=${registerVersion}`)) {
  throw new Error('index.html and sw.js sw-register.js versions are out of sync');
}
if (!html.includes('href="pwa-prompt.css"') || !swSource.includes("'./pwa-prompt.css'")) {
  throw new Error('pwa-prompt.css must be loaded by index.html and precached in APP_SHELL');
}
const pwaPromptCss = fs.readFileSync(path.join(root, 'pwa-prompt.css'), 'utf8');
for (const marker of ['env(safe-area-inset-bottom', 'forced-colors: active', ':focus-visible']) {
  if (!pwaPromptCss.includes(marker)) throw new Error(`pwa-prompt.css is missing marker: ${marker}`);
}
// Precache resilience: the decorative PNG icons are precached best-effort;
// a missing icon must never reject the install and leave players with no
// offline shell (SVG icons cover installability). Core assets are fetched
// and content-validated before any write (no unchecked addAll/add), so a
// maintenance-page 200 cannot poison the new shell at install.
for (const marker of ['OPTIONAL_SHELL_ASSETS', 'Promise.all(coreAssets.map(fetchPrecacheAsset))',
  'Promise.allSettled(OPTIONAL_SHELL_ASSETS.map',
  "'./icons/mahjong-192.png'", "'./icons/mahjong-512.png'",
  "'./icons/mahjong-maskable-512.png'", "'./icons/apple-touch-icon.png'", 'navigationPreload.enable()', 'event.preloadResponse',
  'cleanRedirectedNavigationResponse(cached)',
  'cache.match(normalizedCacheKey(key), { ignoreVary: true })',
  'function normalizedCacheKey(key)', 'function withoutVaryHeader(response)',
  "['reload', 'no-cache', 'no-store'].includes(request.cache)",
  "request.cache !== 'only-if-cached'",
  "request.cache !== 'force-cache'",
  "fallbackPath !== './404.html' && request.cache !== 'no-store'",
  'self.clients.claim().catch(() => {})',
  'return Promise.resolve(undefined);']) {
  if (!swSource.includes(marker)) throw new Error(`sw.js is missing precache-resilience marker: ${marker}`);
}
if (swSource.includes('cache.addAll(') || swSource.includes('cache.add(')) {
  throw new Error('sw.js must not precache via cache.addAll/cache.add: unchecked ok responses would poison the shell and one missing optional icon would break install');
}
if (!Array.isArray(manifest.shortcuts) || manifest.shortcuts.length === 0) {
  throw new Error('Manifest must define install shortcuts to the style deep links');
}
for (const shortcut of manifest.shortcuts) {
  if (!shortcut.name || !/^\.\/#\/[a-z-]+$/.test(shortcut.url || '')) {
    throw new Error(`Manifest shortcut must deep-link to a style route: ${JSON.stringify(shortcut)}`);
  }
  const style = shortcut.url.replace('./#/', '');
  if (!expectedStyles.includes(style)) throw new Error(`Manifest shortcut targets unknown style: ${style}`);
}
const privacy = fs.readFileSync(path.join(root, 'privacy.html'), 'utf8');
if (!htaccess.includes('<FilesMatch "^sw-register\\.js$">')) {
  throw new Error('.htaccess must serve sw-register.js no-cache so prompt updates are not stuck in the 7-day JS cache');
}
if (!privacy.includes('dismissed the install prompt')) {
  throw new Error('privacy.html must disclose the locally stored install-prompt dismissal');
}


// Solitaire session contract: the clock counts only time the board is in
// front of the player (hidden tab / other style pauses it), H/U/Escape
// never fire with modifiers, in form fields, behind dialogs or in other
// styles, and a restored save must be internally consistent (unique tile
// orders, valid tile data, removed count == pairs*2) or it is discarded
// instead of soft-locking the board. index.html/sw.js game.js versions
// must stay in sync or returning players keep the stale cached script.
const gameSource = fs.readFileSync(path.join(root, 'game.js'), 'utf8');
for (const marker of ['elapsedBaseMs', 'pauseClock', 'resumeClock', 'isValidSavedGame',
  'removed!==saved.pairs*2', 'e.ctrlKey', 'e.metaKey', 'isContentEditable',
  "value!=='solitaire'"]) {
  if (!gameSource.includes(marker)) throw new Error(`game.js is missing session-integrity marker: ${marker}`);
}
if (gameSource.includes('Date.now()-startTime') || gameSource.includes('Date.now() - startTime')) {
  throw new Error('game.js clock must use the pausable elapsedMs(), not wall-clock startTime');
}
const gameVersion = html.match(/"game\.js\?v=([\w-]+)"/)?.[1];
if (!gameVersion || !swSource.includes(`./game.js?v=${gameVersion}`)) {
  throw new Error('index.html and sw.js game.js versions are out of sync');
}

// Custom-photo contract: only the small resized re-encode may be persisted
// (the full-resolution original exceeded the localStorage quota and the
// photo silently vanished on reload), uploads are type/size validated with
// honest role=status feedback, stored values are validated before use, and
// the privacy page discloses the on-device photo. index.html/sw.js
// tile-studio.js versions must stay in sync.
const tileStudio = fs.readFileSync(path.join(root, 'tile-studio.js'), 'utf8');
for (const marker of ['validatePhotoFile', 'isValidStoredPhoto', 'isSafeProcessedPhoto',
  'MAX_PHOTO_FILE_BYTES', 'MAX_PHOTO_PIXELS', 'photoStatus', 'role="status"',
  "processCanvasFilter(img, 'natural')", 'persistPhoto(rawPhotoDataUrl)',
  'reader.onerror', 'img.onerror', 'never leaves this device']) {
  if (!tileStudio.includes(marker)) throw new Error(`tile-studio.js is missing custom-photo marker: ${marker}`);
}
if (tileStudio.includes('localStorage.setItem(STORAGE_PHOTO, rawPhotoDataUrl)')
  || tileStudio.includes('rawPhotoDataUrl = ev.target.result')) {
  throw new Error('tile-studio.js must never persist the full-resolution uploaded photo');
}
if (!privacy.includes('Custom photo tiles') || !privacy.includes('never uploaded')) {
  throw new Error('privacy.html must disclose the on-device custom photo tile');
}
const tileStudioCss = fs.readFileSync(path.join(root, 'tile-studio.css'), 'utf8');
for (const marker of ['.photo-privacy-note', '.photo-status']) {
  if (!tileStudioCss.includes(marker)) throw new Error(`tile-studio.css is missing marker: ${marker}`);
}
const studioVersion = html.match(/"tile-studio\.js\?v=([\w-]+)"/)?.[1];
if (!studioVersion || !swSource.includes(`./tile-studio.js?v=${studioVersion}`)) {
  throw new Error('index.html and sw.js tile-studio.js versions are out of sync');
}

// Dialog focus contract: the Daily, Stats, Tile Studio and Codex
// aria-modal dialogs must take focus on open, trap Tab, close on Escape
// and restore focus to the opener (same pattern as the completion
// modal). Their index.html/sw.js cache-bust versions must stay in sync
// or returning players keep the stale cached scripts that lack it.
const codexSource = fs.readFileSync(path.join(root, 'mahjong-codex.js'), 'utf8');
for (const [file, source] of [['mahjong-daily.js', daily], ['mahjong-stats.js', statsSource], ['tile-studio.js', tileStudio], ['mahjong-codex.js', codexSource]]) {
  for (const marker of ['installDialogFocus', "event.key === 'Escape'", "event.key !== 'Tab'", 'returnFocusElement']) {
    if (!source.includes(marker)) throw new Error(`${file} is missing dialog-focus marker: ${marker}`);
  }
}
for (const marker of ['role="tablist"', 'role="tabpanel"', 'aria-selected', 'ArrowRight', 'ArrowLeft']) {
  if (!codexSource.includes(marker)) throw new Error(`mahjong-codex.js is missing tab-semantics marker: ${marker}`);
}
if (!/codexLaunchBtn[^>]*aria-haspopup="dialog"/.test(html)) {
  throw new Error('index.html codex launch button must announce aria-haspopup="dialog"');
}
for (const file of ['mahjong-daily.js', 'mahjong-stats.js', 'mahjong-codex.js']) {
  const version = html.match(new RegExp(file.replace('.', '\\.') + '\\?v=([\\w-]+)'))?.[1];
  if (!version || !swSource.includes(`./${file}?v=${version}`)) {
    throw new Error(`index.html and sw.js ${file} versions are out of sync`);
  }
}

// Async-turn integrity contract: Chinese/American AI and Charleston timers
// are generation-scoped, so a timer from a previous hand cannot discard for
// the human, skip a Charleston pass or crash on cleared state after a
// redeal, and computer turns pause while another style's table is in front.
const chineseSource = fs.readFileSync(path.join(root, 'chinese-game.js'), 'utf8');
for (const marker of ['gameGeneration', 'scheduleAiTurn', 'aiTurnPending', 'aiIndex === 0']) {
  if (!chineseSource.includes(marker)) throw new Error(`chinese-game.js is missing async-turn marker: ${marker}`);
}
if (chineseSource.includes('aiPlayTurn(currentTurn)')) {
  throw new Error('chinese-game.js must capture the AI seat, not re-read currentTurn when the timer fires');
}
for (const marker of ['gameGeneration', 'waitWhileHidden', 'generation !== gameGeneration']) {
  if (!american.includes(marker)) throw new Error(`american-game.js is missing async-turn marker: ${marker}`);
}
for (const file of ['chinese-game.js', 'american-game.js']) {
  const version = html.match(new RegExp(file.replace('.', '\\.') + '\\?v=([\\w-]+)'))?.[1];
  if (!version || !swSource.includes(`./${file}?v=${version}`)) {
    throw new Error(`index.html and sw.js ${file} versions are out of sync`);
  }
}

console.log(`Validated ${localReferences.length} local HTML asset references.`);
console.log('Mahjong production build validation passed.');
