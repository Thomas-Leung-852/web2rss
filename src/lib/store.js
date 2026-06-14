/**
 * lib/store.js
 * Per-site sidecar JSON store: load, save (with pruning), and feed stats.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { CONFIG }                                  from '../config.js';
import { jsonPath, xmlPath, toSlug }               from './sites.js';

export const loadStore = (site) => {
  try {
    if (!existsSync(jsonPath(site))) return { items: [], guidSet: new Set() };
    const items = JSON.parse(readFileSync(jsonPath(site), 'utf-8'));
    return { items, guidSet: new Set(items.map(i => i.guid)) };
  } catch { return { items: [], guidSet: new Set() }; }
};

export const saveStore = (site, items) => {
  const cutoff = Date.now() - CONFIG.maxRetentionDays * 86_400_000;
  let pruned = items.filter(i => new Date(i.savedAt).getTime() >= cutoff);
  if (pruned.length > CONFIG.maxItemsPerFeed) {
    pruned.sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));
    pruned = pruned.slice(0, CONFIG.maxItemsPerFeed);
  }
  writeFileSync(jsonPath(site), JSON.stringify(pruned, null, 2), 'utf-8');
  return pruned;
};

/** Build a slug → { ready, stored } map for a list of sites. */
export const getFeedStats = (sites) => {
  const stats = {};
  for (const site of sites) {
    const slug = toSlug(site.name);
    stats[slug] = {
      ready : existsSync(xmlPath(site)),
      stored: existsSync(jsonPath(site))
        ? JSON.parse(readFileSync(jsonPath(site), 'utf-8')).length : 0,
    };
  }
  return stats;
};
