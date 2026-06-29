/**
 * lib/poller.js
 * Single-site poll, sequential queue, per-site interval timers.
 *
 * Changes vs previous version:
 *  TEXT PATH — extractItemsWithAI() replaced with scrapeArticleLinks().
 *  No AI calls for link/title extraction. Zero timeouts. Instant scraping.
 *  applyIgnoreList() (content-type classifier) is retained — it's a single
 *  cheap call and filters videos/podcasts/etc from the feed.
 *  DATE FILTER — filterTodayOnly() removed from both paths. All articles are
 *  added regardless of publish date; GUID deduplication prevents re-adding
 *  articles already in the store.
 */

import { createHash }            from 'node:crypto';
import axios                     from 'axios';
import { loadSettings }          from './settings.js';
import { loadSites }             from './sites.js';
import { toSlug, canonicalUrl,
         makeGuid, readPageHash,
         savePageHash,
         readViewportHashes,
         saveViewportHashes }   from './sites.js';
import { loadStore, saveStore }  from './store.js';
import { regenerateXml }         from './rss.js';
import { logError }              from './errorLog.js';
import { PRIORITY_DEFAULT }      from '../config.js';
import { applyIgnoreList }       from './ai.js';
import { scrapeArticleLinks,
         extractLeadImage }       from './scraper.js';
import { screenshotPage,
         extractItemsWithVision,
         matchVisionItemsToLinks,
         fetchRenderedText }     from './vision.js';

const hashStr = (s) => createHash('sha256').update(s).digest('hex');

// ── SSRF guard ────────────────────────────────────────────────────────────────
// Blocks requests to private/loopback/link-local IP ranges and non-HTTP schemes.
// Applied before every outbound fetch: site page polls and article image fetches.
//
// Blocked ranges:
//   Loopback        127.0.0.0/8
//   Private A       10.0.0.0/8
//   Private B       172.16.0.0/12
//   Private C       192.168.0.0/16
//   Link-local      169.254.0.0/16  ← AWS/GCP/Azure metadata endpoint
//   IPv6 loopback   ::1
//   IPv6 link-local fe80::/10

const PRIVATE_IP_RE = /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|0\.|::1$|fe80:)/i;

const assertSafeUrl = (rawUrl) => {
  let parsed;
  try { parsed = new URL(rawUrl); } catch {
    throw new Error(`SSRF block: invalid URL — ${rawUrl}`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error(`SSRF block: disallowed scheme "${parsed.protocol}" in ${rawUrl}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_IP_RE.test(host)) {
    throw new Error(`SSRF block: private/reserved host "${host}" in ${rawUrl}`);
  }
  // Reject bare 'localhost' regardless of case
  if (host === 'localhost') {
    throw new Error(`SSRF block: localhost disallowed in ${rawUrl}`);
  }
};

/**
 * Score a title by how human-readable it is. Higher = better.
 * Photographer / wire credits (e.g. "Nathan Howard/Getty Images",
 * "Gabby Jones/Bloomberg/Getty Images") score 0 and will always lose
 * to a real headline when two items share the same canonical URL.
 */
const titleQualityScore = (title) => {
  if (!title || !title.trim()) return 0;
  const t = title.trim();
  // Photographer / wire credit: "Firstname Lastname/Agency"
  if (/^[A-Z][a-z]+ [A-Z][a-z]+\//.test(t)) return 0;
  // Pure agency name
  if (/^(AFP|Reuters|AP Photo|Getty Images|Bloomberg|Shutterstock|EPA|PA Media)$/i.test(t)) return 0;
  // Very short — likely a label, not a headline
  if (t.split(/\s+/).length <= 3) return 1;
  // Looks like a real sentence / question / headline
  return 10;
};

/**
 * Fetch an article page and extract its lead image URL (S1-2 / S1-3).
 * Returns an absolute URL string or '' on any failure.
 * Intentionally lightweight — no retries, short timeout (10 s).
 */
const fetchLeadImage = async (articleUrl) => {
  try {
    assertSafeUrl(articleUrl);
    const res = await axios.get(articleUrl, {
      timeout: 10_000,
      headers: {
        'User-Agent'     : 'Mozilla/5.0 (compatible; newsLookup-rss-bot/1.0)',
        'Accept'         : 'text/html, */*',
        'Accept-Language': 'en,zh-TW;q=0.9,zh;q=0.8',
      },
      maxRedirects: 5,
    });
    const html = typeof res.data === 'string' ? res.data : '';
    return html ? extractLeadImage(html, articleUrl) : '';
  } catch {
    return '';
  }
};

// ── Queue state (module-level — single instance) ──────────────────────────────

const queue          = [];
let   queueRunning   = false;
let   queueCurrent   = null;

/** Last error message per slug — cleared on next successful poll */
export const siteErrors = new Map();

export const getQueueStatus = () => ({
  running     : queueRunning,
  current     : queueCurrent,
  pending     : queue.length,
  pendingNames: queue.map(q => q.site.name),
});

// ── Single-site poll ──────────────────────────────────────────────────────────

export const pollSite = async (site) => {
  const settings    = loadSettings();
  const timeoutMs   = settings.timeoutMinutes * 60_000;

  if (site.useVision) {
    // ── VISION PATH ───────────────────────────────────────────────────────────
    console.log(`[poll:vision] ${site.name} — rendering ${site.url}`);
    assertSafeUrl(site.url);

    // Load per-viewport hashes from previous poll for early-abort comparison.
    const storedHashes = readViewportHashes(site);

    let screenshots, domLinks, viewportHashes, noChange;
    try {
      ({ screenshots, domLinks, viewportHashes, noChange } =
        await screenshotPage(site.url, timeoutMs, site, settings, storedHashes));
    } catch (err) {
      throw new Error(`Screenshot failed: ${err.message}`);
    }

    // Per-viewport hash match — all viewports identical to previous poll
    if (noChange) {
      console.log(`[poll:vision] ${site.name} — no change (viewport hash match).`);
      return;
    }

    // Fallback combined hash check (handles legacy single-hash .txt files)
    const pageHash = hashStr(screenshots.map(s => s.data).join(''));
    if (pageHash === readPageHash(site)) {
      console.log(`[poll:vision] ${site.name} — no change.`);
      return;
    }

    const allVisionItems = [];
    for (let i = 0; i < screenshots.length; i++) {
      if (!screenshots[i].changed) {
        console.log(`[poll:vision] ${site.name} — viewport ${i+1}/${screenshots.length} unchanged — skipped`);
        continue;
      }
      console.log(`[poll:vision] ${site.name} — processing viewport ${i+1}/${screenshots.length}`);
      const items = await extractItemsWithVision(screenshots[i], site.url, timeoutMs);
      console.log(`[poll:vision] ${site.name} — viewport ${i+1} returned ${items.length} item(s)`);
      if (items.length > 0) console.log(`[poll:vision] sample:`, JSON.stringify(items[0]));
      allVisionItems.push(...items);
    }

    console.log(`[poll:vision] ${site.name} — total vision items: ${allVisionItems.length}`);
    if (allVisionItems.length === 0) { savePageHash(site, pageHash); saveViewportHashes(site, viewportHashes); return; }

    const rawItems = matchVisionItemsToLinks(allVisionItems, domLinks);
    console.log(`[poll:vision] ${site.name} — after URL match: ${rawItems.length} item(s)`);
    if (rawItems.length === 0) {
      console.log(`[poll:vision] ${site.name} — 0 items matched to URLs.`);
      savePageHash(site, pageHash);
      saveViewportHashes(site, viewportHashes);
      return;
    }

    // Within-batch dedup: multiple scraped items may share the same canonical URL
    // (e.g. article card + photographer credit, or UTM-variant links).
    // Keep only the most human-readable title per canonical URL.
    const bestByUrl = new Map();
    for (const item of rawItems) {
      const key  = canonicalUrl(item.url);
      const prev = bestByUrl.get(key);
      if (!prev || titleQualityScore(item.title) > titleQualityScore(prev.title)) {
        bestByUrl.set(key, item);
      }
    }
    const dedupedRaw = [...bestByUrl.values()];
    console.log(`[poll:vision] ${site.name} — after url dedup: ${dedupedRaw.length} item(s)`);

    // Pre-filter against guidSet before the AI call — items already in the store
    // have already been classified; re-sending them to the AI on every poll is
    // redundant and wastes AI call cost proportional to store size.
    const { items: stored, guidSet } = loadStore(site);
    const genuinelyNew = dedupedRaw.filter(item => !guidSet.has(makeGuid(canonicalUrl(item.url))));
    console.log(`[poll:vision] ${site.name} — ${genuinelyNew.length} new (not yet in store) — sending to AI`);
    if (genuinelyNew.length === 0) { savePageHash(site, pageHash); saveViewportHashes(site, viewportHashes); return; }

    const allowed = await applyIgnoreList(genuinelyNew, timeoutMs);
    console.log(`[poll:vision] ${site.name} — after ignore filter: ${allowed.length} item(s)`);
    if (allowed.length === 0) { savePageHash(site, pageHash); saveViewportHashes(site, viewportHashes); return; }

    const now = new Date().toISOString();
    let added = 0;
    for (const item of allowed) {
      const canonical = canonicalUrl(item.url);
      const guid      = makeGuid(canonical);
      if (guidSet.has(guid)) continue;
      // S1-4: fetch lead image from article page (more reliable than vision AI inference)
      const image_url = await fetchLeadImage(canonical);
      stored.push({
        guid,
        title       : item.title,
        summary     : item.summary      || '',
        image_url,
        url         : canonical,
        content_type: item.content_type || 'article',
        published_at: item.published_at || '',
        savedAt     : now,
      });
      guidSet.add(guid);
      added++;
    }
    if (added === 0) { savePageHash(site, pageHash); saveViewportHashes(site, viewportHashes); return; }
    saveStore(site, stored);
    savePageHash(site, pageHash);
    saveViewportHashes(site, viewportHashes);
    regenerateXml(site);
    console.log(`[poll:vision] ${site.name} — +${added} new items.`);

  } else {
    // ── TEXT PATH — zero AI extraction ───────────────────────────────────────
    // Fetch: axios for static sites, Puppeteer for useJsBrowser sites.
    // Scrape: pure DOM/regex — no chunking, no AI calls, no timeouts on extraction.
    console.log(`[poll] ${site.name} — fetching ${site.url}${site.useJsBrowser ? ' (JS browser)' : ''}`);
    let pageText;
    try {
      if (site.useJsBrowser) {
        assertSafeUrl(site.url);
        // fetchRenderedText returns markdown: [title](href) lines
        pageText = await fetchRenderedText(site.url, timeoutMs);
      } else {
        assertSafeUrl(site.url);
        const res = await axios.get(site.url, {
          timeout: timeoutMs,
          headers: {
            'User-Agent'     : 'Mozilla/5.0 (compatible; newsLookup-rss-bot/1.0)',
            'Accept'         : 'text/html, */*',
            'Accept-Language': 'en,zh-TW;q=0.9,zh;q=0.8',
          },
        });
        // Pass raw HTML to scrapeArticleLinks — no cleanHtml preprocessing needed
        pageText = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);
      }
    } catch (err) {
      throw new Error(`Fetch failed: ${err.message}`);
    }

    const pageHash = hashStr(pageText);
    if (pageHash === readPageHash(site)) {
      console.log(`[poll] ${site.name} — no change.`);
      return;
    }

    // scrapeArticleLinks auto-detects HTML vs markdown input — no AI, instant
    const rawItems = scrapeArticleLinks(pageText, site.url, !!site.requireUrlDate);
    if (rawItems.length === 0) {
      console.log(`[poll] ${site.name} — scraper found 0 article links.`);
      savePageHash(site, pageHash);
      return;
    }
    console.log(`[poll] ${site.name} — scraped ${rawItems.length} candidates`);

    // Within-batch dedup: multiple scraped items may share the same canonical URL
    // (e.g. article card + photographer credit, or UTM-variant links).
    // Keep only the most human-readable title per canonical URL.
    const bestByUrl = new Map();
    for (const item of rawItems) {
      const key  = canonicalUrl(item.url);
      const prev = bestByUrl.get(key);
      if (!prev || titleQualityScore(item.title) > titleQualityScore(prev.title)) {
        bestByUrl.set(key, item);
      }
    }
    const dedupedRaw = [...bestByUrl.values()];
    console.log(`[poll] ${site.name} — after url dedup: ${dedupedRaw.length} item(s)`);

    // Pre-filter against guidSet before the AI call — items already in the store
    // have already been classified; re-sending them to the AI on every poll is
    // redundant and wastes AI call cost proportional to store size.
    const { items: stored, guidSet } = loadStore(site);
    const genuinelyNew = dedupedRaw.filter(item => !guidSet.has(makeGuid(canonicalUrl(item.url))));
    console.log(`[poll] ${site.name} — ${genuinelyNew.length} new (not yet in store) — sending to AI`);
    if (genuinelyNew.length === 0) { savePageHash(site, pageHash); return; }

    // applyIgnoreList: single AI call for content-type filtering (video/podcast/etc).
    // Only runs on genuinely new items — already-stored items skip the AI entirely.
    const allowed = await applyIgnoreList(genuinelyNew, timeoutMs);
    if (allowed.length === 0) { savePageHash(site, pageHash); return; }

    const now = new Date().toISOString();
    let added = 0;
    for (const item of allowed) {
      const canonical = canonicalUrl(item.url);
      const guid      = makeGuid(canonical);
      if (guidSet.has(guid)) continue;
      // S1-3: fetch lead image — use scraper result if already found, else fetch article page
      const image_url = item.image_url || await fetchLeadImage(canonical);
      stored.push({
        guid,
        title       : item.title,
        summary     : item.summary      || '',
        image_url,
        url         : canonical,
        content_type: item.content_type || 'article',
        published_at: item.published_at || '',
        savedAt     : now,
      });
      guidSet.add(guid);
      added++;
    }
    if (added === 0) { savePageHash(site, pageHash); return; }
    saveStore(site, stored);
    savePageHash(site, pageHash);
    regenerateXml(site);
    console.log(`[poll] ${site.name} — +${added} new | ${loadStore(site).items.length} in store.`);
  }
};

// ── Sequential queue ──────────────────────────────────────────────────────────

export const enqueue = (site) => {
  if (queue.some(q => toSlug(q.site.name) === toSlug(site.name))) return;
  queue.push({ site });
  queue.sort((a, b) => (a.site.priority || PRIORITY_DEFAULT) - (b.site.priority || PRIORITY_DEFAULT));
  console.log(`[queue] Enqueued: ${site.name} (${queue.length} pending)`);
  if (!queueRunning) drainQueue();
};

/** Re-sort the pending queue by priority — call after a priority change.
 *  Safe to call while a poll is running — only affects waiting items. */
export const rebuildQueue = () => {
  // Refresh site objects in the queue from disk so priority changes made via
  // PATCH /api/sites/:slug are reflected before sorting. Without this, the
  // queue entries hold a stale snapshot from the previous loadSites() call
  // and the re-sort has no effect.
  const latest = loadSites();
  for (const entry of queue) {
    const updated = latest.find(s => toSlug(s.name) === toSlug(entry.site.name));
    if (updated) entry.site = updated;
  }
  queue.sort((a, b) => (a.site.priority || PRIORITY_DEFAULT) - (b.site.priority || PRIORITY_DEFAULT));
  console.log(`[queue] Rebuilt queue order (${queue.length} pending)`);
};

export const drainQueue = async () => {
  if (queueRunning || queue.length === 0) return;
  queueRunning = true;

  while (queue.length > 0) {
    const { site } = queue.shift();
    if (!site.enabled) continue;

    queueCurrent = site.name;
    const { retryCount } = loadSettings();
    let lastErr = null;
    let success = false;

    for (let attempt = 0; attempt <= retryCount; attempt++) {
      if (attempt > 0) {
        console.log(`[queue] ${site.name} — retry ${attempt}/${retryCount}`);
        await new Promise(r => setTimeout(r, 3_000));
      }
      try {
        await pollSite(site);
        success = true;
        siteErrors.delete(toSlug(site.name));
        break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!success && lastErr) {
      logError(site.name, lastErr.message);
      siteErrors.set(toSlug(site.name), lastErr.message);
    }
    queueCurrent = null;
  }

  queueRunning = false;
};

// ── Per-site interval timers ──────────────────────────────────────────────────

const siteTimers   = new Map();
const nextPollTimes = new Map(); // slug → ISO timestamp of next scheduled poll

export const getNextPollTimes = () => Object.fromEntries(nextPollTimes);

export const scheduleSite = (site) => {
  const slug = toSlug(site.name);
  if (siteTimers.has(slug)) clearInterval(siteTimers.get(slug));
  if (!site.enabled) { nextPollTimes.delete(slug); return; }
  const intervalMs = site.pollIntervalMinutes * 60_000;
  nextPollTimes.set(slug, new Date(Date.now() + intervalMs).toISOString());
  const id = setInterval(() => {
    nextPollTimes.set(slug, new Date(Date.now() + intervalMs).toISOString());
    enqueue(site);
  }, intervalMs);
  siteTimers.set(slug, id);
};

export const unscheduleSite = (slug) => {
  if (siteTimers.has(slug)) {
    clearInterval(siteTimers.get(slug));
    siteTimers.delete(slug);
  }
  nextPollTimes.delete(slug);
};

/** Remove a site from the pending queue if it is waiting.
 *  Safe to call while a poll is running — only affects queued (not current) items.
 *  Does NOT affect the currently-running poll if this site is already being polled. */
export const dequeue = (slug) => {
  const before = queue.length;
  const idx    = queue.findIndex(q => toSlug(q.site.name) === slug);
  if (idx !== -1) {
    queue.splice(idx, 1);
    console.log(`[queue] Dequeued: ${slug} (${before} → ${queue.length} pending)`);
  }
};

export const rescheduleAll = () => {
  const sites = loadSites();
  siteTimers.forEach((id) => clearInterval(id));
  siteTimers.clear();
  nextPollTimes.clear();
  sites.forEach(scheduleSite);
  console.log(`[scheduler] Scheduled ${sites.filter(s => s.enabled).length} active site(s).`);
};
