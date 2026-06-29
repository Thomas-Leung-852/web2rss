/**
 * routes/feeds.js
 * Handles /feeds/*.xml, /feeds index, and /health.
 *
 * Exports: handleFeeds(req, res, urlPath)
 * Returns true if handled, false otherwise.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join }                     from 'node:path';
import { CONFIG }                   from '../config.js';
import { loadSettings }             from '../lib/settings.js';
import { loadSites, toSlug,
         xmlPath, jsonPath, feedUrl } from '../lib/sites.js';
import { getQueueStatus, siteErrors } from '../lib/poller.js';
import { json }                     from './api.js';
import { withSecurity }             from '../server.js';

export const handleFeeds = (req, res, urlPath) => {

  // ── GET /feeds/<slug>.xml ──────────────────────────────────────────────────
  if (urlPath.startsWith('/feeds/') && urlPath.endsWith('.xml')) {
    const filePath = join('.', urlPath);
    if (existsSync(filePath)) {
      const { pollIntervalMinutes } = loadSettings();
      res.writeHead(200, withSecurity({
        'Content-Type' : 'application/rss+xml; charset=utf-8',
        'Cache-Control': `max-age=${pollIntervalMinutes * 60}`,
      }));
      res.end(readFileSync(filePath, 'utf-8'));
    } else {
      res.writeHead(404, withSecurity({ 'Content-Type': 'text/plain' }));
      res.end('Feed not yet generated.');
    }
    return true;
  }

  // ── GET /feeds ─────────────────────────────────────────────────────────────
  if (urlPath === '/feeds' || urlPath === '/feeds/') {
    const sites = loadSites();
    json(res, 200, sites.map(site => ({
      name     : site.name,
      source   : site.url,
      feed     : feedUrl(site),
      ready    : existsSync(xmlPath(site)),
      stored   : existsSync(jsonPath(site))
        ? JSON.parse(readFileSync(jsonPath(site), 'utf-8')).length : 0,
      lastError: siteErrors.get(toSlug(site.name)) || null,
    })));
    return true;
  }

  // ── GET /health ────────────────────────────────────────────────────────────
  if (urlPath === '/health') {
    const settings = loadSettings();
    const sites    = loadSites();
    json(res, 200, {
      status   : 'ok',
      settings,
      ai       : CONFIG.ai.enabled ? CONFIG.ai.model : 'disabled',
      retention: `${CONFIG.maxRetentionDays} days / ${CONFIG.maxItemsPerFeed} items`,
      queue    : getQueueStatus(),
      feeds    : sites.map(s => ({
        name   : s.name,
        enabled: s.enabled,
        ready  : existsSync(xmlPath(s)),
        stored : existsSync(jsonPath(s))
          ? JSON.parse(readFileSync(jsonPath(s), 'utf-8')).length : 0,
        url    : feedUrl(s),
      })),
    });
    return true;
  }

  return false;
};
