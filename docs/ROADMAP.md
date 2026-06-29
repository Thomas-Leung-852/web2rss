# web-to-rss — Roadmap

---

## Completed

### Core pipeline
- [x] Text mode: zero-AI DOM scraper (`scrapeArticleLinks`) replaces AI extraction for link/title
- [x] Vision mode: Puppeteer screenshot + vision model extraction per viewport
- [x] JS browser mode: Puppeteer renders page, returns markdown links for text pipeline
- [x] `applyIgnoreList()` — single AI call for content-type filtering (video/podcast/etc)
- [x] Sequential poll queue with priority ordering and retry
- [x] Per-site interval timers with `scheduleSite` / `unscheduleSite`
- [x] SHA-256 page hash change detection (no re-processing unchanged pages)
- [x] GUID deduplication via `canonicalUrl` + SHA-256
- [x] Date-only string fix: parsed as local noon (`T12:00:00`) to avoid UTC-midnight off-by-one

### Scraper improvements
- [x] `requireUrlDate` dropdown — 6 format options (`YYYY/MM/DD`, `YYYY/M/D`, `YYYY/MM`, `YYYY`, `DD-Mon-YYYY`, `any`)
- [x] Video URL filtering: `/video/` path segment + CNN `-digvid`/`-vrtc` slug suffixes
- [x] Markdown mode dedup fix (`continue` instead of `return` that exited the whole function)
- [x] TreeWalker-based title extraction in vision mode to skip `<script>` content inside `<a>`
- [x] `extractLeadImage()` — lead image extraction from article pages: `og:image` → `twitter:image` → first body `<img>`; used by both text and vision poll paths to reliably populate `image_url` in sidecar JSON

### Vision mode improvements
- [x] `screenshotPage()` DOM link filter: path-depth < 2 guard (same as `fetchRenderedText`)
- [x] `matchVisionItemsToLinks()` recall-biased scoring: `matches / titleTokens.length` — prevents long CJK/EN headlines being penalised against short anchors
- [x] `matchVisionItemsToLinks()` two-pass greedy assignment: all pairs scored first, then assigned best-score-first — prevents early weak match blocking a later stronger one
- [x] Vision page hash fix: `screenshots.map(s => s.data).join('')` instead of `screenshots.join('')` (was hashing `[object Object]`)
- [x] Mobile vision mode: Puppeteer device emulation via `KnownDevices`; Desktop/Mobile toggle per site; device configurable in Settings (dropdown, default `iPhone 15 Pro`)
- [x] Popup/overlay dismissal before screenshotting: two-pass approach — click close buttons + `getComputedStyle()` scan removes fixed/sticky overlays via DOM `remove()` (permanent, JS cannot re-show)
- [x] Extended date format parsing in `parseRelativeTime()`: day-first with month name (`"7 Jun 2026 - 8:21PM"`), `YYYY/MM/DD`, `DD/MM/YYYY`, `DD-MM-YYYY`, time-only (`"8:21 PM"`)

### Infrastructure
- [x] `.env` support via `dotenv` — replaces hardcoded `run.bat` / `start.sh` launchers
- [x] `setup-linux.sh` — interactive setup for Linux PC (x86_64) and Raspberry Pi 5 (aarch64)
- [x] `setup-windows.ps1` — interactive setup for Windows 11
- [x] `uninstall-linux.sh` / `uninstall-windows.ps1`
- [x] `app_setting.json.template` and `sites.json.template` — demo sites included
- [x] ARM64/RPi: system Chromium auto-detect in `config.js` (`chromium-browser` or `chromium`)
- [x] RPi vision RAM gate: setup aborts if device has < 12 GB RAM (bypassable with `-R`)
- [x] `web2rss` systemd service setup in `setup-linux.sh`
- [x] `ollama` systemd service setup in `setup-linux.sh` (RPi only)
- [x] CJK font install in `setup-linux.sh` (`fonts-noto-cjk`)
- [x] `sites.json` backwards-compat migration: `requireUrlDate` boolean → format string, missing `priority` → 3
- [x] `sites.json` migration: re-stamps `visionMobile` + `visionViewports` from master config on every load — corrects stale values after config changes

### Performance & stability
- [x] **O4** — `Cache-Control: public, max-age=3600` added to `handleStatic()` in `server.js` — browsers now cache CSS/JS for 1 hour instead of re-fetching on every page load
- [x] **O6** — Shared Puppeteer browser pool in `vision.js` (`getBrowser` / `releaseBrowser` / `closeSharedBrowser`) — one Chromium instance reused across all vision and JS-browser polls instead of launching/closing per poll; eliminates concurrent-launch spikes observed in Phase 3 load testing
- [x] Graceful shutdown in `server.js` — `SIGTERM` / `SIGINT` handlers call `closeSharedBrowser()` so Chromium closes cleanly when the server stops
- [x] `closeSharedBrowser()` disconnect-first pattern — `browser.disconnect()` + 300 ms grace period before `browser.close()`; prevents OS-level kill racing against already-exiting Chromium child processes (eliminates `taskkill` stderr noise on Windows; cleaner teardown on Linux / Pi OS)
- [x] `PERFORMANCE.md` — measured performance ceilings, hardware minimum requirements, known behaviours under load, configuration tips, responsible use guidance; based on 4-phase load test (Phases 1–4) run June 2026
- [x] **O7** — Promise semaphore in `lib/vision.js` (`getBrowser` / `releaseBrowser`) — single-slot serial queue replaces ref-count; prevents concurrent Chromium launches when multiple vision sites poll simultaneously; all deadlock scenarios analysed and handled (try/finally at call sites, SIGTERM drain, double-release guard, unexpected disconnect)
- [x] **O8** — Orphan file cleanup on site delete / disable / vision toggle-off — `routes/api.js` `pruneViewportScreenshots()` removes `hashes/<url-slug>-viewport*.png` (URL-derived prefix matching `vision.js`) and `hashes/<name-slug>.txt`; race guard defers prune 5 s if poll in progress; EBUSY retry on Windows
- [x] **O9** — `dequeue(slug)` added to `lib/poller.js` — removes site from pending queue immediately on delete or disable; previously the site remained in queue and was only skipped at drain time
- [x] **O10** — guidSet pre-filter before `applyIgnoreList()` in both vision and text poll paths (`lib/poller.js`) — items already in the store skip the AI classification call entirely; url dedup also moved before AI call so only genuinely new, deduplicated items are sent to the model; reduces AI calls proportional to store size (e.g. 50 scraped / 4 new → AI call on 4 items instead of 50, a 92% reduction at steady state)
- [x] **O11** — Regex pre-filter in `applyIgnoreList()` (`lib/ai.js`) — obvious non-articles (Watch:, Podcast:, Gallery:, Live Blog: etc) classified by regex before reaching the AI; skips AI call entirely when all items are obvious; `IGNORE_PATTERNS` Map compiled once at module load
- [x] **O12** — `fetchRenderedText()` dedup fix (`lib/vision.js`) — `seen` changed from `Set` to `Map` (href → index); when same article URL appears twice in DOM (image-link first, headline-link second as on CNN), real headline replaces photo credit; fixes missing articles on card-based news sites
- [x] **O13** — `error.log` size cap (`lib/errorLog.js`) — file trimmed to `CONFIG.errorLogMaxLines` (default 500, override via `ERROR_LOG_MAX_LINES` in `.env`) on every write; oldest entries discarded first; prevents unbounded growth on long-running deployments
- [x] **O14** — Per-viewport hash skip (`lib/vision.js`, `lib/poller.js`, `lib/sites.js`) — each screenshot carries a `changed` boolean (SHA-256 of raw PNG vs stored hash); only changed viewports sent to vision AI; unchanged viewports skipped entirely; saves up to 87% AI inference calls on stable sites with 8 viewports; `readViewportHashes()`/`saveViewportHashes()` added to `lib/sites.js` storing one hash per line in `hashes/<slug>.txt`
- [x] **Priority constants** — `PRIORITY_DEFAULT = 3`, `PRIORITY_MIN = 1`, `PRIORITY_MAX = 5` extracted to `config.js`; magic number `3` removed from `lib/poller.js`, `lib/sites.js`, `routes/api.js`; `validateSiteBody()` and `rebuildQueue()` updated
- [x] **`rebuildQueue()` fix** — refreshes site objects from `loadSites()` before sorting so live priority changes via `PATCH /api/sites/:slug` take effect immediately in the pending queue

### UI
- [x] 5-tier priority system (Very High / High / Normal / Low / Can Wait) with queue re-sort
- [x] `requireUrlDate` dropdown in Add/Edit modal
- [x] JS browser mode badge on site cards
- [x] Queue bar showing active + pending site names
- [x] Next poll time display ("Today HH:MM / Tomorrow HH:MM"), live-updated every 3s
- [x] Test URL button with SPA auto-detection and vision mode auto-enable
- [x] Error toast on poll failure (live sync)
- [x] Feed URL copy button
- [x] Desktop/Mobile Puppeteer mode toggle per site (vision mode only); viewport counts driven by master config (desktop=3, mobile=5)
- [x] Vision mobile device dropdown in Settings (`KnownDevices` list, default `iPhone 15 Pro`)
- [x] Feed Items Editor overlay: paginated item list (50/page), keyword search across full feed, duplicate title detection with colour-banded groups, inline `published_at` date editing, per-item delete with confirmation
- [x] Feed Items Editor — thumbnail column: shows article lead image (60×40 px) per item when `image_url` is populated; broken-image fallback; **Thumb** toggle button in filter bar for per-session show/hide
- [x] **Polling card dim** — site card dimmed + accent border pulse animation while actively being polled; all card interactions blocked via `pointer-events:none` during poll (prevents edit/delete/disable race); implemented via `.site-card.polling` CSS class applied by `refreshQueueStatus()` in `app.js`; requires `data-slug` attribute on `.site-card` div in `_sites-tab.eta`
- [x] **Bug fix** — `formatMinutes is not defined` ReferenceError on page load — removed inline `<script>` from `_settings-tab.eta` that called `formatMinutes()` before `app.js` loaded; initialisation moved to bottom of `app.js`
- [x] **Feed Items Editor — search UX overhaul** — keyword search now renders all matches across all pages at once (previously only searched current page, showing "No matches on this page" for results on other pages); pagination bar hidden during search, restored on clear; `image_url` added to `/items/all` API response so thumbnails show correctly in search results; search uses `fieRenderItems()` for full UI parity with normal view
- [x] **Feed Items Editor — search bar improvements** — circle-cross clear button (`×`) replaces browser native clear; search icon removed (placeholder text sufficient); `Aa` case-sensitive toggle with red diagonal slash indicator (slash = case-sensitive ON); 2-character minimum before search fires; `.fie-pagination.hidden` CSS rule added (was toggled by JS but had no effect)
- [x] **Feed Items Editor — dup detection fix** — `fieNormaliseTitle()` no longer strips non-ASCII characters (`\w` in JS regex is ASCII-only, was stripping all CJK characters causing all Chinese titles to collapse to `""` and show as false duplicates); URL-based dup detection added alongside title-based using canonical URL (query string stripped); items sharing same title OR same URL grouped together
- [x] Settings — Feed Item Thumbnails toggle: global enable/disable for thumbnail default; persisted in `app_setting.json` as `showFeedThumbnails`; seeded into `window.SHOW_FEED_THUMBNAILS` at page load
- [x] About tab — static partial (`_about-tab.eta`); app name, version constant (`APP_VERSION`, developer-maintained per release), description, developer photo (circle), "Built by Thomas Leung" credit, vibe coding acknowledgement, GitHub Profile and View Portfolio links (both open in new tab)

### Date handling
- [x] Date-only string fix: parsed as local noon (`T12:00:00`) to avoid UTC-midnight off-by-one
- [x] `filterTodayOnly()` removed from both text and vision poll paths — all articles added regardless of publish date; GUID deduplication prevents re-adding articles already in the store

### Security hardening
- [x] **Security headers** — `withSecurity()` helper in `server.js` applies CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` to every response across `server.js`, `routes/api.js`, `routes/feeds.js`; replaces the role of `helmet()` for this raw-http server
- [x] **Path traversal fix** in `handleStatic()` — strips leading `/` before `resolve()`, confirms resolved path stays inside `PUBLIC_DIR` before reading; uses `pathSep` for cross-platform correctness
- [x] **Rate limiting** — in-memory token bucket in `routes/api.js`; guards all write/expensive routes (9 routes) with per-IP per-60s limits; returns HTTP 429 with `Retry-After: 60`
- [x] **LLM output sanitisation** — `lib/vision.js` and `lib/ai.js`: all fields returned by LLM (`title`, `summary`, `image_url`, `url`, `published_at`) sanitised via `stripTags()` / `safeUrl()` before entering the store; items with invalid URL dropped
- [x] **Prompt injection framing** — `lib/ai.js`: page content wrapped in `===BEGIN/END PAGE CONTENT===` delimiters with explicit untrusted-data instruction; `applyIgnoreList` items sanitised via `sanitiseForPrompt()` before embedding in classifier prompt
- [x] **SSRF guard** — `assertSafeUrl()` in `lib/poller.js` blocks loopback, RFC 1918 private ranges, link-local (`169.254.x`), IPv6 link-local, and `localhost` before every outbound fetch (4 fetch points: vision/Puppeteer, JS browser/Puppeteer, text/Axios, `fetchLeadImage`)
- [x] **Template output escaping** — `_sites-tab.eta`: `pollIntervalMinutes` guarded with `parseInt(..., 10)` before rendering into `onclick` and badge; all other user strings already routed through `it.esc()`
- [x] **Slug + GUID input validation** — `routes/api.js`: `isValidSlug` (`/^[a-z0-9-]{1,200}$/`) and `isValidGuid` (`/^[a-f0-9]{32}$/i`) validators applied at all 6 slug/guid-bearing routes; invalid values return HTTP 400 before any site lookup or file operation; defense-in-depth (file ops already go through `sites.find()` allowlist)
- [x] **Data directory permissions** — `setup-linux.sh`: `chmod 700` applied to `feeds/` and `hashes/` on creation; owner-only read/write/execute
- [x] **Puppeteer sandbox flag** — `config.js`: `puppeteer.noSandbox` gate (`PUPPETEER_NO_SANDBOX=true` env var or auto ARM64); `setup-linux.sh` appends `PUPPETEER_NO_SANDBOX=true` to `.env` on ARM64 only; `lib/vision.js`: both `screenshotPage()` and `fetchRenderedText()` spread `--no-sandbox` / `--disable-setuid-sandbox` conditionally
- [x] **XML encoding audit** — `lib/rss.js`: `escXml()` verified on all user/LLM-derived string fields (`title`, `summary`, `url`, `image_url`, `site.name`, `site.url`, `feedUrl`); raw fields (`guid`, `ttl`, `pubDate`) confirmed safe (system-generated only)
- [x] **`cleanHtml` hardening** — `lib/ai.js`: `javascript:` URIs in `<a href>` and `<img src>` now stripped before page content enters the LLM prompt; `<script>` body removal and `data:` URI blocking confirmed by testing
- [x] **Uninstall script cleanup verified** — both `uninstall-linux.sh` and `uninstall-windows.ps1` confirmed to remove `.env`, `.env.bak`, `feeds/`, `hashes/`, `error.log`
- [x] **`npm audit` + Dependabot** — documented in `SECURITY.md`: `npm audit` added to release checklist; `.github/dependabot.yml` snippet provided for weekly npm dependency scanning
- [x] **CORS documented** — `SECURITY.md` section 8 expanded with `corsHeaders()` implementation using `CORS_ALLOWED_ORIGINS` env-var allowlist for LAN exposure; safe default (no header emitted) when unset
- [x] **API body validation — sites** — `validateSiteBody()` in `routes/api.js`: validates `name` (1–200 chars), `url` (http prefix), `pollIntervalMinutes` (30–1440), `timezone` (IANA allowlist via `Intl.supportedValuesOf`), `requireUrlDate` (enum), `priority` (1–5); applied to `POST /api/sites` and `PATCH /api/sites/:slug`; both handlers use explicit field allowlist when constructing site object — extra body fields are not persisted to `sites.json`
- [x] **API body validation — settings** — `validateSettingsBody()` in `routes/api.js`: validates `publishWindow` (enum), `pollIntervalMinutes` (30–1440), `retryCount` (0–5), `timeoutMinutes` (1–60), `showFeedThumbnails` (boolean), `visionMobileDevice` (KNOWN_DEVICES allowlist); applied to `POST /api/settings`; `saveSettings()` in `lib/settings.js` uses explicit field allowlist when writing to `app_setting.json`
- [x] **`index.eta` boot script hardening** — `<%= %>` values in `<script>` context now cast to primitive types: `Number(...) || 30` for `pollIntervalMinutes`, `=== true` for `showFeedThumbnails`; inline comment documents the `JSON.stringify()` + unicode-escape pattern required for any future string value

---

## Known Issues

- [ ] **Duplicate titles on same date**: if a site editor changes a URL parameter on an existing article, the new URL produces a different GUID and the article is re-added with the same title. Low frequency; duplicates can be identified and deleted via the Feed Items Editor (Dup mode).

---

## Planned

### Features

- [ ] Manual re-poll button on site card (without waiting for next interval)
- [ ] Per-site error count badge on site card
- [ ] Export / import `sites.json` from UI
- [ ] Dark mode toggle
- [ ] Multi-page scraping: follow "next page" links for deeper article coverage
- [ ] Configurable `ignoreTypes` list from UI (currently hardcoded in `config.js`)
- [ ] OPML export for RSS reader import
