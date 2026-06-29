# web-to-rss — Project Map

> **Purpose:** Web scraper that converts any news website into an RSS feed,
> for sites that do **not** provide their own RSS.
> Designed to plug into [newsLookup Gen2](https://github.com/Thomas-Leung-852/newsLookup-Gen2)
> as a custom feed source.
>
> **Important:** This app is for sites WITHOUT RSS.
> Sites that already publish RSS (or have a RSSHub/Google News equivalent)
> should be added directly to newsLookup — not here.
>
> **Platforms:** Windows 11 · Ubuntu Linux (x86_64) · Raspberry Pi OS (aarch64)

---

## Repository Structure

```
web-to-rss/
│
├── server.js                  Entry point — HTTP server, boot sequence, route wiring, graceful SIGTERM/SIGINT shutdown (closes shared Chromium browser); exports withSecurity() helper (security headers applied to all responses); handleStatic() with path traversal guard (resolve + PUBLIC_DIR check)
├── config.js                  All env vars + tuneable constants (CONFIG, WINDOW_DAYS); Chromium auto-detect; puppeteer.noSandbox gate (PUPPETEER_NO_SANDBOX env var or auto ARM64)
├── package.json               ES module config + dependencies (type: "module")
│
├── lib/                       Pure logic — no HTTP, no template rendering
│   ├── scraper.js             Zero-AI DOM scraper: scrapeArticleLinks() — HTML and markdown modes; extractLeadImage() — og:image / twitter:image / body img extraction
│   ├── ai.js                  AI helpers: cleanHtml (strips script/style/noscript content + javascript:/data: URIs from href/src before prompt), aiPost, repairJson, extractItemsWithAI (with LLM output sanitisation + prompt injection framing), applyIgnoreList (with sanitiseForPrompt input guard)
│   ├── vision.js              Vision mode: screenshotPage (accepts storedHashes[], returns {screenshots, domLinks, viewportHashes, noChange} — each screenshot carries changed:bool for per-viewport AI skip), fetchRenderedText (seen Set→Map for headline-beats-credit dedup), matchVisionItemsToLinks, extractItemsWithVision (with LLM output sanitisation — stripTags/safeUrl on all fields); shared Puppeteer browser pool with Promise semaphore (getBrowser / releaseBrowser / closeSharedBrowser) — single-slot serial queue prevents concurrent Chromium launches; all deadlock scenarios handled (try/finally at call sites, shutdown drain, double-release guard); --no-sandbox gated on CONFIG.puppeteer.noSandbox
│   ├── poller.js              Poll pipeline: pollSite, enqueue, dequeue, drainQueue, scheduleSite, rescheduleAll, rebuildQueue (refreshes site objects from loadSites() before sort — fixes live priority change), getNextPollTimes; assertSafeUrl() SSRF guard applied at all 4 fetch points; O10: guidSet pre-filter before applyIgnoreList(); O14: passes storedHashes to screenshotPage(), handles noChange signal, skips AI for unchanged viewports
│   ├── sites.js               Site store: loadSites (priority sort + migration for requireUrlDate, priority, visionMobile, visionViewports), saveSites, toSlug, canonicalUrl, makeGuid, file paths
│   ├── settings.js            App settings: loadSettings, saveSettings, KNOWN_DEVICES (Puppeteer device list for UI dropdown); showFeedThumbnails flag
│   ├── store.js               Sidecar JSON: loadStore, saveStore (with pruning), getFeedStats
│   ├── rss.js                 RSS builder: buildRssXml (escXml() applied to all user/LLM-derived string fields; verified), regenerateXml
│   ├── template.js            Eta wrapper: renderPage({ sites, settings, feedStats }); passes it.esc, it.toSlug, it.timezones, it.windowLabels, it.knownDevices
│   ├── dateHelpers.js         calcDateTime, parseRelativeTime (extended date formats), parsePublishedAt, filterTodayOnly (exists but not called in poll pipeline)
│   └── errorLog.js            logError, readErrorLog
│
├── routes/                    HTTP handlers — thin, delegate all logic to lib/
│   ├── api.js                 All /api/* routes + UI root /. Exports readBody, json (applies withSecurity headers). In-memory rate limiter (rateLimit/clientIp/tooManyRequests) guards all write/expensive routes. isValidSlug / isValidGuid format validators on all slug/guid URL params. Feed item routes: GET /items, GET /items/all, PATCH /items/:guid, DELETE /items/:guid. pruneViewportScreenshots() cleans hashes/<url-slug>-viewport*.png and hashes/<name-slug>.txt on site delete / disable / vision toggle-off; race guard defers prune 5 s if poll in progress; dequeue() called to remove site from pending queue
│   └── feeds.js               /feeds/*.xml · /feeds index · /health; withSecurity() applied to all responses
│
├── public/
│   ├── index.eta              Eta shell — <html>, <head>, partial includes, boot <script> (window.DEFAULT_POLL_INTERVAL, window.SHOW_FEED_THUMBNAILS)
│   ├── css/
│   │   ├── app.css                 All shared UI styles — pure CSS, no Eta expressions; .site-card.polling — dimmed + accent border pulse animation while site is being polled
│   │   └── feed-items-editor.css  Styles scoped to the Feed Items Editor overlay
│   ├── js/
│   │   ├── app.js                  All shared client-side JS — pure static, reads window.DEFAULT_POLL_INTERVAL; nameToSlug() helper; refreshQueueStatus() applies .polling class to currently-polled site card (dims card, blocks all interactions via pointer-events:none)
│   │   └── feed-items-editor.js   Feed Items Editor: open/close, paginated list, keyword search, dup detection, inline date edit, delete, thumbnail display with per-session toggle
│   └── partials/
│       ├── _sites-tab.eta          Sites tab — renders site cards with priority badges, filter dropdown, next poll time; pollIntervalMinutes guarded with parseInt before onclick/badge output; data-slug attribute on .site-card div for client-side polling state detection
│       ├── _settings-tab.eta       Settings tab — renders settings form
│       ├── _modal.eta              Add/Edit modal + confirm dialog + toast
│       ├── _feed-items-modal.eta   Feed Items Editor overlay — bottom sheet panel, filter bar, item list, pagination
│       └── _about-tab.eta          About tab — static partial; app name, version (APP_VERSION constant), description, developer credit, GitHub and portfolio links
│
├── setup-linux.sh             Interactive setup for Linux PC (x86_64) and Raspberry Pi 5 (aarch64); creates feeds/ and hashes/ with chmod 700; appends PUPPETEER_NO_SANDBOX=true to .env on ARM64
├── setup-windows.ps1          Interactive setup for Windows 11
├── uninstall-linux.sh         Removes service, runtime files, and optionally npm/Ollama packages
├── uninstall-windows.ps1      Removes runtime files and optionally npm/Ollama packages
│
├── app_setting.json.template  Default app settings — copied to app_setting.json by setup script
├── sites.json.template        Demo sites (CNN Tech, SCMP Tech, HK01) — copied to sites.json by setup script
├── PERFORMANCE.md             Measured performance ceilings, hardware minimum requirements, known behaviours, configuration tips
│
│   ── Runtime files (auto-created by setup script or server) ──
│
├── .env                       Environment variables — created by setup script (gitignored)
├── app_setting.json           Live-reloadable settings — copied from template by setup script (gitignored)
├── sites.json                 Managed site list — copied from template by setup script (gitignored)
├── error.log                  Poll error log, most-recent-first — created by server on first error (gitignored)
│
├── feeds/                     Created by setup script
│   ├── <slug>.json            Sidecar JSON — history store (source of truth)
│   └── <slug>.xml             RSS XML — publish only, regenerated from JSON
│
└── hashes/                    Created by setup script
    ├── <slug>.txt             SHA-256 of last fetched page/screenshot (change detection)
    └── <slug>-viewportN.png   Last screenshot per viewport (vision mode only, overwritten each poll)
```

---

## Quick Start

### Prerequisites

| Tool | Minimum version |
|---|---|
| Node.js | v22 |
| Ollama | v0.24.0 |

### Setup

**Windows 11**
```powershell
cd src
.\setup-windows.ps1
```

**Linux PC (Ubuntu x86_64) / Raspberry Pi 5 (aarch64)**
```bash
cd src
bash setup-linux.sh
```

The setup script will:
1. Check Node.js and Ollama versions
2. Ask Cloud or Local AI mode (and prompt for API key if Cloud)
3. Ask for server port (default: 4000)
4. Write `.env`
5. Run `npm install`
6. Create `feeds/` and `hashes/` directories
7. Copy `sites.json.template` → `sites.json` and `app_setting.json.template` → `app_setting.json`
8. Pull Ollama models
9. **Linux only:** offer to install system Chromium (ARM64/RPi), set up Ollama systemd service, and set up a `web2rss` systemd service for auto-start on boot

After setup:
```
UI:     http://localhost:4000/
Feeds:  http://localhost:4000/feeds
Health: http://localhost:4000/health
```

**Windows — start manually:**
```powershell
npm start
```

**Linux — if systemd service was set up:**
```bash
sudo systemctl start web2rss
sudo systemctl status web2rss
journalctl -u web2rss -f    # live logs
```

**Linux — start manually without service:**
```bash
npm start
```

---

## Environment Variables (`.env`)

Written by the setup script. Edit manually to change models or port after setup.

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `4000` | HTTP server port |
| `AI_API_KEY` | Vision/classify only | — | Ollama Cloud key or `ollama` for local. Only needed if using vision mode or content-type filtering |
| `AI_MODEL` | No | `gpt-oss:20b` | Classification model — used only by `applyIgnoreList()` |
| `AI_BASE_URL` | No | `http://localhost:11434` | API base URL for text model |
| `AI_VISION_API_KEY` | Vision only | `ollama` | API key for vision model |
| `VISION_MODEL` | Vision only | — | Vision model name (e.g. `qwen2.5vl:7b`). Must support image input. If unset, vision mode is disabled |
| `AI_VISION_BASE_URL` | Vision only | `http://localhost:11434` | API base URL for vision model |
| `VISION_IMAGE_QUALITY` | Vision only | `0.5` | Screenshot JPEG quality, range `0.4`–`0.99`. `1.0` = skip compression, send PNG. Silently clamped |
| `TZ` | Recommended | system default | Server fallback timezone — affects `calcDateTime()`. Per-site timezone overrides this for `filterTodayOnly()` |
| `PUPPETEER_NO_SANDBOX` | No | auto on ARM64 | Set `true` to pass `--no-sandbox` to Chromium (required on RPi; weakens isolation elsewhere). Auto-enabled on ARM64 by `setup-linux.sh` |
| `CORS_ALLOWED_ORIGINS` | No | unset | Comma-separated origin allowlist for LAN exposure (e.g. `http://192.168.1.50`). Unset = no CORS header (safe default for localhost) |

### Default models selected by setup script

| Platform | Text model (local) | Text model (cloud) | Vision model |
|---|---|---|---|
| Linux PC (x86_64) | `gpt-oss:20b` | `gpt-oss:120b-cloud` | `qwen2.5vl:7b` |
| Raspberry Pi 5 (aarch64) | `deepseek-r1:1.5b` | `gpt-oss:120b-cloud` | `qwen2.5vl:3b` |
| Windows 11 | `gpt-oss:20b` | `gpt-oss:120b-cloud` | `qwen2.5vl:7b` |

---

## Architecture — Data Flow

### Text mode pipeline (default)
```
axios.get(site.url)                    ← lib/poller.js
  — OR —
fetchRenderedText(site.url)            ← lib/vision.js  (when site.useJsBrowser = true)
  Puppeteer renders page, scrolls to bottom, returns [title](href) markdown lines
        │
        ▼
scrapeArticleLinks(pageText, url, requireUrlDate)   ← lib/scraper.js  [NO AI — instant]
  Auto-detects HTML vs markdown input
  Article link detection (both modes):
    - Skip noise paths: /tag/, /author/, /category/, /search/, /subscribe/, etc.
    - Skip video paths: /video/, /videos/ segments; CNN -digvid/-vrtc slug suffixes
    - HTML mode: pass if path depth ≥ 2 OR URL contains date segment (/2026/05/23/)
    - When requireUrlDate is set: ONLY pass URLs matching the chosen date format
  HTML mode extras:
    - Extracts title from: link text → heading child → closest h1–h3 ancestor
    - Extracts date from: <time datetime> → nearby text regex → relative time string
    - Extracts image from: nearest <img> in card container
  Markdown mode extras:
    - Extracts date directly from URL segments (/2026/05/23/)
  returns: [{ title, url, image_url, published_at }]
        │
        ▼
applyIgnoreList()                      ← lib/ai.js  [AI call — text model, single call]
  drops: video, podcast, audio, gallery, slideshow, live-blog
        │
        ▼  (continues to shared path below)
Note: filterTodayOnly() exists in lib/dateHelpers.js but is NOT called in the poll pipeline.
All articles are added regardless of publish date; GUID deduplication prevents re-adding.
```

### Vision mode pipeline (per-site opt-in, for JS-rendered / SPA sites)
```
screenshotPage(url)                    ← lib/vision.js
  Puppeteer headless Chrome
  waitUntil: domcontentloaded + 3s settle
  page.evaluate() → domLinks [{ text, href }]
    - path depth < 2 filtered out (drops category/tag pages)
    - /video/ path segment filtered out
    - CNN -digvid/-vrtc slug suffixes filtered out
  Scrolls viewportHeight px × viewportCount times, captures JPEG screenshot per viewport
  Returns { screenshots: [{ data: base64, ... }], domLinks }
        │
        ▼
extractItemsWithVision(screenshot, url)  ← lib/vision.js  [AI call — vision model, per viewport]
  Sends base64 screenshot to vision model
  Returns [{ title, summary, url, image_url, published_at, content_type }]
        │
        ▼
matchVisionItemsToLinks(visionItems, domLinks)  ← lib/vision.js
  Two-pass greedy token-overlap match — assigns best DOM href to each vision title
  Recall-biased scoring (matches / titleTokens.length) — prevents long CJK headlines
    from being penalised against short anchor text
        │
        ▼
applyIgnoreList()                      ← lib/ai.js  [AI call — text model]
        │
        ▼  (shared path)
```

### Shared path (both modes)
```
loadStore(site)                        ← lib/store.js
  Reads feeds/<slug>.json — returns { items, guidSet }
        │
        ▼
Dedup by GUID (SHA-256(canonicalUrl).slice(0,32))
  New items appended to stored list
        │
        ▼
saveStore(site, items)                 ← lib/store.js
  Prunes items older than maxRetentionDays (365) or over maxItemsPerFeed (5000)
  Writes feeds/<slug>.json
        │
        ▼
savePageHash(site, hash)               ← lib/sites.js
  Writes hashes/<slug>.txt (SHA-256 of raw page/screenshot data)
        │
        ▼
regenerateXml(site)                    ← lib/rss.js
  Filters JSON store to publishWindow date range
  Sorts newest-first
  Writes feeds/<slug>.xml
```

---

## Dependencies

| Package | Version | Purpose |
|---|---|---|
| `axios` | ^1.7.0 | HTTP client — page fetch + AI API calls |
| `cheerio` | ^1.0.0 | HTML parsing in `scraper.js` and SPA detection |
| `puppeteer` | ^24.15.0 | Headless browser for JS browser + vision mode |
| `eta` | ^4.6.0 | Template engine — renders `public/index.eta` |
| `dotenv` | ^16.0.0 | Loads `.env` into `process.env` at startup |
| `ollama` | >=0.5.18 | Ollama JS SDK |

Node.js built-ins: `node:crypto`, `node:http`, `node:fs`, `node:path`

---

## Raspberry Pi — ARM64 Notes

Puppeteer's bundled Chrome is x86_64 only and cannot run on ARM64. Vision mode and JS browser mode require system Chromium.

`config.js` auto-detects the correct binary path:
- `/usr/bin/chromium-browser` — older Raspberry Pi OS
- `/usr/bin/chromium` — newer Ubuntu/Debian

The setup script (`setup-linux.sh`) offers to install system Chromium and the `fonts-noto-cjk` package (required for correct Chinese/Japanese/Korean rendering in screenshots).

The setup script also offers to create a `web2rss` systemd service for auto-start on boot, and creates an `ollama` systemd service if one does not already exist.

**Vision mode RAM requirement:** Vision mode on RPi requires at least 12 GB RAM. The setup script will abort with an error if the device has less than 12 GB (bypass with `-R` flag for testing).

```bash
bash setup-linux.sh          # normal
bash setup-linux.sh -R       # bypass RAM check (testing)
bash setup-linux.sh -L       # force Linux PC mode (testing on ARM hardware)
```

---

## HTTP API

### UI & Utility

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Renders the management UI |
| `GET` | `/error.log` | Returns the raw error log as plain text |
| `GET` | `/health` | JSON health check — settings, AI status, queue state, feed list |

### Sites

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/sites` | List all sites |
| `POST` | `/api/sites` | Add a site |
| `PATCH` | `/api/sites/:slug` | Update a site |
| `DELETE` | `/api/sites/:slug` | Delete a site and its feed/hash files |
| `POST` | `/api/sites/test` | Test a URL — returns `{ isSpa, articleLinks, htmlKb, recommendation }` |

### Settings & Queue

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/settings` | Save app settings (triggers XML regeneration for all sites) |
| `GET` | `/api/queue` | Queue status — current, pending names, next poll times |

### Feeds

| Method | Path | Description |
|---|---|---|
| `GET` | `/feeds/<slug>.xml` | RSS feed XML |
| `GET` | `/feeds` | JSON index of all feeds with ready/stored status |

---

## UI Reference

### Sites Tab
- **Filter dropdown** (All / Enabled / Disabled) above site list — client-side filter, no server call
- Site cards sorted by priority (insertion order as tiebreaker within same tier); name, source URL, feed URL (copy button), priority badge (hidden when Normal), status badge, poll interval, `📝 Text` or `👁 Vision` mode badge, `🌐 JS browser` badge (text mode only), `📅 URL date` badge (when `requireUrlDate` is on), `🕐 timezone` badge (when set), item count, enable/disable toggle, Edit / Delete buttons
- **Next poll time** — "Next poll: Today HH:MM / Tomorrow HH:MM" on each enabled card, live-updated every 3s
- **Queue bar** — shows active site name + pending site names (e.g. "Polling: SCMP — queued: HK01, CNN Tech")
- **Test URL button** on Add/Edit modal: calls `POST /api/sites/test`, shows inline result banner. Auto-checks vision mode when SPA is detected (`articleLinks < 5`)
- Error toast: fires once when a poll failure is detected via live sync — `⚠️ SiteName — poll failed. Check error.log`
- Live sync every 3s: item counts, status badges, next poll times, error detection — no page reload
- FAB `+` → Add modal

### Add / Edit Modal Fields

| Field | Notes |
|---|---|
| Site Name | Required, immutable after save, no special characters. Add modal only |
| URL | The page to scrape |
| **Test URL button** | Fetches with plain axios, counts article-like links. Shows ✓ static / ⚠ JS-rendered banner. Auto-enables vision mode if SPA detected |
| Poll Interval | 30 min – 24 hr slider, per-site |
| Add to poll queue immediately | Triggers poll right after saving |
| Use vision mode | Off = text pipeline. On = Puppeteer + vision AI. For JS-rendered/SPA sites |
| Puppeteer mode | Desktop or Mobile emulation (visible when vision mode is on). Desktop = 3 viewports, Mobile = 5 viewports. Stored as `visionMobile` + `visionViewports` on site record |
| Use JS browser | Puppeteer renders page before scraping in text mode. Hidden when vision mode is on |
| Require date in URL | Dropdown format selector — only keep links whose URL path contains a matching date segment. Eliminates nav/category noise |
| Site Timezone | Dropdown — `UTC+08:00 — Hong Kong, Singapore, Taipei` style. Used for today-only date filter |
| **Priority** | Edit modal only. 5-tier: Very High / High / Normal / Low / Can Wait. Defaults to Normal on creation. Controls poll queue order and card sort order |

### Settings Tab

| Setting | Range | Description |
|---|---|---|
| Publish Window | 1w/2w/1m/6m/12m | How far back JSON renders into XML |
| Default Poll Interval | 30–1440 min | Used when adding new sites |
| Retry Count | 0–2 | Retries before giving up |
| Timeout per Attempt | 2–30 min | Per-attempt timeout — set 15–30 min for vision mode on CPU |
| Mobile Device | Dropdown (`KnownDevices`) | Puppeteer device used when a site's vision mode is set to Mobile. Default: `iPhone 15 Pro` |

---

## `requireUrlDate` Format Options

| Value | Matches | Example site |
|---|---|---|
| *(off)* | Any article URL | General use |
| `YYYY/MM/DD` | `/2026/05/23/` zero-padded | CNN |
| `YYYY/M/D` | `/2026/5/5/` non-padded | Al Jazeera |
| `YYYY/MM` | `/2026/05/` | Month-level paths |
| `YYYY` | `/2026/` | Year-level paths |
| `DD-Mon-YYYY` | `/23-may-2026/` (case-insensitive) | Some EU news sites |
| `any` | Any of the above | Mixed/unknown format |

---

## Date Handling

### `parseRelativeTime(str)` — Relative Time Parsing

| Input | Result |
|---|---|
| `"55 分鐘前"` / `"55分鐘前"` | `calcDateTime(55)` |
| `"1 小時前"` / `"2小時前"` | `calcDateTime(N * 60)` |
| `"55 minutes ago"` | `calcDateTime(55)` |
| `"2 hours ago"` | `calcDateTime(120)` |
| `"剛剛"` / `"just now"` | `calcDateTime(0)` |
| `"7 Jun 2026 - 8:21PM"` / `"07 June 2026"` | Day-first with month name ± time |
| `"2026-05-23"` / `"2026-05-23 14:30"` | Parsed as ISO datetime (date-only → local noon) |
| `"2026/06/07"` | `YYYY/MM/DD` slash format |
| `"07/06/2026"` / `"07-06-2026"` | `DD/MM/YYYY` or `DD-MM-YYYY` |
| `"May 23"` / `"May 23, 2026"` | Parsed as local noon on that date (year defaults to current) |
| `"8:21 PM"` / `"14:30"` | Time-only — treated as today at that time |
| Anything else | `calcDateTime(0)` — falls back to current time |

### `parsePublishedAt(str)` — Date Parsing

Safely parses `published_at` strings to a `Date` object.

- Date-only strings (`"2026-05-23"`) are parsed as `T12:00:00` local noon — not UTC midnight — to avoid off-by-one-day errors in negative-offset timezones (e.g. `America/New_York` UTC−4)
- ISO strings with time component are parsed as-is
- Returns `null` on invalid input

---

## Sidecar JSON Schema — `feeds/<slug>.json`

```json
{
  "guid"        : "a3f1c2d4e5b6789012345678abcd1234",
  "title"       : "Headline text",
  "summary"     : "",
  "image_url"   : "https://cdn.example.com/thumb.jpg",
  "url"         : "https://example.com/2026/05/23/article-slug",
  "content_type": "article",
  "published_at": "2026-05-23T12:00:00.000Z",
  "savedAt"     : "2026-05-24T10:00:00.000Z"
}
```

- `published_at` — the article's actual publish date. Source differs by mode:
  - **Text mode:** extracted from the page (date near link, `<time datetime>`, relative string, or URL date segment)
  - **Vision mode:** timestamp string visible on the screenshot card, resolved via `parseRelativeTime()`
  - Empty string `""` if no date could be determined
- `savedAt` — when the poller recorded the item (always the poll time). Used for publish-window pruning in `regenerateXml()`.
- `summary` is empty in text mode (no AI body extraction). Vision mode may populate it if body text is visible in the screenshot.
- `guid` — SHA-256(canonicalUrl).slice(0,32), `isPermaLink="false"` in RSS

**Retention:** items older than 365 days or beyond the 5,000-item cap per feed are pruned on each `saveStore()` call.

---

## RSS XML — Item Format

```xml
<item>
  <title>Headline</title>
  <link>https://article-url</link>
  <guid isPermaLink="false">a3f1c2d4e5b6789012345678abcd1234</guid>
  <pubDate>Fri, 23 May 2026 04:00:00 GMT</pubDate>  <!-- from published_at; falls back to savedAt -->
  <description>Summary if available, else title</description>
  <!-- only when image_url present -->
  <media:content url="https://img-url" medium="image"/>
  <enclosure url="https://img-url" type="image/jpeg" length="0"/>
</item>
```

---

## Feed Items Editor

A bottom-sheet overlay accessible from each site card via the list icon (≡) beside the RSS feed URL copy button.

### How it works
1. On open, two requests fire in parallel:
   - `GET /api/feeds/:slug/items/all` — fetches a lightweight index (`guid + title + url + published_at`) for the full feed into memory. Used by filters only.
   - `GET /api/feeds/:slug/items?page=1&limit=50` — fetches the first page of full items for display.
2. Items are displayed paginated (50/page), sorted newest-first by `published_at` (falls back to `savedAt`).
3. All edits write to `feeds/<slug>.json` (source of truth) and call `regenerateXml()` to keep the XML in sync.

### Features
| Feature | Detail |
|---|---|
| Paginated list | 50 items/page, prev/next navigation |
| Keyword search | Filters titles across the full feed (via in-memory index); hides pagination while active |
| Duplicate detection | Groups items with identical normalised titles (lowercase, stripped punctuation); renders all dup groups from index — not limited to current page; each group gets a distinct colour band; singleton survivors auto-removed after delete |
| Inline date edit | Click date label → `datetime-local` input → Save / Enter. Saves in local timezone, stored as ISO UTC |
| Per-item delete | Confirmation dialog (reuses `#confirmOverlay` from `_modal.eta`). In dup mode: re-runs detection after delete |
| Thumbnail display | Shows article lead image (60×40 px, `object-fit: cover`) per item when `image_url` is set; broken-image fallback to `—` placeholder. Togglable via **Thumb** button in filter bar (per-session). Default on/off controlled by `showFeedThumbnails` in app settings |

### API endpoints (all in `routes/api.js`)

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/feeds/:slug/items?page=&limit=` | Paginated full items (guid, title, url, published_at, savedAt, …) |
| `GET` | `/api/feeds/:slug/items/all` | Lightweight index for filters (guid, title, url, published_at only) |
| `PATCH` | `/api/feeds/:slug/items/:guid` | Update `published_at`. Body: `{ published_at: "<ISO>" }` |
| `DELETE` | `/api/feeds/:slug/items/:guid` | Remove item from JSON store + regenerate XML |

### File responsibilities
| File | Role |
|---|---|
| `routes/api.js` | Four feed item routes above |
| `public/partials/_feed-items-modal.eta` | Overlay HTML: handle, header, filter bar, item list container, pagination bar |
| `public/js/feed-items-editor.js` | All runtime logic: state, fetch, render, filters, date edit, delete |
| `public/css/feed-items-editor.css` | All styles scoped to the overlay; references CSS variables from `app.css` |

---

## Template Architecture

`public/index.eta` is a thin shell — it owns only `<html>`, `<head>`, static asset tags, partial includes, and the single boot `<script>`. All rendering logic lives in partials.

**Partial → data dependency map:**

| File | Key `it.*` used |
|---|---|
| `index.eta` | `it.settings.pollIntervalMinutes` → `window.DEFAULT_POLL_INTERVAL`; `it.settings.showFeedThumbnails` → `window.SHOW_FEED_THUMBNAILS` |
| `partials/_sites-tab.eta` | `it.sites`, `it.feedStats`, `it.toSlug()`, `it.esc()` |
| `partials/_settings-tab.eta` | `it.settings`, `it.windowLabels`, `it.knownDevices` |
| `partials/_modal.eta` | `it.timezones`, `it.settings.pollIntervalMinutes` |
| `partials/_feed-items-modal.eta` | none — all content populated at runtime by `feed-items-editor.js` |
| `partials/_about-tab.eta` | none — fully static; `APP_VERSION` constant hardcoded in partial; developer updates per release |
| `css/app.css` | none — pure static |
| `css/feed-items-editor.css` | none — pure static; CSS variables reference `app.css` `:root` vars |
| `js/app.js` | none — pure static; reads `window.DEFAULT_POLL_INTERVAL` set by boot script |
| `js/feed-items-editor.js` | none — pure static; reads `window.SHOW_FEED_THUMBNAILS` set by boot script; depends on `showToast()` and `#confirmOverlay` from `app.js` / `_modal.eta` |

**Load order in `index.eta` (must be preserved):**
1. `<link>` app.css
2. `<link>` feed-items-editor.css
3. `<%~ include('partials/_sites-tab') %>`, `_settings-tab`, and `_about-tab` inside `<main>`
4. FAB + bottom nav (static HTML) — Sites, Settings, About buttons
5. `<%~ include('partials/_modal') %>` — overlays at end of `<body>`
6. `<%~ include('partials/_feed-items-modal') %>` — must be after `_modal` so `#confirmOverlay` exists in DOM
7. Boot `<script>window.DEFAULT_POLL_INTERVAL = …; window.SHOW_FEED_THUMBNAILS = …</script>`
8. `<script src="/js/app.js">` — must load after boot script
9. `<script src="/js/feed-items-editor.js">` — must load after `app.js` (depends on `showToast()`); reads `window.SHOW_FEED_THUMBNAILS`

**Static file serving:** `server.js` serves `/css/*.css` and `/js/*.js` via `handleStatic()` — a lightweight `readFileSync` handler. Only `.css` and `.js` extensions are whitelisted. Responses include `Cache-Control: public, max-age=3600` so browsers cache assets for 1 hour.

---

## Security Architecture

### Implemented safeguards

| Layer | What | Where |
|---|---|---|
| HTTP headers | `withSecurity()` — CSP, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy on every response | `server.js` (exported), `routes/api.js`, `routes/feeds.js` |
| Static file serving | Path traversal guard — `resolve()` + `PUBLIC_DIR` prefix check; `.css`/`.js` extension whitelist only | `server.js` `handleStatic()` |
| Rate limiting | In-memory token bucket; 9 routes guarded; HTTP 429 + `Retry-After: 60` | `routes/api.js` |
| Input validation — URL params | `isValidSlug` / `isValidGuid` format check on all slug/guid URL params; HTTP 400 on invalid before any lookup or file op | `routes/api.js` |
| Input validation — request body | `validateSiteBody()` / `validateSettingsBody()` validate all accepted fields on write routes; HTTP 400 on invalid; explicit field allowlist prevents extra fields reaching the store | `routes/api.js` |
| Settings write allowlist | `saveSettings()` constructs explicit `toWrite` — only known keys written to `app_setting.json`; defense-in-depth independent of route validation | `lib/settings.js` |
| SSRF | `assertSafeUrl()` — blocks loopback, RFC 1918, link-local, `localhost` before all outbound fetches | `lib/poller.js` (4 fetch points) |
| LLM output | `stripTags()` / `safeUrl()` on all model-returned fields before store write | `lib/ai.js`, `lib/vision.js` |
| Prompt injection | `===BEGIN/END===` delimiters + untrusted-data instruction; `sanitiseForPrompt()` on re-prompted data; `javascript:` / `data:` URIs stripped from `cleanHtml()` output | `lib/ai.js` |
| Template XSS | `it.esc()` on all user-influenced strings; `parseInt` guard on numeric fields in `onclick` | `public/partials/_sites-tab.eta` (and all other partials) |
| Script-context hardening | Boot `<script>` values cast to primitive types (`Number()` / `=== true`) — output is always integer or boolean literal, never an arbitrary string | `public/index.eta` |
| RSS encoding | `escXml()` verified on all user/LLM-derived fields in XML output | `lib/rss.js` |
| Puppeteer sandbox | `--no-sandbox` gated on `CONFIG.puppeteer.noSandbox`; only set on ARM64/RPi | `config.js`, `lib/vision.js`, `setup-linux.sh` |
| Data directory permissions | `feeds/` and `hashes/` created with `chmod 700` (Linux/RPi) | `setup-linux.sh` |
| Secrets cleanup | `.env`, `feeds/`, `hashes/`, `error.log` removed by uninstall scripts (verified) | `uninstall-linux.sh`, `uninstall-windows.ps1` |

All security hardening items are complete. See `SECURITY.md` for full details and the release checklist.

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `[poll] — no change` after deleting feed | Hash file still exists in `hashes/` | `hashes/<slug>.txt` is now deleted automatically on site delete/disable. If issue persists after upgrade, manually delete `hashes/<slug>.txt` then repoll |
| Vision pipeline drops all items silently | Hard to tell which stage is dropping them | Check console debug log lines: `viewport X returned N item(s)` → `after URL match: N` → `after ignore filter: N` |
| `0 article links` extracted | Site is JS-rendered (SPA) | Enable JS browser or vision mode |
| Chinese characters appear as boxes in vision screenshots | CJK fonts not installed (ARM64/RPi) | `sudo apt-get install -y fonts-noto-cjk` |
| Vision mode fails on RPi with out-of-memory errors | Insufficient RAM for vision model | Device needs ≥ 12 GB RAM for vision mode |
| Chromium process count spikes briefly at poll alignment | Multiple vision sites share same `pollIntervalMinutes` — polls fire simultaneously | **Resolved in v1.1** — Promise semaphore in `lib/vision.js` serialises all browser access. Staggering poll intervals is still good practice but no longer required |
| Duplicate article titles in feed | Site editor changed URL parameter — new GUID, same title | Known issue; low frequency. GUID deduplication only checks URL, not title |

---

## Known Issues

| Issue | Detail |
|---|---|
| Duplicate titles on same date | If a site editor changes a URL parameter on an existing article, the new URL produces a different GUID and the article is re-added with the same title. Low frequency; no fix planned |

---

## Known Limitations

| Site type | Reason | Workaround |
|---|---|---|
| Cloudflare-protected | Bot detection blocks even Puppeteer | Use RSSHub directly in newsLookup |
| Server 401/403 | Blocks non-browser UA | Use RSSHub directly in newsLookup |
| JS-rendered / SPA | `axios` gets empty shell | Enable **JS browser** or **vision mode** |
| Paywalled | No content without login | No workaround |
