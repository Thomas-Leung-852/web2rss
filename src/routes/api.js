/**
 * routes/api.js
 * Handles all /api/* routes and the UI root ("/").
 *
 * Exports: handleApi(req, res, urlPath, method)
 * Returns true if the request was handled, false if it should fall through.
 */

import axios                        from 'axios';
import * as cheerio                 from 'cheerio';
import { renderPage }               from '../lib/template.js';
import { WINDOW_DAYS, CONFIG }      from '../config.js';
import { loadSettings, saveSettings, KNOWN_DEVICES } from '../lib/settings.js';
import { loadSites, saveSites,
         toSlug, isValidName,
         xmlPath }                  from '../lib/sites.js';
import { getFeedStats }             from '../lib/store.js';
import { loadStore, saveStore }     from '../lib/store.js';
import { regenerateXml }            from '../lib/rss.js';
import { readErrorLog }             from '../lib/errorLog.js';
import { getQueueStatus, enqueue,
         scheduleSite, unscheduleSite,
         rebuildQueue, getNextPollTimes }  from '../lib/poller.js';
import { tryDelete, jsonPath,
         hashPath }                 from '../lib/sites.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

export const readBody = (req) => new Promise((resolve, reject) => {
  let body = '';
  req.on('data', c => body += c);
  req.on('end', () => {
    try { resolve(JSON.parse(body)); }
    catch (e) { reject(e); }
  });
  req.on('error', reject);
});

export const json = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
};

// ── Route handler ─────────────────────────────────────────────────────────────

export const handleApi = async (req, res, urlPath, method) => {

  // ── GET / (UI) ─────────────────────────────────────────────────────────────
  if (urlPath === '/' || urlPath === '/index.html') {
    const sites    = loadSites();
    const settings = loadSettings();
    const stats    = getFeedStats(sites);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderPage({ sites, settings, feedStats: stats }));
    return true;
  }

  // ── GET /error.log ─────────────────────────────────────────────────────────
  if (urlPath === '/error.log') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(readErrorLog());
    return true;
  }

  // ── GET /api/queue ─────────────────────────────────────────────────────────
  if (urlPath === '/api/queue' && method === 'GET') {
    const status = getQueueStatus();
    json(res, 200, { ...status, nextPollTimes: getNextPollTimes() });
    return true;
  }

  // ── GET /api/sites ─────────────────────────────────────────────────────────
  if (urlPath === '/api/sites' && method === 'GET') {
    json(res, 200, loadSites());
    return true;
  }

  // ── POST /api/sites/test ───────────────────────────────────────────────────
  if (urlPath === '/api/sites/test' && method === 'POST') {
    try {
      const body = await readBody(req);
      const { url } = body;
      if (!url || !url.startsWith('http'))
        return json(res, 400, { error: 'Invalid URL' }), true;

      let html;
      try {
        const r = await axios.get(url, {
          timeout: 15_000,
          headers: {
            'User-Agent'     : 'Mozilla/5.0 (compatible; newsLookup-rss-bot/1.0)',
            'Accept'         : 'text/html, */*',
            'Accept-Language': 'en,zh-TW;q=0.9,zh;q=0.8',
          },
        });
        html = typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
      } catch (err) {
        json(res, 200, { ok: false, error: `Fetch failed: ${err.message}` });
        return true;
      }

      const origin = new URL(url).origin;
      const $      = cheerio.load(html);
      $('script,style,noscript,iframe,svg,nav,header,footer,aside,form,button,' +
        '[class*="ad"],[id*="ad"],[class*="cookie"],[class*="banner"],' +
        '[class*="popup"],[class*="modal"],[class*="subscribe"]').remove();

      let articleLinks = 0;
      $('a[href]').each((_, el) => {
        const href = $(el).attr('href') || '';
        try {
          const u = new URL(href, origin);
          if (u.origin !== origin) return;
          if (u.pathname === '/' || u.pathname === '') return;
          if (u.pathname.split('/').filter(Boolean).length < 1) return;
          const text = ($(el).text() || '').replace(/\s+/g, ' ').trim();
          if (text.length < 10) return;
          articleLinks++;
        } catch {}
      });

      const isSpa = articleLinks < 5;
      json(res, 200, {
        ok: true,
        isSpa,
        articleLinks,
        htmlKb        : Math.round(html.length / 1024),
        recommendation: isSpa ? 'vision' : 'text',
      });
    } catch (err) {
      json(res, 500, { error: err.message });
    }
    return true;
  }

  // ── POST /api/sites ────────────────────────────────────────────────────────
  if (urlPath === '/api/sites' && method === 'POST') {
    try {
      const body = await readBody(req);
      const { name, url, pollIntervalMinutes = 30,
              pollNow = false, useVision = false,
              useJsBrowser = false, requireUrlDate = '',
              timezone = '', visionMobile = false } = body;

      if (!isValidName(name))
        return json(res, 400, { error: 'Invalid site name — no special characters allowed' }), true;
      if (!url || !url.startsWith('http'))
        return json(res, 400, { error: 'Invalid URL' }), true;

      const sites = loadSites();
      if (sites.find(s => toSlug(s.name) === toSlug(name)))
        return json(res, 409, { error: 'A site with this name already exists' }), true;

      const interval = Math.min(1440, Math.max(30, Number(pollIntervalMinutes) || 30));
      const isVision = Boolean(useVision);
      const isMobile = isVision ? Boolean(visionMobile) : false;
      const { desktopViewportCount, mobileViewportCount } = CONFIG.vision;
      const site = {
        name, url, pollIntervalMinutes: interval,
        enabled: true, useVision: isVision,
        useJsBrowser: isVision ? false : Boolean(useJsBrowser),
        requireUrlDate: requireUrlDate || '',
        timezone: timezone || '',
        priority: 3,
        ...(isVision && {
          visionMobile   : isMobile,
          visionViewports: isMobile ? mobileViewportCount : desktopViewportCount,
        }),
        createdAt: new Date().toISOString(),
      };
      sites.push(site);
      saveSites(sites);
      scheduleSite(site);
      if (pollNow) enqueue(site);

      json(res, 201, { ok: true, site });
    } catch (err) {
      json(res, 400, { error: err.message });
    }
    return true;
  }

  // ── PATCH /api/sites/:slug ─────────────────────────────────────────────────
  if (urlPath.startsWith('/api/sites/') && method === 'PATCH') {
    try {
      const slug  = decodeURIComponent(urlPath.replace('/api/sites/', ''));
      const body  = await readBody(req);
      const sites = loadSites();
      const idx   = sites.findIndex(s => toSlug(s.name) === slug);
      if (idx === -1) return json(res, 404, { error: 'Site not found' }), true;

      const site = sites[idx];
      if (body.url !== undefined) {
        if (!body.url.startsWith('http'))
          return json(res, 400, { error: 'Invalid URL' }), true;
        site.url = body.url;
      }
      if (body.pollIntervalMinutes !== undefined)
        site.pollIntervalMinutes = Math.min(1440, Math.max(30,
          Number(body.pollIntervalMinutes) || 30));
      if (body.enabled    !== undefined) site.enabled    = Boolean(body.enabled);
      if (body.useVision  !== undefined) site.useVision  = Boolean(body.useVision);
      if (body.useJsBrowser !== undefined)
        site.useJsBrowser = site.useVision ? false : Boolean(body.useJsBrowser);
      // Stamp visionMobile + visionViewports whenever useVision or visionMobile changes
      if (site.useVision) {
        if (body.visionMobile !== undefined) site.visionMobile = Boolean(body.visionMobile);
        const { desktopViewportCount, mobileViewportCount } = CONFIG.vision;
        site.visionViewports = site.visionMobile ? mobileViewportCount : desktopViewportCount;
      } else {
        // vision turned off — clear the fields
        delete site.visionMobile;
        delete site.visionViewports;
      }
      if (body.timezone        !== undefined) site.timezone        = body.timezone || '';
      if (body.requireUrlDate  !== undefined) site.requireUrlDate  = body.requireUrlDate || '';
      if (body.priority        !== undefined) {
        const p = Number(body.priority);
        if (Number.isInteger(p) && p >= 1 && p <= 5) {
          site.priority = p;
        }
      }

      sites[idx] = site;
      saveSites(sites);
      scheduleSite(site);
      if (body.priority !== undefined) rebuildQueue();
      if (body.pollNow) enqueue(site);
      regenerateXml(site);

      json(res, 200, { ok: true, site });
    } catch (err) {
      json(res, 400, { error: err.message });
    }
    return true;
  }

  // ── DELETE /api/sites/:slug ────────────────────────────────────────────────
  if (urlPath.startsWith('/api/sites/') && method === 'DELETE') {
    const slug  = decodeURIComponent(urlPath.replace('/api/sites/', ''));
    const sites = loadSites();
    const site  = sites.find(s => toSlug(s.name) === slug);
    if (!site) return json(res, 404, { error: 'Site not found' }), true;

    saveSites(sites.filter(s => toSlug(s.name) !== slug));
    unscheduleSite(slug);
    tryDelete(xmlPath(site));
    tryDelete(jsonPath(site));
    tryDelete(hashPath(site));

    console.log(`[sites] Deleted: ${site.name}`);
    json(res, 200, { ok: true });
    return true;
  }

  // ── POST /api/settings ─────────────────────────────────────────────────────
  if (urlPath === '/api/settings' && method === 'POST') {
    try {
      const body = await readBody(req);
      const settings = {
        publishWindow      : WINDOW_DAYS[body.publishWindow] ? body.publishWindow : '1w',
        pollIntervalMinutes: Math.min(1440, Math.max(30, Number(body.pollIntervalMinutes) || 30)),
        retryCount         : Math.min(2, Math.max(0,
          Number.isInteger(body.retryCount) ? body.retryCount : 2)),
        timeoutMinutes     : Math.min(15, Math.max(2, Number(body.timeoutMinutes) || 2)),
        visionMobileDevice : KNOWN_DEVICES.includes(body.visionMobileDevice)
                               ? body.visionMobileDevice
                               : CONFIG.vision.defaultMobileDevice,
        showFeedThumbnails : body.showFeedThumbnails !== false && body.showFeedThumbnails !== 'false',
      };
      saveSettings(settings);
      loadSites().forEach(regenerateXml);
      console.log(`[settings] Saved:`, settings);
      json(res, 200, { ok: true, settings });
    } catch (err) {
      json(res, 400, { error: err.message });
    }
    return true;
  }


  // ── GET /api/feeds/:slug/items/all ─────────────────────────────────────────
  // Returns lightweight index: guid + title + published_at only.
  // Used by the filter/dup-detection feature — avoids sending full item payload.
  if (/^\/api\/feeds\/[^/]+\/items\/all$/.test(urlPath) && method === 'GET') {
    try {
      const slug  = decodeURIComponent(urlPath.split('/')[3]);
      const sites = loadSites();
      const site  = sites.find(s => toSlug(s.name) === slug);
      if (!site) return json(res, 404, { error: 'Site not found' }), true;

      const { items: store } = loadStore(site);
      const index = store
        .sort((a, b) => {
          const ta = new Date(a.published_at || a.savedAt || 0).getTime();
          const tb = new Date(b.published_at || b.savedAt || 0).getTime();
          return tb - ta;
        })
        .map(i => ({ guid: i.guid, title: i.title || '', url: i.url || '', published_at: i.published_at || i.savedAt || '' }));

      json(res, 200, { items: index, total: index.length });
    } catch (err) {
      json(res, 500, { error: err.message });
    }
    return true;
  }

  // ── GET /api/feeds/:slug/items?page=1&limit=50 ─────────────────────────────
  if (/^\/api\/feeds\/[^/]+\/items$/.test(urlPath) && method === 'GET') {
    try {
      const slug  = decodeURIComponent(urlPath.split('/')[3]);
      const sites = loadSites();
      const site  = sites.find(s => toSlug(s.name) === slug);
      if (!site) return json(res, 404, { error: 'Site not found' }), true;

      const parsedUrl = new URL('http://x' + req.url);
      const page      = Math.max(1, parseInt(parsedUrl.searchParams.get('page')  || '1',  10));
      const limit     = Math.min(200, Math.max(1, parseInt(parsedUrl.searchParams.get('limit') || '50', 10)));

      const { items: store } = loadStore(site);
      const sorted = [...store].sort((a, b) => {
        const ta = new Date(a.published_at || a.savedAt || 0).getTime();
        const tb = new Date(b.published_at || b.savedAt || 0).getTime();
        return tb - ta;
      });

      const total      = sorted.length;
      const totalPages = Math.max(1, Math.ceil(total / limit));
      const safePage   = Math.min(page, totalPages);
      const items      = sorted.slice((safePage - 1) * limit, safePage * limit);

      json(res, 200, { items, page: safePage, totalPages, total });
    } catch (err) {
      json(res, 500, { error: err.message });
    }
    return true;
  }

  // ── PATCH /api/feeds/:slug/items/:guid ─────────────────────────────────────
  if (/^\/api\/feeds\/[^/]+\/items\/[^/]+$/.test(urlPath) && method === 'PATCH') {
    try {
      const parts = urlPath.split('/');           // ['','api','feeds',slug,'items',guid]
      const slug  = decodeURIComponent(parts[3]);
      const guid  = decodeURIComponent(parts[5]);

      const sites = loadSites();
      const site  = sites.find(s => toSlug(s.name) === slug);
      if (!site) return json(res, 404, { error: 'Site not found' }), true;

      const body = await readBody(req);
      if (!body.published_at || isNaN(new Date(body.published_at).getTime()))
        return json(res, 400, { error: 'Invalid published_at value' }), true;

      const { items: store } = loadStore(site);
      const idx   = store.findIndex(item => item.guid === guid);
      if (idx === -1) return json(res, 404, { error: 'Item not found' }), true;

      store[idx].published_at = new Date(body.published_at).toISOString();
      saveStore(site, store);
      regenerateXml(site);

      json(res, 200, { ok: true, item: store[idx] });
    } catch (err) {
      json(res, 400, { error: err.message });
    }
    return true;
  }

  // ── DELETE /api/feeds/:slug/items/:guid ────────────────────────────────────
  if (/^\/api\/feeds\/[^/]+\/items\/[^/]+$/.test(urlPath) && method === 'DELETE') {
    try {
      const parts   = urlPath.split('/');
      const slug    = decodeURIComponent(parts[3]);
      const guid    = decodeURIComponent(parts[5]);

      const sites = loadSites();
      const site  = sites.find(s => toSlug(s.name) === slug);
      if (!site) return json(res, 404, { error: 'Site not found' }), true;

      const { items: store } = loadStore(site);
      const updated = store.filter(item => item.guid !== guid);
      if (updated.length === store.length)
        return json(res, 404, { error: 'Item not found' }), true;

      saveStore(site, updated);
      regenerateXml(site);

      json(res, 200, { ok: true });
    } catch (err) {
      json(res, 500, { error: err.message });
    }
    return true;
  }

  return false; // not handled — let feeds router try
};
