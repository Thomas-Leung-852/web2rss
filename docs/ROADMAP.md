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
- [x] Settings — Feed Item Thumbnails toggle: global enable/disable for thumbnail default; persisted in `app_setting.json` as `showFeedThumbnails`; seeded into `window.SHOW_FEED_THUMBNAILS` at page load
- [x] About tab — static partial (`_about-tab.eta`); app name, version constant (`APP_VERSION`, developer-maintained per release), description, developer photo (circle), "Built by Thomas Leung" credit, vibe coding acknowledgement, GitHub Profile and View Portfolio links (both open in new tab)

### Date handling
- [x] Date-only string fix: parsed as local noon (`T12:00:00`) to avoid UTC-midnight off-by-one
- [x] `filterTodayOnly()` removed from both text and vision poll paths — all articles added regardless of publish date; GUID deduplication prevents re-adding articles already in the store

---

## Known Issues

- [ ] **Duplicate titles on same date**: if a site editor changes a URL parameter on an existing article, the new URL produces a different GUID and the article is re-added with the same title. Low frequency; duplicates can be identified and deleted via the Feed Items Editor (Dup mode).

---

## Planned

- [ ] Manual re-poll button on site card (without waiting for next interval)
- [ ] Per-site error count badge on site card
- [ ] Export / import `sites.json` from UI
- [ ] Dark mode toggle
- [ ] Multi-page scraping: follow "next page" links for deeper article coverage
- [ ] Configurable `ignoreTypes` list from UI (currently hardcoded in `config.js`)
- [ ] OPML export for RSS reader import
