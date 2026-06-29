# Performance Guide

This document covers measured performance ceilings, hardware requirements, known
behaviours under load, configuration tips, and the v1.1 performance improvement
roadmap for web-to-rss.

All benchmarks were run on Windows 11 (AMD Ryzen 9 7940HS, 32 GB RAM, NVMe SSD).

All benchmark figures are based on real load tests run on **11 June 2026** using Node.js v22.14.0.

---

## Test summary

Four phases of testing were completed for v1.0.0:

| Phase | What was tested | Result |
|---|---|---|
| 1 — Baseline profiling | Per-operation timing at real feed size | ✓ Pass |
| 2 — File-size stress | Scale behaviour up to 5,000 items per feed | ✓ Pass |
| 3 — 10-site concurrency | 10 sites (6 vision, 4 text) for 30 minutes | ✓ Pass |
| 4 — HTTP endpoint stress | 207,443 requests across 3 concurrency stages | ✓ Pass |

---

## Measured performance ceilings

### Per-operation timing (single feed, hk01-tier)

| Operation | At 207 items | At 5,000 items | Scale factor |
|---|---|---|---|
| `loadStore()` — parse JSON from disk | 0.87 ms | 12.8 ms | ×14.7 |
| `saveStore()` — stringify + write | 32 ms | 38.6 ms | ×1.2 |
| `regenerateXml()` — rebuild XML | 2.6 ms | 66.6 ms | ×4.9 |
| `/items/all` index map | 0.2 ms | 0.05 ms | — |

All operations remain well within acceptable thresholds at maximum item count.
`regenerateXml()` has the steepest growth curve (×4.9) and should be monitored
if item caps are raised significantly above 5,000.

### File sizes at steady state (per feed, after pruning cap)

| Site tier | JSON | XML | Est. articles/day |
|---|---|---|---|
| Low (e.g. CNN Tech) | ~1.8 MB | ~2.4 MB | ~25 |
| Medium (e.g. SCMP Tech) | ~2.5 MB | ~3.4 MB | ~35 |
| High (e.g. HK01) | ~3.3 MB | ~3.9 MB | ~200 |

Total disk for 10 mixed sites at steady state: **~185 MB**.

### 10-site concurrency (30-minute soak, 6 vision + 4 text)

| Metric | Measured | Notes |
|---|---|---|
| RSS memory (steady state) | 23 MB | After two GC cycles |
| RSS memory (peak, cold start) | 52 MB | First 3 minutes only |
| Event-loop lag (average) | 0.18 ms | Effectively zero |
| Event-loop lag (maximum) | 3.83 ms | Single GC pause at 20 min |
| Chromium processes (steady) | 9 | Stable throughout |
| Chromium processes (spike) | 18 | 2 brief spikes, self-resolved in <30s |
| New errors in 30 minutes | 0 | — |

### HTTP endpoint throughput (concurrent RSS readers)

| Concurrent readers | Throughput | Median response | P99 response | Errors |
|---|---|---|---|---|
| 10 | 592 req/s | 13.6 ms | 34.9 ms | 0 |
| 50 | 1,074 req/s | 39.5 ms | 169.7 ms | 0 |
| 100 | 637 req/s | 128.0 ms | 269.0 ms | 0 |

The server does not drop requests even at 100 concurrent readers. Throughput peaks
at 50 concurrent (~1,074 req/s) then the server queues requests gracefully.
For context, a typical RSS reader polls every 15–60 minutes — 100 simultaneous
readers is a very heavy scenario for personal or small-team use.

---

## Performance improvement roadmap (v1.1)

| Status | Priority | Item | Area |
|---|---|---|---|
| ✅ Done | Critical | Serial vision queue — Promise semaphore in `lib/vision.js`. All deadlock scenarios checked and handled. | Vision |
| ❌ Closed | High | `applyIgnoreList()` cache — redundant; both poll paths already gate behind a no-change hash check before reaching this function. | AI |
| 🔲 On Hold | High | Per-site configurable viewport count — UX decision pending (single-value slider vs min–max range slider). | Vision |
| ✅ Done | High | Prune orphan `hashes/<slug>-viewport*.png` and `hashes/<slug>.txt` on site delete / disable / vision toggle-off. Queue entry also removed. See detail below. | Ops |
| ✅ Done | High | Verify `drainQueue()` re-sorts on live priority change via `PATCH /api/sites/:slug`. | Queue |
| ✅ Done | High | **O10** — guidSet pre-filter before `applyIgnoreList()` — items already in store skip AI classification entirely; url dedup also moved before AI call. At steady state reduces AI items from all scraped to only genuinely new (e.g. 50 scraped → 4 new → AI on 4 only). | AI |
| ✅ Done | High | **O11** — Regex pre-filter in `applyIgnoreList()` — skip AI call when all titles match obvious patterns (video, podcast, etc). | AI |
| ✅ Done | High | `fetchRenderedText()` dedup fix — `seen` changed from `Set` to `Map`; when a URL appears twice in DOM (image-link first, headline-link second), the real headline replaces the photo credit. Fixes missing articles on CNN and any site with card-based layouts. | Vision |
| ✅ Done | Medium | **O14** — Per-viewport hash skip — each screenshot carries a `changed` flag; only changed viewports sent to vision AI; unchanged viewports skipped entirely. Saves up to 87% AI calls on stable sites. | Vision |
| ⬜ Open | Medium | Debounce `regenerateXml()` to one call per poll cycle — steepest growth curve (×4.9 at 5,000 items). | File I/O |
| 📝 Noted | Low | `handleStatic()` async reads + content-hash `Cache-Control` for `app.js` / `app.css`. | HTTP |
| ⬜ Open | Medium | Reuse Puppeteer `Page` object across viewport scrolls within one `screenshotPage()` call. | Vision |
| ✅ Done | Medium | `error.log` size cap — trimmed to `CONFIG.errorLogMaxLines` (default 500, override via `ERROR_LOG_MAX_LINES` in `.env`) on every write; oldest entries discarded first; file stays bounded regardless of deployment length. | Ops |
| 📝 Noted | Low | `ETag` / `Last-Modified` on `/feeds/<slug>.xml` responses — saves re-download when feed unchanged. | HTTP |
| 📝 Noted | Low | Hoist `scrapeArticleLinks()` noise-path `RegExp` patterns to module-level constants. | Scraper |
| 📝 Noted | Low | Cap HTML input to first 512 KB before `cheerio.load()`. | Scraper |
| 📝 Noted | Low | Startup jitter (0–30 s) on each site's first poll to smooth cold-start CPU spike. | Queue |

### Detail: Prune orphan screenshots and hash files

**Files affected:**
- `hashes/<url-slug>-viewport*.png` — one PNG per viewport, written by `screenshotPage()` in `lib/vision.js`
- `hashes/<name-slug>.txt` — page hash written by `savePageHash()` in `lib/sites.js`

**Trigger points (all handled in `routes/api.js`):**

| Trigger | PNGs | `.txt` | Dequeue |
|---|---|---|---|
| `DELETE /api/sites/:slug` | ✅ | ✅ | ✅ |
| `PATCH` — `enabled: false` | ✅ | ✅ | ✅ |
| `PATCH` — `useVision: false` | ✅ | ✅ | — |

**Key implementation notes:**
- PNG prefix is URL-derived (mirrors `vision.js` line 261): `url.replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/gi, '-').slice(0, 40)` — NOT the site name slug
- Race guard: if the site is currently polling, PNG prune is deferred 5 s via `setTimeout`
- `EBUSY` on Windows (file handle still open) retries the specific file after 2 s
- `dequeue(slug)` added to `lib/poller.js` as a new export — splices the site out of the pending queue array immediately

---

## Hardware requirements

### Text-mode only

| Spec | Minimum | Recommended |
|---|---|---|
| RAM | 512 MB | 2 GB |
| CPU | 2 cores | 4 cores |
| Disk | 1 GB free | 5 GB free |
| Node.js | v18+ | v22+ |

RSS memory for 10 text-mode sites at steady state is under 50 MB.

### Mixed mode (up to 40% vision sites)

| Spec | Minimum | Recommended |
|---|---|---|
| RAM | 4 GB | 8 GB |
| CPU | 4 cores | 6 cores |
| Disk | 5 GB free | 20 GB free |
| Node.js | v22+ | v22+ |
| GPU | Not required | Discrete GPU with ≥4 GB VRAM |

Puppeteer (headless Chromium) uses ~500 MB–1 GB per concurrent browser instance.
With the shared browser pool, only one instance is kept alive at a time.

### Vision-heavy (>50% vision sites)

| Spec | Minimum | Recommended |
|---|---|---|
| RAM | 8 GB | 16 GB |
| CPU | 6 cores | 8+ cores |
| GPU | iGPU (slow) | Discrete GPU ≥6 GB VRAM |

Without a discrete GPU, Ollama vision models (e.g. `qwen2.5vl:7b`) run on CPU
and inference takes 15–60 seconds per screenshot instead of 2–5 seconds on GPU.
This is functional but significantly slows each vision poll cycle.


---

## Known behaviours

### Chromium process spikes at poll alignment

When multiple vision-mode sites share the same `pollIntervalMinutes`, polls may
fire simultaneously causing a brief Chromium process spike (~2× for 30 s).
**Resolved in v1.1** via a Promise semaphore in `lib/vision.js` — only one poll
holds the browser slot at a time. Interval staggering is no longer required but
remains good practice:

```json
{ "name": "Site A", "pollIntervalMinutes": 28, "useVision": true }
{ "name": "Site B", "pollIntervalMinutes": 30, "useVision": true }
{ "name": "Site C", "pollIntervalMinutes": 32, "useVision": true }
{ "name": "Site D", "pollIntervalMinutes": 34, "useVision": true }
```

### Memory GC drops

Node.js RSS memory may drop noticeably mid-run (e.g. from ~42 MB to ~23 MB) as
the garbage collector reclaims memory between poll cycles. This is normal and
healthy — it is not a crash or data loss event.

### Response time at high concurrency

At 100+ simultaneous RSS reader connections, median response time rises to ~128 ms
and P99 to ~269 ms. This is queuing behaviour — the server never drops requests.
For personal use (2–10 clients), response times stay under 15 ms.

---

## Configuration tips

**Stagger poll intervals** across vision sites to prevent simultaneous Chromium launches:
use values like 27, 30, 33, 36 minutes rather than all 30.

**Set `publishWindow`** to a value shorter than your longest poll interval to keep
XML feeds lean. The default `1w` (one week) is appropriate for most use cases.

**Reduce `visionViewports`** for high-volume sites. 3 viewports per poll is a good
balance between coverage and speed. Increasing to 5+ significantly extends poll time
on CPU-only vision inference.

**Keep `pollIntervalMinutes` ≥ 15** for public sites. Polling more frequently than
every 15 minutes provides diminishing returns for most news sites and increases the
risk of your IP being rate-limited or blocked by the target site's infrastructure.


---

## Responsible use

This tool polls publicly accessible websites. Please:

- Keep poll intervals reasonable (≥ 15 minutes for active sites, ≥ 60 minutes for
  lower-traffic sites).
- Do not run stress tests against public sites — repeated automated bursts of
  requests may trigger their DDoS protection and result in your IP being blocked.
- Respect `robots.txt` and the terms of service of sites you monitor.
- This tool is intended for personal RSS feed aggregation, not bulk scraping.

---

*Last updated: June 2026 — v1.0.0 Phase 1–4 load test results (Windows 11, Ryzen 9 7940HS, 32 GB RAM, NVMe SSD); v1.1 improvement roadmap added.*

---

## Session handover — v1.1 (June 2026)

### What was completed this session

| # | Item | Files changed |
|---|---|---|
| O7 | Promise semaphore in `getBrowser`/`releaseBrowser` — serial vision queue, all deadlock scenarios handled | `lib/vision.js` |
| O8 | Orphan file cleanup on site delete/disable/vision toggle-off — URL-derived PNG prefix, race guard, EBUSY retry | `routes/api.js` |
| O9 | `dequeue(slug)` — removes site from pending queue immediately on delete or disable | `lib/poller.js` |
| O10 | guidSet pre-filter before `applyIgnoreList()` — already-stored items skip AI entirely; url dedup moved before AI call | `lib/poller.js` |
| O11 | Regex pre-filter in `applyIgnoreList()` — obvious non-articles (Watch:, Podcast:, Gallery: etc) skip AI | `lib/ai.js` |
| O12 | `fetchRenderedText()` dedup fix — `seen` Set→Map; headline replaces photo credit for same URL | `lib/vision.js` |
| O13 | `error.log` size cap — trimmed to `CONFIG.errorLogMaxLines` (default 500) on every write | `lib/errorLog.js`, `config.js` |
| O14 | Per-viewport hash skip — only changed viewports sent to vision AI; `changed` flag per screenshot | `lib/vision.js`, `lib/poller.js`, `lib/sites.js` |
| — | Priority constants — `PRIORITY_DEFAULT/MIN/MAX` extracted from `config.js`; magic number `3` removed | `config.js`, `lib/poller.js`, `lib/sites.js`, `routes/api.js` |
| — | `rebuildQueue()` refresh — site objects updated from disk before sort so live priority changes take effect | `lib/poller.js` |
| — | Polling card dim — site card dims + pulse animation during poll; blocks edit/delete/disable race | `public/js/app.js`, `public/css/app.css`, `public/partials/_sites-tab.eta` |
| — | `formatMinutes` ReferenceError fix — inline `<script>` removed from `_settings-tab.eta` | `public/partials/_settings-tab.eta`, `public/js/app.js` |
| — | Feed Items Editor search overhaul — all matches shown across all pages; thumbnails in search results; pagination hidden during search | `public/js/feed-items-editor.js`, `routes/api.js` |
| — | Feed Items Editor search bar — clear `×` button; `Aa` case-sensitive toggle; 2-char minimum | `public/js/feed-items-editor.js`, `public/css/feed-items-editor.css`, `public/partials/_feed-items-modal.eta` |
| — | Feed Items Editor dup detection fix — `fieNormaliseTitle` preserved CJK characters (was stripping all non-ASCII); URL-based dup detection added alongside title-based | `public/js/feed-items-editor.js` |

### Remaining open items

| Priority | Item |
|---|---|
| ⬜ Medium | Debounce `regenerateXml()` — one rebuild per poll cycle (×4.9 growth curve) |
| ⬜ Medium | Reuse Puppeteer `Page` object across viewport scrolls within one `screenshotPage()` call |
| 🔲 On Hold | Per-site configurable viewport count — UX decision pending (single-value vs min–max range slider) |

### Files delivered (v1.1 outputs)

`lib/vision.js`, `lib/poller.js`, `lib/sites.js`, `lib/ai.js`, `lib/errorLog.js`,
`routes/api.js`, `config.js`, `public/js/app.js`, `public/js/feed-items-editor.js`,
`public/css/app.css`, `public/css/feed-items-editor.css`,
`public/partials/_sites-tab.eta`, `public/partials/_feed-items-modal.eta`,
`public/partials/_settings-tab.eta`
