## web2rss Release Note
#### Date format: yyyy/MM/dd (Hong Kong Locale date/time)
#### Version: Major.{Minor/Enhancement}.{Bug fix}
---

Release Date: 2026/06/29
Version: 1.1.0

### Performance & Stability

- **Serial vision queue** — Promise semaphore in `lib/vision.js`; only one poll holds the Chromium browser at a time, eliminating concurrent Chromium process spikes
- **Orphan file cleanup** — `hashes/<url-slug>-viewport*.png` and `hashes/<name-slug>.txt` deleted automatically on site delete, disable, or vision toggle-off; includes race guard and Windows EBUSY retry
- **Immediate queue removal** — `dequeue(slug)` in `lib/poller.js` removes a site from the pending queue instantly on delete or disable
- **AI call reduction** — guidSet pre-filter (`O10`) skips AI for already-stored items; regex pre-filter (`O11`) skips AI for obvious non-articles (Watch:, Podcast:, Gallery:, etc); reduces AI calls up to 92% at steady state
- **Per-viewport hash skip** (`O14`) — only changed viewports are sent to vision AI; unchanged viewports skipped entirely, saving up to 87% of AI calls on stable sites
- **Vision dedup fix** — `fetchRenderedText()` `seen` changed from `Set` to `Map`; real headline now replaces photo credit when the same URL appears twice in DOM (fixes missing articles on card-based sites like CNN)
- **Error log size cap** — `error.log` trimmed to `CONFIG.errorLogMaxLines` (default 500, override via `ERROR_LOG_MAX_LINES` in `.env`) on every write; oldest entries discarded first

*For details, refer to `PERFORMANCE.md`.*

**Files changed:** `lib/vision.js`, `lib/poller.js`, `lib/ai.js`, `lib/errorLog.js`, `lib/sites.js`, `routes/api.js`, `config.js`

---

### Security Hardening

Complete security audit and hardening across all attack surfaces. No breaking changes — all existing functionality preserved.

**New protections:**
- **HTTP security headers** — CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy` on every response
- **Path traversal fix** — static file handler confirms resolved path stays inside `PUBLIC_DIR`
- **Rate limiting** — token bucket guards 9 write/expensive routes; HTTP 429 + `Retry-After: 60`
- **SSRF guard** — blocks loopback, RFC 1918, link-local, and `localhost` before all outbound fetches
- **LLM output sanitisation** — `stripTags()` / `safeUrl()` on all model-returned fields before store write
- **Prompt injection framing** — page content wrapped in delimiters; input sanitised before re-prompting
- **Template XSS** — `it.esc()` on all user-influenced strings; `parseInt` guard on numeric fields in `onclick`
- **Input validation** — all route params (slug/GUID) and body fields (sites + settings) validated; HTTP 400 on invalid; explicit allowlists prevent unknown fields reaching the store
- **Puppeteer sandbox** — `--no-sandbox` only enabled on ARM64/RPi via env gate
- **Data directory permissions** — `feeds/` and `hashes/` created with `chmod 700`
- **XML encoding** — `escXml()` confirmed on all user/LLM-derived fields in RSS output
- **Boot script hardening** — values cast to primitive types in `<script>` block; never an arbitrary string
- **Uninstall cleanup** — `.env`, `feeds/`, `hashes/`, `error.log` confirmed removed by uninstall scripts

*For details, refer to `SECURITY.md`.*

**Files changed:** `server.js`, `routes/api.js`, `routes/feeds.js`, `lib/vision.js`, `lib/ai.js`, `lib/poller.js`, `lib/settings.js`, `config.js`, `setup-linux.sh`, `public/index.eta`, `public/partials/_sites-tab.eta`, `SECURITY.md`

---

### UI Enhancements

- **Poll interval display** — slider labels now show human-readable format (e.g. `1 hr 30 min` instead of `90`); applies to both the Add/Edit Site modal and the Settings tab default poll interval slider
- **Polling card dim** — site card dims with a pulsing accent border while actively being polled; all card interactions (Edit, Delete, Enable toggle) blocked during poll to prevent race conditions
- **Feed Items Editor — search overhaul** — keyword search now shows all matches across all pages at once; pagination hidden during search; thumbnails shown in search results
- **Feed Items Editor — search bar improvements** — clear (`×`) button; `Aa` case-sensitive toggle; 2-character minimum before search fires
- **Feed Items Editor — duplicate detection fix** — `fieNormaliseTitle()` no longer strips CJK characters; URL-based duplicate detection added alongside title-based

*For details, refer to `PROJECT_MAP.md`.*

**Files changed:** `public/js/app.js`, `public/js/feed-items-editor.js`, `public/css/app.css`, `public/css/feed-items-editor.css`, `public/partials/_sites-tab.eta`, `public/partials/_modal.eta`, `public/partials/_settings-tab.eta`, `public/partials/_feed-items-modal.eta`

---

### Bug Fixes

- **`formatMinutes` ReferenceError** — removed inline `<script>` from `_settings-tab.eta` that called `formatMinutes()` before `app.js` had loaded; initialisation moved to `app.js`

**Files changed:** `public/partials/_settings-tab.eta`, `public/js/app.js`

---

Release Date: 2026/06/14
Version: 1.0.0

### Initial Release

- Web scraper that converts any website into an RSS feed for sites without their own RSS
- Zero-AI DOM scraper and AI-assisted vision mode for JS-rendered/SPA sites
- Site management UI with add/edit, priority ordering, and poll scheduling
- Feed Items Editor: paginated browsing, keyword search, duplicate detection, inline date editing, per-item delete, thumbnail display
- RSS feed generation with image enclosures
- Setup scripts for Windows 11, Ubuntu Linux (x86_64), and Raspberry Pi OS (aarch64)
- Optional systemd service for auto-start on boot (Linux)
