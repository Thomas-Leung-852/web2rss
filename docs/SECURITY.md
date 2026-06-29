# Security Policy

## Overview
This application is built using **Node.js** (raw `node:http` — no Express framework), **JSON sidecar files** (no SQLite), **Puppeteer/Chromium**, and integrates both **local (Ollama) and cloud-based LLM APIs**. Because vibe coding involves rapid prototyping and AI-assisted development, this security policy outlines how to maintain a strong security posture without killing development velocity.

---

## Supported Versions

Only the latest major version is actively supported with security patches.

| Version | Supported          |
| ------- | ------------------ |
| v1.x.x  | :white_check_mark: |
| < v1.0  | :x:                |

---

## Reporting a Vulnerability

If you find a security vulnerability, **please do not open a public GitHub issue.** Report vulnerabilities privately by emailing **[YOUR-EMAIL@EXAMPLE.COM]**. We aim to acknowledge your report within 48 hours and provide a timeline for a fix.

---

## Core Security Safeguards

### 1. Data & LLM Integrity

#### Prompt Injection
Scraped page content is attacker-controlled. Never concatenate raw scraped text directly into prompts.

**Implemented:** `lib/ai.js` wraps all page content and item lists in explicit delimiters with untrusted-data framing:
```
===BEGIN PAGE CONTENT===
<scraped content here>
===END PAGE CONTENT===
```
Before embedding in prompts, titles/URLs are sanitised via `sanitiseForPrompt()` — strips newlines, quotes, limits to 200 chars.

#### LLM Output Sanitisation
LLM responses are untrusted. All string fields returned by the model must be sanitised before entering the store or the UI.

**Implemented:** Both `lib/vision.js` (`extractItemsWithVision`) and `lib/ai.js` (`extractItemsWithAI`) sanitise every field:
- `title`, `summary`, `published_at` — `stripTags()`: strips HTML tags, collapses whitespace
- `image_url`, `url` — `safeUrl()`: only passes `http://` or `https://` absolute URLs; `javascript:`, `data:`, and relative paths are blanked. Items with a blank `url` are dropped entirely.

#### Local vs. Cloud Data
- **Ollama (Local):** The local Ollama instance (`http://localhost:11434`) must be firewalled and not exposed to the public internet. The SSRF guard in `lib/poller.js` blocks site URLs from targeting localhost — but Ollama's own network binding must be secured at the OS/firewall level.
- **Cloud Models:** Scraped HTML passed to cloud models is sanitised by `cleanHtml()` in `lib/ai.js` before transmission. Do not add user PII to prompts.

  `cleanHtml()` sanitisation verified:
  - `<script>`, `<style>`, `<noscript>` tags and their full content are removed by cheerio's `.remove()` before any text is extracted — script bodies (including delimiter-injection attempts in comments) never reach the prompt.
  - `data:` URIs in `<img src>` are blocked by an explicit `startsWith('data:')` guard.
  - `javascript:` URIs in `<img src>` and `<a href>` are now also blocked — they are stripped from the markdown output before it enters the prompt (added in this session).

#### SSRF (Server-Side Request Forgery)
User-supplied site URLs and scraper-extracted article URLs are fetched by Axios and Puppeteer. Without guards, an attacker with UI access could supply internal addresses.

**Implemented:** `assertSafeUrl()` in `lib/poller.js` throws before any outbound fetch if the URL:
- Is not `http:` or `https:`
- Resolves to loopback (`127.x`, `::1`), RFC 1918 ranges (`10.x`, `172.16–31.x`, `192.168.x`), link-local (`169.254.x` — cloud metadata endpoint), IPv6 link-local (`fe80:`), or the literal string `localhost`

Applied at all four fetch points: vision path (Puppeteer), JS browser path (Puppeteer), text/Axios path, and `fetchLeadImage()`.

---

### 2. File System Security

This app uses JSON sidecar files (`feeds/<slug>.json`, `hashes/<slug>.txt`) as its data store — there is no SQL database. The relevant attack surface is **path traversal** via `slug` and `guid` URL parameters.

#### Path Traversal in Static File Handler
**Implemented:** `handleStatic()` in `server.js` strips the leading `/` from `urlPath` before calling `resolve()`, then confirms the resolved path starts with `PUBLIC_DIR` before reading. Only `.css` and `.js` extensions are served.

#### Slug and GUID Input Validation (`routes/api.js`)
**Implemented:** Two format validators added to `routes/api.js`:

```javascript
// Slugs: lowercase alphanumeric + hyphens, 1–200 chars (matches toSlug() output)
const isValidSlug = (s) => typeof s === 'string' && /^[a-z0-9-]{1,200}$/.test(s);

// GUIDs: MD5 hex digest — exactly 32 hex characters
const isValidGuid = (s) => typeof s === 'string' && /^[a-f0-9]{32}$/i.test(s);
```

Applied at all six slug-bearing routes (PATCH and DELETE `/api/sites/:slug`; GET, GET, PATCH, DELETE `/api/feeds/:slug/items[/:guid]`). Invalid values return HTTP 400 before any site lookup or file operation.

**Note on actual path traversal risk:** All slug-based file operations already go through `sites.find(s => toSlug(s.name) === slug)` — if the slug doesn't match a known site, a 404 is returned and no file path is constructed from the raw slug value. File paths are always derived from `site.name` (loaded from the trusted `sites.json`), never from the raw URL parameter. The format validation above is defense-in-depth that fails fast and keeps unexpected values out of logs.

#### API Request Body Validation (`routes/api.js`)

**Implemented:** `validateSiteBody()` and `validateSettingsBody()` helpers validate all accepted fields before any store write.

**Site body (`POST /api/sites`, `PATCH /api/sites/:slug`):**

| Field | Validation |
|---|---|
| `name` | String, 1–200 chars |
| `url` | Must start with `http` |
| `pollIntervalMinutes` | Integer 30–1440 |
| `timezone` | Must be in `Intl.supportedValuesOf('timeZone')` allowlist (Node v18+ full-icu); empty string allowed |
| `requireUrlDate` | Must be one of: `''`, `'none'`, `'YYYY/MM/DD'`, `'YYYY/M/D'`, `'YYYY/MM'`, `'YYYY'`, `'DD-Mon-YYYY'`, `'any'` |
| `priority` | Integer 1–5 |

Invalid values return HTTP 400 before any site lookup or file operation. Both handlers use an explicit field allowlist when constructing the site object — extra JSON fields in the request body are not written to `sites.json`.

**Settings body (`POST /api/settings`):**

| Field | Validation |
|---|---|
| `publishWindow` | Must be one of: `'1w'`, `'2w'`, `'1m'`, `'6m'`, `'12m'` |
| `pollIntervalMinutes` | Integer 30–1440 |
| `retryCount` | Integer 0–2 |
| `timeoutMinutes` | Integer 2–30 |
| `showFeedThumbnails` | Must be boolean |
| `visionMobileDevice` | Must be in `KNOWN_DEVICES` list from `lib/settings.js` |

`saveSettings()` in `lib/settings.js` also uses an explicit field allowlist when writing to `app_setting.json`, as a final safety net independent of route-layer validation.

#### XML Encoding in `rss.js`
**Verified:** `buildRssXml()` in `lib/rss.js` applies `escXml()` to all string fields before writing into RSS XML. `escXml()` encodes all five XML special characters (`&`, `<`, `>`, `"`, `'`). Coverage confirmed:

| Field | Placement | Escaped |
|---|---|---|
| `title`, `summary` | Text content | `escXml()` ✅ |
| `url` | `<link>` text content | `escXml()` ✅ |
| `image_url` | `url="..."` attributes | `escXml()` ✅ |
| `site.name`, `site.url` | Channel `<title>` / `<link>` | `escXml()` ✅ |
| `feedUrl` | `href="..."` on `<atom:link>` | `escXml()` ✅ |
| `guid` | Text content — not escaped | Safe: MD5 hex, never user input ✅ |
| `ttl` | Text content — not escaped | Safe: integer from app settings ✅ |
| `pubDate` | Text content — not escaped | Safe: `new Date().toUTCString()` ✅ |

#### Data Directory Permissions
**Implemented:** `feeds/` and `hashes/` are created by `setup-linux.sh` with `chmod 700` — owner-only read/write/execute. This prevents other OS users on the same machine from reading scraped article data or page hashes directly from the filesystem.

Note: this applies to Linux/RPi only. On Windows, NTFS inherits ACLs from the parent directory — ensure the project folder is not under a publicly readable path (e.g. `C:\Users\Public`).

---

### 3. HTTP Security Headers

This app uses raw `node:http` — there is no Express framework, so `helmet()` cannot be used directly. Security headers are applied manually.

**Implemented:** `withSecurity()` in `server.js` merges the following headers into every `res.writeHead()` call across `server.js`, `routes/api.js`, and `routes/feeds.js`:

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'`; `unsafe-inline` retained for Eta boot script and inline styles |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `SAMEORIGIN` |
| `X-XSS-Protection` | `0` (CSP is the real guard) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

**To tighten CSP:** Replace `unsafe-inline` with nonces on the Eta boot `<script>` block and inline styles when those are refactored.

---

### 4. Rate Limiting

This app uses raw `node:http`. Rate limiting is implemented as an in-memory token bucket — no external dependency.

**Implemented:** `rateLimit()` in `routes/api.js` — resets per IP per 60-second window. Returns HTTP 429 with `Retry-After: 60`.

| Route | Limit | Reason |
|---|---|---|
| `POST /api/sites/test` | 5 / 60s | Axios fetch + Cheerio parse per call |
| `POST /api/sites` | 20 / 60s | Can trigger Puppeteer poll via `pollNow` |
| `PATCH /api/sites/:slug` | 20 / 60s | Can trigger poll + `regenerateXml` |
| `DELETE /api/sites/:slug` | 20 / 60s | `unscheduleSite` + 3 file deletes |
| `POST /api/settings` | 10 / 60s | `regenerateXml` for every site |
| `GET /api/feeds/:slug/items/all` | 30 / 60s | Full store sort into memory |
| `GET /api/feeds/:slug/items` | 60 / 60s | Full store read per call |
| `PATCH /api/feeds/:slug/items/:guid` | 30 / 60s | `saveStore` + `regenerateXml` |
| `DELETE /api/feeds/:slug/items/:guid` | 30 / 60s | `saveStore` + `regenerateXml` |

Unguarded (intentional — read-only, no side effects): `GET /`, `GET /error.log`, `GET /api/queue`, `GET /api/sites`.

**Note:** The token bucket resets on server restart. For persistent rate limiting across restarts, replace with a Redis-backed store.

---

### 5. Template Output Escaping

**Implemented:** All user-influenced strings in Eta templates use `it.esc()` — an HTML-escape helper passed into every template render. This prevents XSS from site names, URLs, timezones, and other stored values reaching the browser unescaped.

**Convention:** Use `<%~ it.esc(value) %>` (raw output + manual escape) for values in HTML attributes, especially `onclick` arguments. Never use `<%= value %>` directly for user-supplied strings in attributes.

Numeric fields (e.g. `pollIntervalMinutes`) are guarded with `parseInt(..., 10) || fallback` before rendering into `onclick` arguments or `<input value=`.

#### Script-Context Rendering (`public/index.eta`)

`<%= %>` in Eta is the **raw output** tag — it does not HTML-escape. Values rendered into a `<script>` block must be JS-safe, not just HTML-safe.

**Implemented:** The boot `<script>` in `public/index.eta` casts all values to primitive types before output:

```html
<script>
  window.DEFAULT_POLL_INTERVAL = <%= Number(it.settings.pollIntervalMinutes) || 30 %>;
  window.SHOW_FEED_THUMBNAILS  = <%= it.settings.showFeedThumbnails === true %>;
</script>
```

`Number()` and `=== true` ensure the only possible outputs are a finite integer or the literal `true`/`false` — never an arbitrary string.

**Rule for future additions:** If a string value ever needs to be seeded into a `<script>` block, use `JSON.stringify()` with `</script>`-injection protection:

```html
<script>
  window.SOME_STRING = <%~ JSON.stringify(String(it.settings.someField || ''))
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026') %>;
</script>
```

The `.replace()` calls prevent `</script>` tag injection inside a JSON string value.

---

### 6. Puppeteer / Chromium Sandbox

**Implemented:** `--no-sandbox` and `--disable-setuid-sandbox` are now gated behind `CONFIG.puppeteer.noSandbox` in `config.js` rather than passed unconditionally. The flag is enabled only where required:

```javascript
// config.js
noSandbox: process.env.PUPPETEER_NO_SANDBOX === 'true' || process.arch === 'arm64',
```

`setup-linux.sh` appends `PUPPETEER_NO_SANDBOX=true` to `.env` only when running on ARM64 (RPi). On x86_64 Linux and Windows the flag is not set, so Chromium runs with full renderer sandbox isolation.

Both `screenshotPage()` and `fetchRenderedText()` in `lib/vision.js` now spread the args conditionally:

```javascript
args: [
  ...(CONFIG.puppeteer.noSandbox ? ['--no-sandbox', '--disable-setuid-sandbox'] : []),
  '--disable-gpu',
  '--disable-dev-shm-usage',
  ...
]
```

To force sandbox-off on a non-ARM64 machine (e.g. a CI container without user namespaces), set `PUPPETEER_NO_SANDBOX=true` in `.env` explicitly.

---

### 7. Dependency & Secret Management

#### No Hardcoded Secrets
**Implemented:** `AI_API_KEY` and all API keys are written to `.env` by setup scripts and loaded via `dotenv` in `config.js`. `.env`, `app_setting.json`, `sites.json`, and `error.log` are all gitignored. Templates (`*.template`) are committed instead of live files.

#### Automated Scanning
**Documented:** Run `npm audit` before every release — fix or explicitly accept any high/critical findings before tagging. Puppeteer and its bundled Chromium binary are a large attack surface; keep them updated and check for Chromium CVEs on each release.

Enable GitHub Dependabot by adding `.github/dependabot.yml` to the repository:

```yaml
version: 2
updates:
  - package-ecosystem: "npm"
    directory: "/"
    schedule:
      interval: "weekly"
    open-pull-requests-limit: 5
```

This will open automated PRs for outdated dependencies on a weekly schedule. Review and merge promptly for security-relevant updates.

#### Uninstall Scripts
**Verified:** Both `uninstall-linux.sh` and `uninstall-windows.ps1` remove the following on uninstall (confirmed by code review):

| File / Directory | Contains | Removed by |
|---|---|---|
| `.env` | `AI_API_KEY` and all secrets | Step 5 (Linux) / Step 3 (Windows) |
| `.env.bak` | Previous `.env` contents | Same step |
| `feeds/` | All scraped article data | Step 6 (Linux) / Step 4 (Windows) |
| `hashes/` | Page hash files and screenshots | Same step |
| `error.log` | May contain URLs and stack traces | Same step |

The `feeds/` and `hashes/` removals are gated behind a confirmation prompt with an explicit "This cannot be undone" warning. `.env` removal is unconditional once the user confirms the overall uninstall — this is correct since the key has no value without the app.

---

### 8. CORS

This app binds to `localhost:4000` by default — no CORS headers are set, which is correct and safe for local-only deployment. Browsers will not send cross-origin requests to a localhost-only server from a remote origin.

**If exposing on LAN** (e.g. Raspberry Pi accessible to other devices on the network), CORS must be configured explicitly. Do **not** use `Access-Control-Allow-Origin: *` — this would allow any page on the network to make authenticated requests to the app.

Instead, add an allowlist to `server.js`:

```javascript
const ALLOWED_ORIGINS = (process.env.CORS_ALLOWED_ORIGINS || '')
  .split(',').map(o => o.trim()).filter(Boolean);

function corsHeaders(req) {
  const origin = req.headers['origin'];
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    return { 'Access-Control-Allow-Origin': origin };
  }
  return {};
}
```

Then merge `corsHeaders(req)` into each `res.writeHead()` call alongside `withSecurity()`.

Set the allowed origins in `.env`:
```
CORS_ALLOWED_ORIGINS=http://192.168.1.50,http://my-pi.local
```

**Note:** `.env` is gitignored — never commit origin values. If `CORS_ALLOWED_ORIGINS` is unset (default), no `Access-Control-Allow-Origin` header is emitted, which is the safe default for localhost-only use.

---

## Release Checklist

Before tagging a release:
- [ ] Run `npm audit` — fix or explicitly document any high/critical findings before tagging
- [ ] Check Puppeteer/Chromium version for known CVEs
- [ ] Review any open Dependabot PRs — merge security-relevant updates before release
- [ ] Verify `.env`, `feeds/`, `hashes/`, `error.log` are in `.gitignore`
- [ ] Confirm no API keys appear in any committed file
- [ ] Test `assertSafeUrl()` still blocks `localhost`, `169.254.x`, `192.168.x`
- [ ] If LAN exposure is enabled, confirm `CORS_ALLOWED_ORIGINS` is set correctly in `.env` and is not `*`
