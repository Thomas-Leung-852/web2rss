// config.js — All env vars + tuneable constants
// dotenv loads .env (if present) before anything else reads process.env.
// ES-module compatible: dotenv/config is the side-effect import form.
import 'dotenv/config';
import { existsSync } from 'node:fs';

export const CONFIG = {

  // ── Server ───────────────────────────────────────────────
  serverPort : Number(process.env.PORT) || 4000,

  // ── File paths ───────────────────────────────────────────
  feedsDir       : './feeds',
  hashesDir      : './hashes',
  errorLogPath    : './error.log',
  errorLogMaxLines: Number(process.env.ERROR_LOG_MAX_LINES) || 500,
  appSettingPath : './app_setting.json',
  sitesPath      : './sites.json',

  // ── Data retention ───────────────────────────────────────
  maxRetentionDays : 365,
  maxItemsPerFeed  : 5000,

  // ── Content-type ignore list ─────────────────────────────
  // Used by applyIgnoreList() in lib/ai.js
  ignoreTypes : ['video', 'podcast', 'audio', 'gallery', 'slideshow', 'live-blog'],

  // ── Text AI model ────────────────────────────────────────
  ai: {
    // empty string → web scraper only, no AI filtering
    // 'ollama'     → local AI model
    // '{valid key}'→ cloud AI model
    enabled : Boolean(process.env.AI_API_KEY),
    apiKey  : process.env.AI_API_KEY  || '',
    model   : process.env.AI_MODEL    || 'gpt-oss:20b',
    baseUrl : process.env.AI_BASE_URL || 'http://localhost:11434',
  },

  // ── Puppeteer ────────────────────────────────────────────
  puppeteer: {
    // On ARM64 (RPi / Apple Silicon), Puppeteer's bundled Chrome is x86_64
    // only and cannot run. Use the system Chromium instead.
    // Auto-detects: chromium-browser (older RPi OS) or chromium (newer Ubuntu/Debian).
    // Install:  sudo apt-get install -y chromium-browser   # older RPi OS
    //           sudo apt-get install -y chromium           # newer Ubuntu/Debian
    executablePath: process.arch !== 'arm64'
      ? undefined
      : existsSync('/usr/bin/chromium-browser') ? '/usr/bin/chromium-browser'
      : existsSync('/usr/bin/chromium')         ? '/usr/bin/chromium'
      : '/usr/bin/chromium-browser', // last resort default

    // --no-sandbox is required on ARM64/RPi (kernel lacks user namespaces)
    // but weakens renderer isolation on Linux PC and Windows — only enable
    // where necessary. Set PUPPETEER_NO_SANDBOX=true in .env to force it on;
    // auto-enabled on ARM64 even without the env var.
    noSandbox: process.env.PUPPETEER_NO_SANDBOX === 'true' || process.arch === 'arm64',
  },

  // ── Vision AI model ──────────────────────────────────────
  vision: {
    apiKey                : process.env.AI_VISION_API_KEY  || 'ollama',
    model                 : process.env.VISION_MODEL       || '',
    baseUrl               : process.env.AI_VISION_BASE_URL || 'http://localhost:11434',
    enabled               : Boolean(process.env.VISION_MODEL),
    desktopViewportCount  : 3,    // default viewports for desktop vision mode
    mobileViewportCount   : 5,    // default viewports for mobile vision mode
    defaultMobileDevice   : 'iPhone 15 Pro', // Puppeteer KnownDevices key
    viewportWidth         : 1280, // px — desktop only; mobile uses device emulation
    viewportHeight        : 900,  // px — desktop only; also used as scroll step
    // Screenshot compression quality sent to the vision model.
    // 1.0 = no compression (original PNG).
    // <1.0 = convert to JPEG at quality × 100 before sending (e.g. 0.5 → JPEG q50).
    // Valid range: 0.4–0.99. Values outside this range are silently clamped.
    // Lower values reduce memory pressure on constrained devices (e.g. RPi 5).
    imageQuality  : Math.min(0.99, Math.max(0.4,
                      Number(process.env.VISION_IMAGE_QUALITY) || 0.5)),
  },
};

// How many days of sidecar JSON history to retain
export const WINDOW_DAYS = 365;

// ── Site priority ────────────────────────────────────────────────────────────
// Tiers: 1=Very High, 2=High, 3=Normal, 4=Low, 5=Can Wait
export const PRIORITY_DEFAULT = 3;
export const PRIORITY_MIN     = 1;
export const PRIORITY_MAX     = 5;
