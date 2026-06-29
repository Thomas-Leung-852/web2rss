/**
 * lib/sites.js
 * Load / save sites.json, and shared slug / path / name helpers used by
 * the rest of the app.
 */

import { createHash }                              from 'node:crypto';
import { readFileSync, writeFileSync,
         existsSync, unlinkSync }                  from 'node:fs';
import { join }                                    from 'node:path';
import { CONFIG }                                  from '../config.js';

// ── Slug / name ───────────────────────────────────────────────────────────────

export const toSlug     = (name) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const isValidName = (n) =>
  n && n.trim().length > 0 && !/[/\\:*?"<>|]/.test(n);

// ── URL helpers ───────────────────────────────────────────────────────────────

/**
 * Normalise a URL so that different percent-encodings of the same path always
 * produce the same canonical string. Falls back to the raw string on error.
 *
 * Query string and fragment are stripped — UTM tags, ribbon params, and other
 * tracking variants of the same article URL must not produce different GUIDs.
 * e.g. these two must be identical after canonicalisation:
 *   https://edition.cnn.com/2026/06/11/tech/ai-data-centers-neighbors-reaction-callout
 *   https://edition.cnn.com/2026/06/11/tech/ai-data-centers-neighbors-reaction-callout?utm_source=business_ribbon
 */
export const canonicalUrl = (rawUrl) => {
  try {
    const decoded = decodeURIComponent(rawUrl);
    const u = new URL(decoded);
    u.pathname = u.pathname.replace(/\/+$/, '');
    u.search   = '';   // strip ?utm_source=… and all other query params
    u.hash     = '';   // strip #fragment
    return u.toString();
  } catch {
    return rawUrl;
  }
};

const hashStr    = (s) => createHash('sha256').update(s).digest('hex');
export const makeGuid = (url) => hashStr(canonicalUrl(url)).slice(0, 32);

// ── File paths ────────────────────────────────────────────────────────────────

export const xmlPath  = (site) => join(CONFIG.feedsDir,  `${toSlug(site.name)}.xml`);
export const jsonPath = (site) => join(CONFIG.feedsDir,  `${toSlug(site.name)}.json`);
export const hashPath = (site) => join(CONFIG.hashesDir, `${toSlug(site.name)}.txt`);
export const feedUrl  = (site) =>
  `http://localhost:${CONFIG.serverPort}/feeds/${toSlug(site.name)}.xml`;

export const readPageHash = (site) =>
  existsSync(hashPath(site)) ? readFileSync(hashPath(site), 'utf-8').trim() : '';
export const savePageHash = (site, h) =>
  writeFileSync(hashPath(site), h, 'utf-8');

/**
 * Read per-viewport hashes from hashes/<slug>.txt.
 * Returns an array of hash strings, one per viewport.
 * Returns [] if file does not exist or has only the legacy single-hash format.
 * Format: one SHA-256 hex string per line, in viewport order.
 */
export const readViewportHashes = (site) => {
  if (!existsSync(hashPath(site))) return [];
  const lines = readFileSync(hashPath(site), 'utf-8')
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  // Legacy format: single combined hash (64 hex chars) — not per-viewport
  // Per-viewport format: multiple lines, each a hash
  if (lines.length <= 1) return [];
  return lines;
};

/**
 * Save per-viewport hashes to hashes/<slug>.txt.
 * @param {object} site
 * @param {string[]} hashes — array of hash strings, one per viewport
 */
export const saveViewportHashes = (site, hashes) =>
  writeFileSync(hashPath(site), hashes.join('\n') + '\n', 'utf-8');

export const tryDelete = (p) => {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
};

// ── Sites store ───────────────────────────────────────────────────────────────

export const loadSites = () => {
  try {
    if (!existsSync(CONFIG.sitesPath)) return [];
    const sites = JSON.parse(readFileSync(CONFIG.sitesPath, 'utf-8'));
    // Backwards compat: old sites stored requireUrlDate as boolean true/false.
    // Migrate true → 'YYYY/MM/DD' (the only format the old regex matched).
    let dirty = false;
    for (const site of sites) {
      if (site.requireUrlDate === true) {
        site.requireUrlDate = 'YYYY/MM/DD';
        dirty = true;
      } else if (site.requireUrlDate === false || site.requireUrlDate === undefined) {
        site.requireUrlDate = '';
        dirty = true;
      }
    }
    // Backwards compat: add priority field if missing (default Normal = 3)
    for (const site of sites) {
      if (site.priority === undefined || site.priority === null) {
        site.priority = 3;
        dirty = true;
      }
    }
    // Always re-stamp visionViewports from master config — corrects stale values
    // written before config changes (e.g. mobile 10→5).
    for (const site of sites) {
      if (site.useVision) {
        if (site.visionMobile === undefined) { site.visionMobile = false; dirty = true; }
        const expected = site.visionMobile
          ? CONFIG.vision.mobileViewportCount
          : CONFIG.vision.desktopViewportCount;
        if (site.visionViewports !== expected) { site.visionViewports = expected; dirty = true; }
      }
    }
    if (dirty) writeFileSync(CONFIG.sitesPath, JSON.stringify(sites, null, 2), 'utf-8');
    // Sort by priority ascending; stable sort preserves insertion order within same tier
    sites.sort((a, b) => (a.priority || 3) - (b.priority || 3));
    return sites;
  } catch { return []; }
};

export const saveSites = (sites) =>
  writeFileSync(CONFIG.sitesPath, JSON.stringify(sites, null, 2), 'utf-8');
