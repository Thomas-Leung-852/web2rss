<!--
README RULES (for AI-assisted updates)
=======================================
PURPOSE
- This is the public-facing README for a GitHub open-source release.
- Audience: end-users who want to download and run the app. Not developers, not contributors.
- Tone: clean, download-and-use focused. Get someone running in under 5 minutes.

SECTIONS TO NEVER ADD BACK
- HTTP API table — lives in PROJECT_MAP.md (routes/api.js). Not needed by end-users.
- app_setting.json reference table — the UI Settings tab exposes all fields. Not needed by end-users.
- Key Design Decisions table — internal developer context. Lives in PROJECT_MAP.md.

SECTIONS TO ALWAYS KEEP
- Architecture diagram — explains the two pipelines visually without requiring code reading.
- Target Environments table — tells users which hardware/model combos are tested.
- Known Limitations — honest, saves support questions.
- Troubleshooting — well-written, keep updated.
- sites.json Site Schema — helps users understand what they are configuring.
- Dependencies table — useful for orientation.
- File Structure — keep compact version.

STRUCTURE ORDER (do not reorder)
1. Headline + one-liner
2. Why this exists / what makes it different
3. Who should use it
4. Requirements
5. Setup (script does everything)
6. Usage (add a site, get feed URL)
7. Target Environments + Models
8. Architecture
9. File Structure
10. sites.json Site Schema
11. Sidecar JSON Item Schema
12. RSS Feed Item Format
13. Known Limitations
14. Troubleshooting
15. Dependencies

WHEN UPDATING
- Always read the latest README.md and PROJECT_MAP.md together before making changes.
- PROJECT_MAP.md is the source of truth for file structure, env vars, and schemas.
- If PROJECT_MAP.md shows new env vars, new files, or schema changes — reflect them here.
- Do not copy developer/contributor detail from PROJECT_MAP.md into this README.
- Keep the "What makes it different" section current — check if new modes or features change the differentiators.
-->

# web-to-rss

Turn any news website into an RSS feed — no CSS selectors, no per-site config, no cloud subscription.

Designed to plug into [newsLookup Gen2](https://github.com/Thomas-Leung-852/newsLookup-Gen2) as a custom feed source for sites that don't publish their own RSS.

> **Note:** This app is for sites **without** RSS. If a site already has RSS, or has a RSSHub / Google News equivalent, add it directly to newsLookup instead.

---

<!-- SECTION: Why it exists. Keep punchy — 1 sentence per row. Update if new differentiators emerge (e.g. new modes, new platform support). -->
## What Makes It Different

| Other tools | web-to-rss |
|---|---|
| **RSSHub** — needs a per-site JS adapter written by a maintainer | No per-site config. Add a URL and it works. |
| **RSS.app / FetchRSS** — cloud SaaS, subscription fee, your data on their servers | Fully self-hosted. Runs on a Raspberry Pi 4 GB. No account, no ongoing cost. |
| **Huginn / n8n** — powerful but heavy, requires workflow design | One setup script, one UI. Nothing to configure beyond adding a URL. |
| **DIY Puppeteer scrapers** — custom-coded per site | AI reads the page generically. CNN and HK01 use the same interface. |
| **AI scraper SaaS (Browse AI, Bardeen)** — cloud AI, per-credit billing | AI runs locally via Ollama. Private, offline-capable, zero per-request cost. |

**The short version:** local AI + zero per-site config + self-hosted RSS output — in a single app with a one-shot setup script.

---

<!-- SECTION: Audience. Keep updated if the primary use case expands beyond newsLookup Gen2 ecosystem. -->
## Who Should Use This

**This is for you if:**
- You follow news sites that don't publish RSS feeds (common with Asian outlets, local news, niche blogs)
- You use **newsLookup Gen2** and want to add sites it can't reach natively
- You self-host on a Raspberry Pi or home server and want your own private news pipeline
- You don't want a cloud scraping service seeing your reading habits

**Also useful for:**
- Developers who want a working local-AI + Puppeteer + RSS reference implementation
- Anyone monitoring specific sites without paying for commercial media monitoring tools

---

## Prerequisites

| Tool | Minimum version |
|---|---|
| Node.js | v22 |
| Ollama | v0.24.0 |

**Install Node.js ≥ 22**

*Windows:* Download the LTS installer from [nodejs.org](https://nodejs.org).

*Ubuntu / Debian / Raspberry Pi OS:*
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v
```

**Install Ollama ≥ 0.24.0**

Download from [ollama.com/download](https://ollama.com/download) and follow the installer for your OS.

```bash
ollama --version
```

---

<!-- SECTION: Setup. The setup script is the main selling point for end-users. Keep this section short — the script handles everything. Do not expand with manual steps unless a platform requires it. -->
## Setup

Clone the repo, then run the setup script for your platform.

| Script | Platform |
|---|---|
| `setup-windows.ps1` | Windows 11 |
| `setup-linux.sh` | Linux PC (x86_64) / Raspberry Pi 5 (aarch64) |

**Windows 11**
```powershell
.\setup-windows.ps1
```

**Linux / Raspberry Pi**
```bash
chmod +x setup-linux.sh uninstall-linux.sh
./setup-linux.sh          # auto-detect (recommended)
./setup-linux.sh -L       # force Linux PC mode
./setup-linux.sh -R       # force RPi mode + bypass 12 GB RAM gate
```

> The `-R` flag bypasses the RAM gate. Vision mode is confirmed working on Raspberry Pi 5 4 GB — use `-R` to proceed on that hardware.

**What the setup script does:**
1. Checks Node.js ≥ 22 and Ollama ≥ 0.24.0 — aborts with instructions if not met
2. Asks: run AI via **Cloud** or **Local**? Collects your Ollama Cloud API key if Cloud
3. Asks for server port (default `4000`)
4. Writes your `.env` file
5. Runs `npm install`
6. Pulls the required AI models via `ollama pull`

**Linux / Raspberry Pi additionally:**
- Opens the server port in `ufw` if the firewall is present
- **(RPi only)** Installs system Chromium and CJK fonts for vision mode *(prompted)*
- **(RPi only)** Creates and enables an Ollama systemd service
- Optionally creates and enables a `web2rss` systemd service that starts on boot *(prompted)*

**Uninstall scripts** are also included (`uninstall-windows.ps1`, `uninstall-linux.sh`) and reverse everything the setup script did.

---

## Usage

### 1. Start the server

**Windows**
```powershell
npm start
```

**Linux — if systemd service was set up:**
```bash
sudo systemctl start web2rss
sudo systemctl status web2rss
journalctl -u web2rss -f    # live logs
```

**Linux — manual start:**
```bash
npm start
```

Expected startup output:
```
─────────────────────────────────────────────────────────────
[server] UI      → http://localhost:4000/
[server] Feeds   → http://localhost:4000/feeds
[server] Health  → http://localhost:4000/health
─────────────────────────────────────────────────────────────
Publish window : 1w
Default poll   : every 30 min
Sites loaded   : 2 (2 enabled)
AI model       : gpt-oss:120b-cloud
Vision model   : qwen2.5vl:7b
─────────────────────────────────────────────────────────────
```

<table>
  <tr>
    <td><img src="images/main.png" width="400"/></td>
    <td><img src="images/setting.png" width="400"/></td>
  </tr>
</table>



### 2. Add a site

Open `http://localhost:4000/` in a browser → click **+** → fill in the site name and URL → Save.

- **Text mode** (default) — fast, low resource. Works for static HTML sites.
- **Vision mode** — enable for JavaScript-rendered / SPA sites (e.g. HK01, AP News). Uses Puppeteer + a vision AI model.

The site card shows a live item count and a **copy** button for the RSS feed URL.

### 3. Add to newsLookup Gen2

Open `rss-sites.json` in your newsLookup Gen2 project and add the feed URL:

```json
[
  { "name": "HK01 Latest", "url": "http://localhost:4000/feeds/hk01-latest.xml" },
  { "name": "CNN World",   "url": "http://localhost:4000/feeds/cnn-world.xml" }
]
```

> Both services must be on the same machine, or replace `localhost` with the actual hostname/IP.

---

<!-- SECTION: Target Environments. Update this table when new hardware or models are tested and confirmed. Keep model names in sync with PROJECT_MAP.md env var defaults. -->
## Target Environments

| Environment | Node.js | Ollama | Text Model | Vision Model |
|---|---|---|---|---|
| Windows 11 | ≥ v22 | ≥ 0.24.0 | `gpt-oss:20b` (local) / `gpt-oss:120b-cloud` (cloud) | `qwen2.5vl:7b` |
| Linux PC (x86_64, ≥ 16 GB) | ≥ v22 | ≥ 0.24.0 | `gpt-oss:20b` (local) / `gpt-oss:120b-cloud` (cloud) | `qwen2.5vl:7b` |
| RPi 5 (aarch64, 4 GB) | ≥ v22 | ≥ 0.24.0 | `deepseek-r1:1.5b` (local) / `gpt-oss:120b-cloud` (cloud) | `qwen2.5vl:3b` ✅ |

> On RPi, Puppeteer uses system Chromium (`/usr/bin/chromium`) — bundled Chrome is x86_64 only. CJK fonts (`fonts-noto-cjk`) are required for Chinese text in screenshots. Both are installed automatically by `setup-linux.sh`.

---

<!-- SECTION: Architecture. Keep this diagram. It communicates the two pipelines clearly without requiring code reading. Update if new pipeline stages are added. -->
## Architecture

```
Target URL
    │
    ├─ Text mode (default) ──────────────────────────────────────────────────────
    │       │
    │       ▼
    │   axios.get()              fetch raw HTML
    │       │
    │       ▼
    │   cleanHtml()              strip scripts/nav/ads
    │                            serialise links as [text](href)
    │                            serialise images as ![alt](src)
    │       │
    │       ▼
    │   extractItemsWithAI()     text AI extracts articles
    │                            [{ title, summary, image_url, url, published_at }]
    │
    └─ Vision mode (per-site opt-in) ────────────────────────────────────────────
            │
            ▼
        screenshotPage()         Puppeteer headless render + 3s JS settle wait
            │                    VISION_IMAGE_QUALITY < 1.0 → re-render as JPEG
            │                    screenshots[] holds { data, mime } objects
            ▼
        extractItemsWithVision() vision AI reads screenshot(s)
                                 [{ title, summary, image_url, url, published_at }]

    (both paths continue below)
            │
            ▼
    applyIgnoreList()        AI classifies content type
                             drop: video, podcast, audio, gallery,
                                   slideshow, live-blog
            │
            ▼
    filterTodayOnly()        drop items with no published_at
                             drop items not published today (server TZ)
            │
            ▼
    GUID dedup               SHA-256(canonicalUrl).slice(0,32)
                             skip if GUID already in sidecar JSON
            │
            ▼
    Sidecar JSON             source of truth — append only
      feeds/<slug>.json      max 5 000 items · max 365 days
            │
            ▼
    Publish window filter    read app_setting.json → publishWindow
      (regenerateXml)        e.g. "1w" = last 7 days 00:00 → today 23:59:59
            │
            ▼
    XML feed                 publish-only, never read back
      feeds/<slug>.xml       served to newsLookup Gen2
```

---

<!-- SECTION: File Structure. Keep a compact version. Full developer detail is in PROJECT_MAP.md. Update paths if new top-level files or directories are added. -->
## File Structure

```
web-to-rss/
├── server.js               Main entry point — HTTP server + poll queue
├── config.js               CONFIG object — env vars, Chromium auto-detect
├── lib/                    Pure logic — scraper, AI, vision, poller, RSS, store
├── routes/                 HTTP handlers — delegates to lib/
├── public/                 UI templates, CSS, JS (SPA)
├── package.json            ES module config + dependencies
├── model-profiles.json     Ollama model parameter profiles
├── app_setting.json        Live-reloadable settings (auto-created by setup)
├── sites.json              Managed site list (auto-created by setup)
├── error.log               Poll error log, most-recent-first (auto-created)
│
├── setup-windows.ps1       One-shot Windows 11 setup script
├── uninstall-windows.ps1   Removes models, Ollama app, and project files
├── setup-linux.sh          One-shot Linux/RPi setup script (-L Linux, -R RPi)
├── uninstall-linux.sh      Reverses setup-linux.sh
│
├── feeds/                  Auto-created at runtime
│   ├── <slug>.json         Sidecar JSON — history store (source of truth)
│   └── <slug>.xml          RSS XML — regenerated from JSON, served to newsLookup
│
└── hashes/                 Auto-created at runtime
    └── <slug>.txt          SHA-256 of last fetched page/screenshot (change detection)
```

> Full file-by-file detail, function references, and route documentation are in `PROJECT_MAP.md`, which ships with the source code.

---

<!-- SECTION: sites.json schema. Keep updated if new fields are added. Cross-check with PROJECT_MAP.md lib/sites.js. -->
## sites.json — Site Schema

```json
{
  "name"               : "HK01",
  "url"                : "https://www.hk01.com/latest",
  "pollIntervalMinutes": 60,
  "enabled"            : true,
  "useVision"          : true,
  "useJsBrowser"       : false,
  "requireUrlDate"     : false,
  "timezone"           : "Asia/Hong_Kong",
  "priority"           : 3,
  "createdAt"          : "2026-05-20T10:00:00.000Z"
}
```

| Field | Notes |
|---|---|
| `name` | Immutable after creation — used as slug (`HK01` → `hk01`) |
| `url` | Editable via UI |
| `pollIntervalMinutes` | 30 – 1440 |
| `enabled` | Toggle without deleting history |
| `useVision` | `true` = vision pipeline, `false` = text pipeline |
| `useJsBrowser` | `true` = Puppeteer renders page before text scraping, for JS-rendered sites in text mode. Ignored when `useVision` is `true` |
| `requireUrlDate` | `true` = only keep links whose URL contains a date segment (e.g. `/2026/05/23/`). Reduces nav/category noise on sites like CNN |
| `timezone` | IANA timezone string (e.g. `"Asia/Hong_Kong"`, `"America/New_York"`). Used for the today-only date filter. Leave `""` to fall back to server TZ |
| `priority` | Integer 1–5. `1` = Very High → `5` = Can Wait. Controls poll queue order. New sites default to `3` |

---

<!-- SECTION: Sidecar JSON schema. Keep updated if new fields are added. Cross-check with PROJECT_MAP.md lib/store.js. -->
## Sidecar JSON — Item Schema

```json
{
  "guid"        : "a3f1c2d4e5b6789012345678abcd1234",
  "title"       : "Headline text",
  "summary"     : "AI-generated summary (vision mode) or empty (text mode).",
  "image_url"   : "https://cdn.example.com/thumb.jpg",
  "url"         : "https://example.com/news/article",
  "content_type": "article",
  "published_at": "2026-05-20T10:00:00.000Z",
  "savedAt"     : "2026-05-20T10:00:00.000Z"
}
```

`image_url` is **RFU (Reserved for Future Use)** — extracted and stored, emitted in the RSS feed as `<media:content>` and `<enclosure>`, ready for when newsLookup adds thumbnail support.

---

<!-- SECTION: RSS item format. Keep as a quick reference for newsLookup / RSS reader integration. -->
## RSS Feed — Item Format

```xml
<item>
  <title>Headline</title>
  <link>https://article-url</link>
  <guid isPermaLink="false">a3f1c2d4e5b6789012345678abcd1234</guid>
  <pubDate>Tue, 20 May 2026 10:00:00 GMT</pubDate>
  <description>AI summary, or title if no summary</description>
  <!-- only when image_url is present (RFU) -->
  <media:content url="https://img-url" medium="image"/>
  <enclosure url="https://img-url" type="image/jpeg" length="0"/>
</item>
```

---

<!-- SECTION: Known Limitations. Keep this honest and up to date — it saves support questions. Add new rows if new site types are tested and fail. -->
## Known Limitations

| Site type | Reason | Workaround |
|---|---|---|
| Cloudflare-protected (e.g. Nikkei Asia) | Bot detection blocks both axios and Puppeteer | Use `rsshub.app/nikkei/asia` directly in newsLookup |
| Server blocks bots with 401 (e.g. Reuters) | Server rejects non-browser UA even with Puppeteer | Use `rsshub.app/reuters/world` directly in newsLookup |
| JS-rendered / SPA (e.g. HK01, AP News) | `axios` gets an empty HTML shell | Enable **vision mode** or **JS browser mode** for the site |
| Paywalled content | No content in HTML without login | No workaround — use the site's official RSS if available |

**Rule of thumb:** If a site returns 401/403 or the AI gets 0 items — try vision mode first. If that also fails, check RSSHub (`rsshub.app`) and add that URL directly to newsLookup instead.

---

<!-- SECTION: Troubleshooting. Keep updated as new failure modes are discovered. Each entry should have: symptom → cause → fix. -->
## Troubleshooting

**Feeds are empty / AI returned 0 items**
- Check `AI_API_KEY` is set: `curl http://localhost:4000/health` → confirm `"ai"` is not `"disabled"`.
- Site may be JS-rendered — enable vision mode or JS browser mode in the UI.

**Vision mode fails / 0 items**
- Confirm `VISION_MODEL` is set and the model is pulled: `ollama list`
- Startup console warns by name if vision sites have no `VISION_MODEL` set
- Check `error.log` via `http://localhost:4000/error.log`
- Watch for these stage counters in the console:
  - `viewport X returned 0 item(s)` → vision AI not extracting items — check model response
  - `after URL match: 0` → title-to-link matching failing
  - `after date filter: 0` → `published_at` not being parsed — check timestamp format from vision AI

**All items filtered out by date**
- Check `TZ` is set correctly in `.env` (e.g. `TZ=Asia/Hong_Kong`)
- Items are dropped if `published_at` is empty or not today in the server's timezone

**Items in JSON but not appearing in XML**
- The publish window may be too narrow. Open the Settings tab, widen it, then Save & Apply.

**`Error: Cannot use import statement`**
- Confirm `node -v` ≥ 22 and `package.json` has `"type": "module"`.

**Port 4000 already in use**
- Change `PORT` in your `.env` file.

**Force re-extraction of a site**
- Delete `hashes/<slug>.txt` — the next poll treats the page as changed and re-runs extraction.

**Reset a site's history completely**
- Delete `feeds/<slug>.json` and `feeds/<slug>.xml` — the store starts fresh on the next poll.

**High memory on Raspberry Pi / low-spec machines**
- Only enable vision mode on sites that actually need it — Chromium uses ~150–200 MB per launch
- The poll queue is sequential so only one browser session runs at a time
- Text-mode sites never launch Puppeteer

---

<!-- SECTION: Dependencies. Keep in sync with package.json. Add a row if a new runtime dependency is added. -->
## Dependencies

| Package | Version | Purpose |
|---|---|---|
| `axios` | ^1.7.0 | HTTP client — page fetch + AI API calls |
| `cheerio` | ^1.0.0 | HTML parsing and cleaning |
| `puppeteer` | ^22.0.0 | Headless browser for vision mode screenshots |
| `eta` | ^4.6.0 | Template engine — renders the management UI |
| `dotenv` | ^16.0.0 | Loads `.env` into environment variables |
| `ollama` | >=0.5.18 | Ollama client library |

Node.js built-ins used: `node:crypto`, `node:http`, `node:fs`, `node:path`

---

*Part of the [newsLookup Gen2](https://github.com/Thomas-Leung-852/newsLookup-Gen2) ecosystem · Node.js · Ollama · cheerio · axios · Puppeteer*
