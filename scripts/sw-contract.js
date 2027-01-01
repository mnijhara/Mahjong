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
if (sw.includes('cache.addAll(APP_SHELL)')) {
  throw new Error('sw.js must not addAll(APP_SHELL): optional icons would make core precache atomic-fragile');
}
if (!sw.includes('cache.addAll(coreAssets)') || !sw.includes('Promise.allSettled(OPTIONAL_SHELL_ASSETS.map')) {
  throw new Error('sw.js install must addAll the core shell and allSettled the optional icons');
}

console.log(`Service worker contract OK: ${cacheMatch[1]}, ${entries.length} unique shell entries, ${optional.length} optional.`);
