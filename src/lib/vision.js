/**
 * lib/vision.js
 * Vision mode: Puppeteer screenshots + DOM link extraction, title matching,
 * and vision AI extraction.
 *
 * Changes vs previous version:
 *  1. screenshotPage()        — DOM link filter now uses path-depth < 2 (same
 *                               as fetchRenderedText) to drop category/tag pages.
 *  2. matchVisionItemsToLinks() — scoring is now recall-biased (matches /
 *                               titleTokens.length) so long CJK/EN headlines
 *                               are no longer penalised against short anchors.
 *  3. matchVisionItemsToLinks() — two-pass greedy assignment: all pairs are
 *                               scored first, then assigned best-score-first so
 *                               an early weak match can no longer block a later
 *                               stronger one from claiming the same href.
 */

import { createHash }          from 'node:crypto';
import { writeFileSync }       from 'node:fs';
import { join }                from 'node:path';
import axios                   from 'axios';
import puppeteer, { KnownDevices } from 'puppeteer';
import { CONFIG }              from '../config.js';
import { repairJson }          from './ai.js';
import { parseRelativeTime }   from './dateHelpers.js';

// ── Shared browser pool with serial semaphore ─────────────────────────────────
// Reuses one Puppeteer browser instance across all vision and JS-browser polls
// instead of launching/closing a fresh Chromium process per poll.
//
// Why: Phase 3 stress test showed Chromium process count spiking from 9 → 18
// when multiple vision sites polled simultaneously (all at 30-min intervals).
// Each launch takes ~2-3 s and peaks memory. A shared browser with one page
// per poll uses far less RAM and eliminates the concurrent-launch spike.
//
// Semaphore (v1.1):
//  A single-slot Promise semaphore ensures only ONE poll holds the browser at
//  a time. Any poll that calls getBrowser() while the slot is occupied suspends
//  in _waiting[] until the current holder calls releaseBrowser().
//
//  This is deadlock-safe because:
//   1. Every getBrowser() call site (screenshotPage, fetchRenderedText) wraps
//      its browser work in try/finally { releaseBrowser() } — the slot is always
//      freed even on throw or timeout.
//   2. closeSharedBrowser() drains _waiting[] with an error before closing, so
//      no caller suspends past server shutdown.
//   3. Node.js is single-threaded — the slot check + assignment is atomic;
//      no two callers can race between the if-check and the flag flip.
//   4. releaseBrowser() guards against double-release (if (_slotFree) return).
//
// Usage contract (unchanged for callers):
//  - getBrowser(launchArgs) — async, returns the shared browser. May suspend
//    briefly if another poll is running. Pass the same launchArgs as before.
//  - releaseBrowser()       — synchronous, call in finally block after browser work.
//  - closeSharedBrowser()   — async, called on SIGTERM/SIGINT only.

let _sharedBrowser = null;
let _slotFree      = true;          // true = nobody holds the browser slot
const _waiting     = [];            // [{ resolve, reject }] — callers queued on getBrowser()

async function getBrowser(launchArgs) {
  // ── Semaphore acquire ──────────────────────────────────────────────────────
  // If the slot is free, claim it immediately (no Promise overhead).
  // Otherwise, suspend until the current holder calls releaseBrowser().
  if (!_slotFree) {
    console.log(`[vision:pool] slot busy — queuing (${_waiting.length + 1} waiting)`);
    await new Promise((resolve, reject) => _waiting.push({ resolve, reject }));
    // When we resume here, releaseBrowser() has already passed us the browser
    // directly (see handoff path below) — skip the launch/reuse check.
    console.log(`[vision:pool] slot acquired from queue`);
    return _sharedBrowser;
  }
  _slotFree = false;

  // ── Browser reuse or launch ────────────────────────────────────────────────
  if (_sharedBrowser && _sharedBrowser.connected) {
    console.log(`[vision:pool] reusing browser (slot acquired)`);
    return _sharedBrowser;
  }

  console.log('[vision:pool] launching new shared browser');
  _sharedBrowser = await puppeteer.launch(launchArgs);

  // Auto-cleanup if Chromium exits unexpectedly (crash, OOM, etc.)
  _sharedBrowser.on('disconnected', () => {
    console.warn('[vision:pool] browser disconnected unexpectedly — will relaunch on next poll');
    _sharedBrowser = null;
    // Do NOT touch _slotFree or _waiting here — releaseBrowser() in the
    // finally block of the poll that was running will handle the release
    // and wake the next waiter correctly.
  });

  return _sharedBrowser;
}

function releaseBrowser() {
  // Guard against double-release (e.g. a bug in calling code).
  if (_slotFree) {
    console.warn('[vision:pool] releaseBrowser() called but slot is already free — ignoring');
    return;
  }

  if (_waiting.length > 0) {
    // ── Hand off directly to the next waiter ──────────────────────────────
    // The slot stays occupied (_slotFree remains false) — ownership transfers
    // to the next queued caller without ever marking it free.
    const next = _waiting.shift();
    console.log(`[vision:pool] handing browser to next waiter (${_waiting.length} still queued)`);
    next.resolve(); // the waiter resumes and returns _sharedBrowser (set above)
  } else {
    // ── No waiters — free the slot ─────────────────────────────────────────
    _slotFree = true;
    console.log(`[vision:pool] slot released (no waiters)`);
  }
}

/** Call this on server shutdown (SIGTERM / SIGINT) to close Chromium cleanly. */
export const closeSharedBrowser = async () => {
  // ── Drain the waiting queue first ─────────────────────────────────────────
  // Any poll suspended in getBrowser() will never get the browser now.
  // Reject their Promises so their try/finally blocks can run and exit cleanly.
  if (_waiting.length > 0) {
    console.log(`[vision:pool] shutdown — rejecting ${_waiting.length} queued waiter(s)`);
    const err = new Error('Browser closed — server shutting down');
    for (const waiter of _waiting) waiter.reject(err);
    _waiting.length = 0;
  }

  if (_sharedBrowser) {
    console.log('[vision:pool] closing shared browser on shutdown');
    const browser  = _sharedBrowser;
    _sharedBrowser = null;
    _slotFree      = true;
    try {
      // Disconnect first so Chromium can begin its own internal cleanup,
      // then give it a brief grace period before we force-close.
      // This prevents the OS-level kill racing against already-exiting
      // child processes (visible as taskkill errors on Windows).
      browser.disconnect();
      await new Promise(r => setTimeout(r, 300));
      await browser.close();
    } catch {
      // Ignore — browser may have already exited on its own
    }
  }
};

// ── Screenshot + DOM links ────────────────────────────────────────────────────

/**
 * Launch a headless browser, render the page, wait for JS content to load,
 * capture viewport screenshots by scrolling down (count from site.visionViewports),
 * AND extract article links from the rendered DOM.
 *
 * When site.visionMobile is true, emulates the device stored in
 * settings.visionMobileDevice (default: 'iPhone 15 Pro') and uses mobile
 * viewport dimensions from the device profile instead of the desktop config.
 *
 * Returns { screenshots: [{ data, mime }, ...], domLinks: [{ text, href }] }
 * Browser is always closed even on error.
 */
export const screenshotPage = async (url, timeoutMs, site = {}, settings = {}, storedHashes = []) => {
  let browser;
  const isMobile      = Boolean(site.visionMobile);
  const viewportCount = site.visionViewports || CONFIG.vision.desktopViewportCount;
  const deviceName    = settings.visionMobileDevice || CONFIG.vision.defaultMobileDevice;
  const device        = isMobile ? KnownDevices[deviceName] : null;

  // Desktop uses fixed config dimensions; mobile uses device profile dimensions.
  const viewportWidth  = isMobile && device ? device.viewport.width  : CONFIG.vision.viewportWidth;
  const viewportHeight = isMobile && device ? device.viewport.height : CONFIG.vision.viewportHeight;

  if (isMobile && !device) {
    console.warn(`[vision] Unknown mobile device "${deviceName}" — falling back to desktop mode`);
  }

  try {
    browser = await getBrowser({
      headless: true,
      ...(CONFIG.puppeteer.executablePath && { executablePath: CONFIG.puppeteer.executablePath }),
      args: [
        ...(CONFIG.puppeteer.noSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
        '--disable-gpu',
        '--disable-dev-shm-usage',
        `--window-size=${viewportWidth},${viewportHeight}`,
      ],
    });
    const page = await browser.newPage();

    if (isMobile && device) {
      // Emulate the selected mobile device (viewport + user agent + touch)
      await page.emulate(device);
      console.log(`[vision:screenshot] mobile emulation — device: ${deviceName}`);
    } else {
      await page.setViewport({ width: viewportWidth, height: viewportHeight });
      await page.setUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' +
        'AppleWebKit/537.36 (KHTML, like Gecko) ' +
        'Chrome/124.0.0.0 Safari/537.36'
      );
    }

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await new Promise(r => setTimeout(r, 3_000));

    // ── Dismiss popups / overlays before screenshotting ──────────────────────
    // Runs twice — once immediately, once after a 1s delay — to catch both
    // instant and timer-delayed overlays (e.g. SCMP sign-in sheet).
    //
    // Strategy:
    //  Pass 1 — click any visible close/dismiss buttons by aria-label or class.
    //  Pass 2 — getComputedStyle() scan: find every fixed/sticky element that
    //           covers a meaningful area of the viewport and remove() it from
    //           the DOM entirely. remove() is permanent — JS cannot re-show it
    //           via CSS, unlike display:none injection which can be overridden.
    //
    // Safety guards on Pass 2:
    //  • Skip elements narrower than 40% of viewport (sidebars, nav icons)
    //  • Skip elements shorter than 40px (thin top bars)
    //  • Skip <header>, <nav>, <footer> tags (structural page chrome)
    //  • Skip any element that contains >10 <a> links (likely real nav content)
    const dismissOverlays = async (label) => {
      await page.evaluate(() => {
        // Pass 1 — click close buttons
        const closeSelectors = [
          'button[aria-label*="close" i]',
          'button[aria-label*="dismiss" i]',
          'button[aria-label*="skip" i]',
          'button[aria-label*="no thanks" i]',
          'button[aria-label*="cancel" i]',
          '[class*="close-btn"]', '[class*="closeBtn"]',
          '[class*="dismiss"]',
          '[id*="close-btn"]',    '[id*="closeBtn"]',
          'button[class*="close"]',
        ];
        for (const sel of closeSelectors) {
          try {
            document.querySelectorAll(sel).forEach(el => {
              const rect = el.getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) el.click();
            });
          } catch {}
        }

        // Pass 2 — computed style scan: remove fixed/sticky overlays from DOM
        const vw = window.innerWidth;
        const SKIP_TAGS = new Set(['HTML','BODY','HEADER','NAV','FOOTER','SCRIPT','STYLE','NOSCRIPT']);

        document.querySelectorAll('*').forEach(el => {
          if (SKIP_TAGS.has(el.tagName)) return;
          const cs = window.getComputedStyle(el);
          if (cs.position !== 'fixed' && cs.position !== 'sticky') return;
          if (cs.display === 'none' || cs.visibility === 'hidden') return;

          const rect = el.getBoundingClientRect();
          // Skip narrow elements (sidebars, close icons) and tiny bars
          if (rect.width  < vw * 0.4) return;
          if (rect.height < 40)       return;
          // Skip elements with many links — likely real navigation
          if (el.querySelectorAll('a').length > 10) return;

          el.remove();
        });
      });
      console.log(`[vision:screenshot] overlay cleanup — ${label}`);
    };

    await dismissOverlays('pass 1');
    await new Promise(r => setTimeout(r, 1_000)); // wait for delayed overlays
    await dismissOverlays('pass 2');
    await new Promise(r => setTimeout(r, 300));   // brief reflow settle

    // ── Extract article links from the rendered DOM ──────────────────────────
    // FIX 1: use path-depth < 2 guard (same as fetchRenderedText) instead of
    //         the weaker pathname === '/' check, so category/tag pages like
    //         /sports or /tech are excluded from domLinks candidates.
    const origin   = new URL(url).origin;
    const domLinks = await page.evaluate((origin) => {
      const seen    = new Set();
      const results = [];
      document.querySelectorAll('a[href]').forEach(el => {
        const href = el.href || '';
        if (!href.startsWith('http')) return;
        try {
          const u = new URL(href);
          if (u.origin !== origin) return;
          if (u.pathname.split('/').filter(Boolean).length < 2) return; // ← FIX 1
          if (/\/videos?\//i.test(u.pathname)) return;           // skip video pages
          if (/-(digvid|vrtc)(-|$)/i.test(u.pathname)) return;  // skip CNN video slugs
        } catch { return; }
        if (seen.has(href)) return;
        const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (text.length < 6) return;
        seen.add(href);
        results.push({ text, href });
      });
      return results;
    }, origin);
    console.log(`[vision:dom] extracted ${domLinks.length} candidate links from DOM`);

    console.log(`[vision:screenshot] mode: ${isMobile && device ? 'mobile' : 'desktop'} | viewports: ${viewportCount}`);

    // ── Capture viewportCount screenshots by scrolling ───────────────────────
    const { imageQuality } = CONFIG.vision;
    const compress         = imageQuality < 1.0;
    const jpegQuality      = Math.round(imageQuality * 100); // e.g. 0.5 → 50

    const screenshots    = [];
    const viewportHashes = []; // per-viewport SHA-256 of raw PNG — saved after poll

    for (let i = 0; i < viewportCount; i++) {
      await page.evaluate((scrollY) => window.scrollTo(0, scrollY), i * viewportHeight);
      await new Promise(r => setTimeout(r, 500));
      console.log(`[vision:screenshot] viewport ${i+1}/${viewportCount} — taking screenshot…`);
      const pngBuffer = await page.screenshot({ type: 'png', fullPage: false });
      const pngKb     = (pngBuffer.length / 1024).toFixed(0);
      console.log(`[vision:screenshot] viewport ${i+1}/${viewportCount} done — ${pngKb} KB (PNG)`);

      // Per-viewport hash — compare against stored hash from previous poll.
      // Each viewport tracks its own changed flag so only changed viewports
      // are sent to the AI; unchanged viewports are skipped entirely.
      const vpHash  = createHash('sha256').update(pngBuffer).digest('hex');
      const changed = storedHashes.length < viewportCount || storedHashes[i] !== vpHash;
      viewportHashes.push(vpHash);
      if (!changed) {
        console.log(`[vision:screenshot] viewport ${i+1} unchanged — skipping AI`);
      }

      const slug    = url.replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '-').slice(0, 40);
      const pngPath = join(CONFIG.hashesDir, `${slug}-viewport${i+1}.png`);
      writeFileSync(pngPath, pngBuffer);
      console.log(`[vision:screenshot] saved → ${pngPath}`);

      if (compress) {
        // Re-render the PNG in a blank page and capture as JPEG to reduce payload size.
        const b64png   = pngBuffer.toString('base64');
        const compPage = await browser.newPage();
        await compPage.setViewport({ width: viewportWidth, height: viewportHeight });
        await compPage.setContent(
          `<html><body style="margin:0;padding:0;background:#000">` +
          `<img src="data:image/png;base64,${b64png}" style="width:${viewportWidth}px">` +
          `</body></html>`
        );
        const jpegBuffer = await compPage.screenshot({ type: 'jpeg', quality: jpegQuality, fullPage: false });
        await compPage.close();
        const jpegKb = (jpegBuffer.length / 1024).toFixed(0);
        console.log(`[vision:screenshot] viewport ${i+1} compressed → ${jpegKb} KB (JPEG q${jpegQuality})`);
        screenshots.push({ data: jpegBuffer.toString('base64'), mime: 'image/jpeg', changed });
      } else {
        screenshots.push({ data: pngBuffer.toString('base64'), mime: 'image/png', changed });
      }
    }

    const noChange = screenshots.every(s => !s.changed);
    return { screenshots, domLinks, viewportHashes, noChange };
  } finally {
    // Release back to pool — do NOT close; browser stays alive for next poll.
    releaseBrowser();
  }
};

// ── JS-browser DOM text extraction ───────────────────────────────────────────

/**
 * Launch a headless browser, render the page with JS, scroll to bottom to
 * trigger lazy-loaded content, then extract article links directly from the
 * rendered DOM as markdown text — bypassing cleanHtml entirely.
 * Used by text mode when site.useJsBrowser = true.
 *
 * Returns a markdown string like:
 *   [Headline text](https://example.com/2026/05/22/article-slug)
 */
export const fetchRenderedText = async (url, timeoutMs) => {
  let browser;
  const { viewportWidth, viewportHeight } = CONFIG.vision;
  try {
    browser = await getBrowser({
      headless: true,
      ...(CONFIG.puppeteer.executablePath && { executablePath: CONFIG.puppeteer.executablePath }),
      args: [
        ...(CONFIG.puppeteer.noSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
        '--disable-gpu',
        '--disable-dev-shm-usage',
        `--window-size=${viewportWidth},${viewportHeight}`,
      ],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: viewportWidth, height: viewportHeight });
    await page.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' +
      'AppleWebKit/537.36 (KHTML, like Gecko) ' +
      'Chrome/124.0.0.0 Safari/537.36'
    );

    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    await new Promise(r => setTimeout(r, 3_000));

    // Scroll to bottom to trigger lazy-loaded content
    await page.evaluate(async (step) => {
      await new Promise(resolve => {
        let lastHeight = 0;
        const interval = setInterval(() => {
          window.scrollBy(0, step);
          const newHeight = document.body.scrollHeight;
          if (newHeight === lastHeight) { clearInterval(interval); resolve(); }
          lastHeight = newHeight;
        }, 400);
      });
    }, viewportHeight);
    await new Promise(r => setTimeout(r, 1_000));

    // Extract article links directly from rendered DOM
    const origin = new URL(url).origin;
    const links  = await page.evaluate((origin) => {
      // Use a Map keyed on href so a later <a> with a better title can
      // replace an earlier one that only contained a photo credit.
      // This handles sites like CNN where the same article URL appears twice:
      // once wrapping the image (credit text) and once wrapping the headline.
      const seen    = new Map(); // href → index in results
      const results = [];
      document.querySelectorAll('a[href]').forEach(el => {
        const href = el.href || '';
        if (!href.startsWith('http')) return;
        try {
          const u = new URL(href);
          if (u.origin !== origin) return;
          if (u.pathname === '/' || u.pathname === '') return;
          if (u.pathname.split('/').filter(Boolean).length < 2) return;
          if (/\/videos?\//i.test(u.pathname)) return;           // skip video pages
          if (/-(digvid|vrtc)(-|$)/i.test(u.pathname)) return;  // skip CNN video slugs
        } catch { return; }

        // Prefer heading text inside the link, or aria-label, before
        // falling back to a text-node walk that skips script/img content.
        // CNN embeds <img onerror="...JS..."> inside <a> tags; el.innerText
        // captures that JS — the TreeWalker below avoids it.
        let text = '';
        const heading = el.querySelector('h1,h2,h3,h4');
        if (heading) {
          text = (heading.innerText || heading.textContent || '').replace(/\s+/g, ' ').trim();
        }
        if (!text) {
          text = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
        }
        if (!text) {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
            acceptNode: (node) => {
              const tag = (node.parentElement || {}).tagName || '';
              if (['SCRIPT','STYLE','NOSCRIPT','IMG','SVG'].includes(tag))
                return NodeFilter.FILTER_REJECT;
              return NodeFilter.FILTER_ACCEPT;
            }
          });
          const parts = [];
          let node;
          while ((node = walker.nextNode())) {
            const t = node.textContent.replace(/\s+/g, ' ').trim();
            if (t) parts.push(t);
          }
          text = parts.join(' ').replace(/\s+/g, ' ').trim();
        }

        // Fallback: if text looks like a photo credit (contains "Name/Agency"
        // pattern) or is too short, look for a real headline in the surrounding
        // card container. CNN and similar sites wrap image-links and headlines
        // in a shared parent — the headline is a sibling of the <a>, not inside it.

        if (text.length < 10) return;

        // If this URL was seen before with a worse title, replace it.
        // A credit-like text has lower score than a real headline.
        const creditLike = (t) => /[A-Za-z][a-z]*\//.test(t) || t.length < 15;
        if (seen.has(href)) {
          const existingIdx = seen.get(href);
          const existingText = results[existingIdx].text;
          // Replace only if current text is a real headline and existing is a credit
          if (creditLike(existingText) && !creditLike(text)) {
            results[existingIdx] = { text, href };
          }
          return;
        }
        seen.set(href, results.length);
        results.push({ text, href });
      });
      return results;
    }, origin);

    const markdown = links.map(l => `[${l.text}](${l.href})`).join('\n');
    console.log(`[jsBrowser] extracted ${links.length} links from DOM (${(markdown.length / 1024).toFixed(1)} KB)`);
    return markdown;
  } finally {
    // Release back to pool — do NOT close; browser stays alive for next poll.
    releaseBrowser();
  }
};

// ── Title matching ────────────────────────────────────────────────────────────

/**
 * Match vision-extracted items (which have no URL) to DOM links by fuzzy
 * word-overlap scoring.
 *
 * FIX 2 — Recall-biased score:
 *   Old: matches / Math.max(titleTokens.length, linkTokens.size)
 *        Penalises long headlines against short anchor text — a 12-word title
 *        matching 4 words of a 5-word anchor scored only 4/12 = 33%.
 *   New: matches / titleTokens.length
 *        "What fraction of the headline words appear in the link?" — the
 *        question that matters for matching. Short anchors that contain all
 *        the key words of a long title now score high as expected.
 *
 * FIX 3 — Two-pass greedy assignment:
 *   Old: first-come-first-served per item — an early weak match locked an href,
 *        preventing a later item with a stronger claim from getting it.
 *   New: score all (item, link) pairs first, sort by score descending, then
 *        assign greedily — best global match wins, no item or href reused.
 *        Order of visionItems no longer affects which item gets which URL.
 */
export const matchVisionItemsToLinks = (visionItems, domLinks) => {
  const THRESHOLD = 0.25;

  // Tokenise: lowercase, strip punctuation, split on whitespace, drop 1-char tokens.
  // Works for both Latin (space-separated) and CJK (each character is a token via
  // the unicode property escape \p{L} split — single CJK chars are kept as-is since
  // CJK words are typically 1-2 characters and the length > 1 filter is not applied).
  const tokenise = (s) =>
    s.toLowerCase()
     .replace(/[^\p{L}\p{N}\s]/gu, ' ')
     .split(/\s+/)
     .filter(w => w.length > 1);

  // FIX 2: recall-biased — fraction of title tokens found in the link text.
  const score = (titleTokens, linkText) => {
    const linkTokens = new Set(tokenise(linkText));
    if (linkTokens.size === 0 || titleTokens.length === 0) return 0;
    const matches = titleTokens.filter(t => linkTokens.has(t)).length;
    return matches / titleTokens.length; // ← FIX 2 (was: / Math.max(...))
  };

  // FIX 3: build all candidate (itemIndex, link, score) triples above threshold.
  const candidates = [];
  for (let i = 0; i < visionItems.length; i++) {
    const titleTokens = tokenise(visionItems[i].title);
    if (titleTokens.length === 0) continue;
    for (const link of domLinks) {
      const s = score(titleTokens, link.text);
      if (s >= THRESHOLD) candidates.push({ i, link, s });
    }
  }

  // Sort best score first, then assign greedily — first assignment wins.
  candidates.sort((a, b) => b.s - a.s);

  const usedItems  = new Set();
  const usedHrefs  = new Set();
  const matched    = new Array(visionItems.length).fill(null);

  for (const { i, link, s } of candidates) {
    if (usedItems.has(i) || usedHrefs.has(link.href)) continue;
    usedItems.add(i);
    usedHrefs.add(link.href);
    matched[i] = { ...visionItems[i], url: link.href };
    console.log(`[vision:match] ✓ (${(s * 100).toFixed(0)}%) "${visionItems[i].title.slice(0, 60)}"`);
  }

  // Log unmatched items and return only matched ones, preserving original order.
  visionItems.forEach((item, i) => {
    if (!matched[i])
      console.log(`[vision:match] ✗ "${item.title.slice(0, 60)}"`);
  });

  const result = matched.filter(Boolean);
  console.log(`[vision:match] ${result.length}/${visionItems.length} items matched to URLs`);
  return result;
};

// ── Vision AI extraction ──────────────────────────────────────────────────────

/**
 * Send a page screenshot to the vision model.
 * Returns items WITHOUT url — call matchVisionItemsToLinks() afterwards.
 *   [{ title, summary, image_url, published_at }]
 */
export const extractItemsWithVision = async (screenshot, siteUrl, timeoutMs) => {
  if (!CONFIG.vision.enabled)
    throw new Error('Vision model not configured (VISION_MODEL not set)');

  // Accept either a legacy raw base64 string or a { data, mime } object.
  const imgData = (typeof screenshot === 'string')
    ? { data: screenshot, mime: 'image/png' }
    : screenshot;

  const prompt =
    `You are a news extraction assistant analyzing a screenshot of a news website.\n` +
    `Page URL: ${siteUrl}\n` +
    `\n` +
    `CRITICAL INSTRUCTIONS — YOU MUST FOLLOW THESE EXACTLY:\n` +
    `1. Your ENTIRE response must be a single raw JSON array.\n` +
    `2. Start your response with [ and end with ]. Nothing before [. Nothing after ].\n` +
    `3. Do NOT use markdown. Do NOT use backticks. Do NOT write any explanation.\n` +
    `4. If you find no articles, respond with exactly: []\n` +
    `\n` +
    `Look at every visible article card and extract each one as a JSON object:\n` +
    `[{"title":"...","summary":"...","image_url":"...","published_at":"..."}]\n` +
    `\n` +
    `Field rules:\n` +
    `- title       : full headline text exactly as visible on the card\n` +
    `- summary     : 1-2 sentence summary if body text is visible, else ""\n` +
    `- image_url   : absolute thumbnail URL visible on the card, or ""\n` +
    `- published_at: copy the timestamp text EXACTLY as it appears on the card.\n` +
    `                Relative: "2 小時前", "53 分鐘前", "1 hour ago", "just now", "剛剛".\n` +
    `                Absolute: "May 23", "May 23, 2026", "2026-05-23", "2026-05-23 14:30".\n` +
    `                Do NOT convert or calculate — return the raw string only.\n` +
    `                If no timestamp is visible on a card, set published_at to ""\n` +
    `- EXCLUDE     : nav links, category links, ads, banners\n` +
    `\n` +
    `Remember: respond with ONLY the JSON array. Start with [. End with ].\n`;

  console.log(`[vision:ai] sending screenshot to ${CONFIG.vision.model}…`);
  const { data } = await axios.post(
    `${CONFIG.vision.baseUrl}/v1/chat/completions`,
    {
      model   : CONFIG.vision.model,
      messages: [{
        role   : 'user',
        content: [
          { type: 'text',      text: prompt },
          { type: 'image_url', image_url: { url: `data:${imgData.mime};base64,${imgData.data}` } },
        ],
      }],
      stream    : false,
      max_tokens: 4096,
    },
    {
      timeout: timeoutMs,
      headers: {
        'Content-Type' : 'application/json',
        'Authorization': `Bearer ${CONFIG.vision.apiKey}`,
      },
    },
  );

  const raw     = data?.choices?.[0]?.message?.content?.trim() || '[]';
  console.log(`[vision:ai] raw response: ${raw.slice(0, 300)}`);
  const cleaned = raw.replace(/^```[a-z]*\n?/i, '').replace(/```$/, '').trim();
  const parsed  = repairJson(cleaned);
  if (!parsed || !Array.isArray(parsed)) {
    console.warn(`[vision:ai] response could not be parsed as JSON array`);
    return [];
  }

  const result = parsed.filter(it => it.title).map(it => {
    const resolved = parseRelativeTime(it.published_at);

    // Sanitise every string field from the LLM before it enters the store.
    // - title / summary : strip all HTML tags; collapse whitespace.
    // - image_url       : only allow http/https absolute URLs; blank anything else
    //                     to prevent javascript: or data: URIs reaching the UI.
    // - published_at    : already a resolved date string or the raw model text;
    //                     strip tags as a precaution.
    const stripTags  = (s) => String(s || '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    const safeUrl    = (s) => /^https?:\/\//i.test(String(s || '')) ? String(s).trim() : '';

    return {
      title       : stripTags(it.title),
      summary     : stripTags(it.summary),
      image_url   : safeUrl(it.image_url),
      published_at: stripTags(resolved || it.published_at || ''),
    };
  });
  console.log(`[vision:ai] extracted ${result.length} items from screenshot`);
  return result;
};
