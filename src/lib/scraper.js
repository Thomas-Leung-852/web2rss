/**
 * lib/scraper.js
 * Zero-AI article scraper for the text path.
 *
 * Works on both static HTML (string from axios) and rendered markdown-link
 * strings (from fetchRenderedText / jsBrowser). Extracts article links,
 * titles, images, and published dates entirely from the DOM — no AI calls.
 *
 * Exported API:
 *   scrapeArticleLinks(input, baseUrl) → [{ title, url, image_url, published_at }]
 *
 * Two input modes (auto-detected):
 *   1. Raw HTML string  → parsed with cheerio
 *   2. Markdown string  → lines of [text](href) from fetchRenderedText
 */

import * as cheerio from 'cheerio';
import { canonicalUrl } from './sites.js';

// ── Date patterns ─────────────────────────────────────────────────────────────

/**
 * Per-format regexes for requireUrlDate dropdown.
 * Keys match the values stored in site.requireUrlDate.
 *
 *   false / 'false' / ''  → feature off
 *   'YYYY/MM/DD'          → /2026/05/23/  (zero-padded, e.g. CNN, BBC)
 *   'YYYY/M/D'            → /2026/5/5/    (non-padded, e.g. Al Jazeera)
 *   'YYYY/MM'             → /2026/05/
 *   'YYYY'                → /2026/
 *   'DD-Mon-YYYY'         → /23-may-2026/ (case-insensitive)
 *   'any'                 → any of the above
 */
const URL_DATE_PATTERNS = {
  'YYYY/MM/DD' : /\/20\d{2}\/(?:0[1-9]|1[0-2])\/(?:0[1-9]|[12]\d|3[01])\//,
  'YYYY/M/D'   : /\/20\d{2}\/(?:[1-9]|1[0-2])\/(?:[1-9]|[12]\d|3[01])\//,
  'YYYY/MM'    : /\/20\d{2}\/(?:0[1-9]|1[0-2])\//,
  'YYYY'       : /\/20\d{2}\//,
  'DD-Mon-YYYY': /\/(?:0[1-9]|[12]\d|3[01])-(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)-20\d{2}\//i,
};

// 'any' combines all patterns into one test
const URL_DATE_ANY_RE = new RegExp(
  Object.values(URL_DATE_PATTERNS).map(r => r.source).join('|'), 'i'
);

/**
 * Returns true when `href` contains a date segment matching the chosen format.
 * @param {string} href
 * @param {string|boolean} format  — value of site.requireUrlDate
 */
const matchesUrlDateFormat = (href, format) => {
  if (!format || format === 'false') return false;
  if (format === 'any') return URL_DATE_ANY_RE.test(href);
  const re = URL_DATE_PATTERNS[format];
  return re ? re.test(href) : URL_DATE_ANY_RE.test(href);
};

// Legacy broad match — used internally when requireUrlDate is OFF
// (to award depth-1 URLs a date-bonus pass, same behaviour as before)
const URL_DATE_RE = URL_DATE_ANY_RE;

// Matches visible date text: "2026-05-23", "May 23 2026", "23/05/2026", 2026年05月23日, etc.
const TEXT_DATE_RE =
  /\b(20\d{2})[.\-/](0[1-9]|1[0-2])[.\-/](0[1-9]|[12]\d|3[01])\b|\b(0[1-9]|[12]\d|3[01])[.\-/](0[1-9]|1[0-2])[.\-/](20\d{2})\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+20\d{2}\b|\b\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+20\d{2}\b|20\d{2}年\d{1,2}月\d{1,2}日/i;

// Relative time strings common in Chinese/HK news
const RELATIVE_TIME_RE =
  /(\d+)\s*(?:分鐘|分钟|小時|小时|hours?|minutes?|mins?)\s*(?:前|ago)/i;

// ── URL article-detection heuristic ──────────────────────────────────────────

/**
 * Gate 1: is this URL likely an article?
 * Pass if: path depth ≥ 2  OR  URL contains a date pattern segment.
 * Reject obvious non-articles: category roots, tag pages, author pages, etc.
 */
const SKIP_PATH_RE = /^\/(tag|tags|author|authors|category|categories|topic|topics|search|login|signup|subscribe|newsletter|about|contact|page|video|videos)\b/i;

// CNN video URLs always contain a /video/ segment anywhere in the path
// (e.g. /2026/05/23/business/video/slug) — catch those too.
const VIDEO_PATH_SEGMENT_RE = /\/videos?\//i;

// CNN appends -digvid or -vrtc suffixes to video slugs.
const VIDEO_SLUG_SUFFIX_RE = /-(digvid|vrtc)(-|$)/i;

const isArticleUrl = (href, origin, requireUrlDate = false) => {
  try {
    const u = new URL(href);
    if (u.origin !== origin) return false;
    const path = u.pathname;
    if (path === '/' || path === '') return false;
    if (SKIP_PATH_RE.test(path)) return false;
    if (VIDEO_PATH_SEGMENT_RE.test(path)) return false;
    if (VIDEO_SLUG_SUFFIX_RE.test(path)) return false;
    // When requireUrlDate is set, reject any URL not matching the chosen date format
    if (requireUrlDate && requireUrlDate !== 'false')
      return matchesUrlDateFormat(href, requireUrlDate);
    const depth = path.split('/').filter(Boolean).length;
    if (depth >= 2) return true;
    if (URL_DATE_RE.test(href)) return true;
    return false;
  } catch {
    return false;
  }
};

// ── Cheerio helpers ───────────────────────────────────────────────────────────

/**
 * Walk up to `maxLevels` ancestor elements from `el` looking for a date signal.
 * Checks in order:
 *   1. <time datetime="..."> attribute
 *   2. Text content matching TEXT_DATE_RE or RELATIVE_TIME_RE
 * Returns ISO string or raw matched string, or '' if nothing found.
 */
const findDateNear = ($, el, maxLevels = 4) => {
  let node = $(el);
  for (let i = 0; i < maxLevels; i++) {
    node = node.parent();
    if (!node || !node.length) break;

    // Check <time datetime> anywhere inside this ancestor
    const timeEl = node.find('time[datetime]').first();
    if (timeEl.length) {
      const dt = timeEl.attr('datetime') || '';
      if (dt) return dt;
    }

    // Check text of the container for date patterns
    const text = node.clone().children('a,h1,h2,h3,h4,h5,script,style').remove().end().text();
    const relMatch = text.match(RELATIVE_TIME_RE);
    if (relMatch) return relMatch[0].trim();
    const absMatch = text.match(TEXT_DATE_RE);
    if (absMatch) return absMatch[0].trim();
  }
  return '';
};

/**
 * Find the best thumbnail image near a link element.
 * Looks within the closest ancestor that looks like a card (has ≥ 2 children).
 */
const findImageNear = ($, el) => {
  let node = $(el);
  for (let i = 0; i < 5; i++) {
    node = node.parent();
    if (!node || !node.length) break;
    if (node.children().length >= 2) {
      const img = node.find('img[src]').first();
      if (img.length) {
        const src = img.attr('src') || img.attr('data-src') || img.attr('data-lazy-src') || '';
        if (src && !src.startsWith('data:') && !/icon|logo|pixel|spacer|blank/i.test(src))
          return src;
      }
      break; // found card boundary, stop
    }
  }
  return '';
};

/**
 * Resolve a possibly-relative URL against the page origin.
 */
const resolveUrl = (href, origin) => {
  if (!href) return '';
  if (href.startsWith('http')) return href;
  if (href.startsWith('//')) return 'https:' + href;
  if (href.startsWith('/')) return origin + href;
  return '';
};

// ── Title quality scoring ─────────────────────────────────────────────────────

/**
 * Score a title by how human-readable / headline-like it is.
 * Higher = better.  Returns 0 for photographer/wire credits so they are
 * always discarded when a real headline exists for the same URL.
 *
 * Examples that score 0:
 *   "Nathan Howard/Getty Images"
 *   "Gabby Jones/Bloomberg/Getty Images"
 *   "Dave Ruff/CNN"
 *   "Spencer Platt/Getty Images"
 *   "• Live Updates Aubrey Gemignani/NASA/Getty Images"
 *   "AFP"  /  "Reuters"
 *
 * Examples that score 10:
 *   "Consumer sentiment rises for the first time in three months"
 *   "銅鑼灣的士泊馬路中間阻路 司機遭拍醒涉藥駕被捕 警另發告票"
 */
const titleQualityScore = (title) => {
  if (!title || !title.trim()) return 0;
  const t = title.trim();
  // Photographer / wire credit: contains a slash after a name-like token
  // Covers: "Firstname Lastname/Agency", "• Live Updates Person/Agency", etc.
  if (/[A-Za-z][a-z]*\//.test(t)) return 0;
  // Pure agency names
  if (/^(AFP|Reuters|AP Photo|Getty Images|Bloomberg|Shutterstock|EPA|PA Media|CNN)$/i.test(t)) return 0;
  // Very short (≤ 3 words) — likely a label, not a headline
  if (t.replace(/^[•·\-–—]\s*/, '').split(/\s+/).length <= 3) return 1;
  return 10;
};

// ── Mode 1: HTML scraper (static sites) ──────────────────────────────────────

const scrapeHtml = (html, baseUrl, requireUrlDate = false) => {
  const origin = new URL(baseUrl).origin;
  const $      = cheerio.load(html);

  // Remove obvious noise nodes first
  $('script,style,noscript,iframe,nav,header,footer,aside,form,' +
    '[class*="nav"],[class*="menu"],[class*="footer"],[class*="header"],' +
    '[class*="ad"],[id*="ad"],[class*="cookie"],[class*="banner"],' +
    '[class*="popup"],[class*="modal"],[class*="subscribe"]').remove();

  const seen      = new Set();
  const bestByUrl = new Map(); // canonical → best { title, url, image_url, published_at }

  $('a[href]').each((_, el) => {
    const rawHref = $(el).attr('href') || '';
    const href    = resolveUrl(rawHref, origin);
    if (!href) return;
    if (!isArticleUrl(href, origin, requireUrlDate)) return;

    const canonical = canonicalUrl(href);

    // Title: link text, or nearest heading inside the link, or closest h1–h3 ancestor
    let title = $(el).text().replace(/\s+/g, ' ').trim();
    if (title.length < 6) {
      const heading = $(el).find('h1,h2,h3').first();
      title = heading.length ? heading.text().replace(/\s+/g, ' ').trim() : '';
    }
    if (title.length < 6) {
      const ancestor = $(el).closest('h1,h2,h3');
      title = ancestor.length ? ancestor.text().replace(/\s+/g, ' ').trim() : '';
    }
    if (title.length < 6) return; // skip links with no readable title

    // Discard photographer / wire credits entirely — no URL is worth keeping
    // if the only candidate title is a credit line (score = 0).
    // If a better title already exists for this URL, keep it.
    const score = titleQualityScore(title);
    const prev  = bestByUrl.get(canonical);
    if (prev) {
      // Already have an entry: only replace if this title scores higher
      if (score <= titleQualityScore(prev.title)) return;
    } else {
      // First time seeing this URL: skip early only if title is score-0
      // so we still allow a later anchor on the same URL to provide a better title
      if (score === 0) {
        // Mark as seen-but-bad so we don't emit it unless something better comes along
        if (!seen.has(canonical)) seen.add(canonical);
      }
    }

    const published_at = findDateNear($, el);
    const image_url    = resolveUrl(findImageNear($, el), origin);

    bestByUrl.set(canonical, { title, url: canonical, image_url, published_at });
    seen.add(canonical);
  });

  // Emit only items whose final (best) title has a quality score > 0
  const results = [...bestByUrl.values()].filter(item => titleQualityScore(item.title) > 0);

  console.log(`[scraper:html] extracted ${results.length} article links from ${baseUrl}`);
  return results;
};

// ── Mode 2: Markdown link scraper (jsBrowser output) ─────────────────────────

/**
 * fetchRenderedText() returns lines like:
 *   [Headline text](https://site.com/2026/05/23/slug)
 *
 * No DOM available — article detection relies on URL patterns only.
 * Date is extracted from the URL itself (most JS-rendered news sites embed it).
 */
const scrapeMarkdown = (markdown, baseUrl, requireUrlDate = false) => {
  const origin  = new URL(baseUrl).origin;
  const seen    = new Set();
  const results = [];
  const lineRe  = /^\[(.+?)\]\((https?:\/\/[^)]+)\)$/;

  for (const line of markdown.split('\n')) {
    const m = line.trim().match(lineRe);
    if (!m) continue;
    const [, text, href] = m;
    if (!isArticleUrl(href, origin, requireUrlDate)) continue;

    const canonical = canonicalUrl(href);
    if (seen.has(canonical)) continue; // was: return — that exited the entire function!
    seen.add(canonical);

    const title = text.replace(/\s+/g, ' ').trim();
    if (title.length < 6) continue;
    if (titleQualityScore(title) === 0) continue; // discard photographer/wire credits

    // Extract date from URL segments if present (try zero-padded then non-padded)
    const urlDateMatch =
      href.match(/\/(20\d{2})\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])/) ||
      href.match(/\/(20\d{2})\/([1-9]|1[0-2])\/([1-9]|[12]\d|3[01])/);
    const published_at = urlDateMatch
      ? `${urlDateMatch[1]}-${urlDateMatch[2]}-${urlDateMatch[3]}`
      : '';

    results.push({ title, url: canonical, image_url: '', published_at });
  }

  console.log(`[scraper:markdown] extracted ${results.length} article links from ${baseUrl}`);
  return results;
};

// ── Lead-image extraction (S1-2) ─────────────────────────────────────────────

/**
 * Extract one lead image URL from an article page's HTML.
 *
 * Strategy (S1-1):
 *   1. <meta property="og:image"> — most reliable; explicitly set by publishers
 *   2. <meta name="twitter:image"> — common fallback
 *   3. First <img> inside <article>, <main>, or [class*="article"] — body image
 *   4. First <img> anywhere in <body> that is not an icon/logo/pixel
 *
 * Returns an absolute URL string, or '' if nothing found.
 *
 * @param {string} html     Raw HTML of the article page
 * @param {string} baseUrl  Article page URL (used to resolve relative paths)
 */
export const extractLeadImage = (html, baseUrl) => {
  try {
    const origin = new URL(baseUrl).origin;
    const $      = cheerio.load(html);

    // 1. og:image
    const og = $('meta[property="og:image"]').attr('content') || '';
    if (og) return resolveUrl(og.trim(), origin);

    // 2. twitter:image
    const tw = $('meta[name="twitter:image"]').attr('content') || '';
    if (tw) return resolveUrl(tw.trim(), origin);

    // 3. First meaningful <img> inside article body containers
    const bodySelectors = ['article', 'main', '[class*="article-body"]', '[class*="post-body"]', '[class*="story-body"]'];
    for (const sel of bodySelectors) {
      const img = $(sel).find('img[src]').filter((_, el) => {
        const src = $(el).attr('src') || '';
        return src && !src.startsWith('data:') && !/icon|logo|pixel|spacer|blank|sprite/i.test(src);
      }).first();
      if (img.length) {
        const src = img.attr('src') || img.attr('data-src') || img.attr('data-lazy-src') || '';
        if (src) return resolveUrl(src.trim(), origin);
      }
    }

    // 4. First meaningful <img> anywhere in body
    const fallback = $('body img[src]').filter((_, el) => {
      const src = $(el).attr('src') || '';
      return src && !src.startsWith('data:') && !/icon|logo|pixel|spacer|blank|sprite/i.test(src);
    }).first();
    if (fallback.length) {
      const src = fallback.attr('src') || fallback.attr('data-src') || '';
      if (src) return resolveUrl(src.trim(), origin);
    }

    return '';
  } catch {
    return '';
  }
};

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Auto-detects input mode and returns scraped article items.
 *
 * @param {string} input          Raw HTML string, or markdown from fetchRenderedText
 * @param {string} baseUrl        The page URL (used for origin checks and relative resolution)
 * @param {string|boolean} requireUrlDate  Format key (e.g. 'YYYY/MM/DD', 'YYYY/M/D', 'any')
 *                                        or false/'' to disable. When set, only URLs whose
 *                                        path contains a matching date segment are accepted.
 * @returns {{ title, url, image_url, published_at }[]}
 */
export const scrapeArticleLinks = (input, baseUrl, requireUrlDate = false) => {
  // Markdown mode: fetchRenderedText output starts with '[' lines, no '<' tags
  const isMarkdown = input.trimStart().startsWith('[') && !input.includes('<html');
  return isMarkdown
    ? scrapeMarkdown(input, baseUrl, requireUrlDate)
    : scrapeHtml(input, baseUrl, requireUrlDate);
};
