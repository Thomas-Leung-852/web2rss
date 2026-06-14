/**
 * server.js
 * ──────────────────────────────────────────────────────────────────────────────
 * Generic AI-powered web → RSS converter for newsLookup Gen2.
 *
 * Key design:
 *  - sites.json       = managed via UI — no hardcoded sites
 *  - Sidecar JSON     = source of truth per site (365 days / 5 000 items)
 *  - XML              = publish-only, regenerated from JSON via publishWindow
 *  - GUID             = SHA-256(url).slice(0,32), isPermaLink="false"
 *  - Sequential poll queue with retry, timeout, error.log
 *  - Live settings    = app_setting.json (no restart needed)
 *  - UI               → http://localhost:4000/
 *
 * 100% ES6 — no CommonJS.
 * npm install axios cheerio puppeteer
 * export AI_API_KEY=your_key
 * node server.js
 * ──────────────────────────────────────────────────────────────────────────────
 */

import { createServer }               from 'node:http';
import { mkdirSync, readFileSync,
         existsSync }                from 'node:fs';
import { extname, join }             from 'node:path';
import { CONFIG }                    from './config.js';
import { loadSettings }              from './lib/settings.js';
import { loadSites }                 from './lib/sites.js';
import { enqueue,
         rescheduleAll }             from './lib/poller.js';
import { handleApi }                 from './routes/api.js';
import { handleFeeds }               from './routes/feeds.js';
import { closeSharedBrowser }        from './lib/vision.js';

// ── Static file handler ───────────────────────────────────────────────────────
// Serves public/css/*.css and public/js/*.js as plain static assets.
// GOTCHA: only .css and .js are whitelisted — add extensions here if needed.
const STATIC_MIME = {
  '.css': 'text/css',
  '.js' : 'application/javascript',
};

function handleStatic(req, res, urlPath) {
  const ext = extname(urlPath);
  if (!STATIC_MIME[ext]) return false;
  const filePath = join(process.cwd(), 'public', urlPath);
  if (!existsSync(filePath)) return false;
  res.writeHead(200, {
    'Content-Type' : STATIC_MIME[ext],
    'Cache-Control': 'public, max-age=3600',   // browsers cache CSS/JS for 1 hour
  });
  res.end(readFileSync(filePath));
  return true;
}

// ── Boot ──────────────────────────────────────────────────────────────────────

mkdirSync(CONFIG.feedsDir,  { recursive: true });
mkdirSync(CONFIG.hashesDir, { recursive: true });

// ── HTTP server ───────────────────────────────────────────────────────────────

createServer(async (req, res) => {
  const urlPath = req.url.split('?')[0];
  const method  = req.method.toUpperCase();

  try {
    if (      handleStatic(req, res, urlPath))         return;
    if (await handleApi(req, res, urlPath, method))   return;
    if (      handleFeeds(req, res, urlPath))          return;
  } catch (err) {
    console.error('[server] unhandled error:', err);
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Internal server error');
    return;
  }

  // Fallback — redirect everything else to the UI
  res.writeHead(302, { Location: '/' });
  res.end();

}).listen(CONFIG.serverPort, () => {
  const { pollIntervalMinutes, publishWindow } = loadSettings();
  const sites = loadSites();

  console.log('─────────────────────────────────────────────────────────────');
  console.log(`[server] UI      → http://localhost:${CONFIG.serverPort}/`);
  console.log(`[server] Feeds   → http://localhost:${CONFIG.serverPort}/feeds`);
  console.log(`[server] Health  → http://localhost:${CONFIG.serverPort}/health`);
  console.log('─────────────────────────────────────────────────────────────');
  console.log(`Publish window : ${publishWindow}`);
  console.log(`Default poll   : every ${pollIntervalMinutes} min`);
  console.log(`Sites loaded   : ${sites.length} (${sites.filter(s => s.enabled).length} enabled)`);
  console.log(`AI model       : ${CONFIG.ai.enabled ? CONFIG.ai.model : 'DISABLED (set AI_API_KEY)'}`);
  console.log(`Vision model   : ${CONFIG.vision.enabled ? CONFIG.vision.model : 'DISABLED (set VISION_MODEL)'}`);
  console.log('─────────────────────────────────────────────────────────────');

  const visionSites = sites.filter(s => s.enabled && s.useVision);
  if (visionSites.length > 0 && !CONFIG.vision.enabled) {
    console.warn(`[WARN] ${visionSites.length} site(s) have vision mode ON but VISION_MODEL is not set!`);
    console.warn(`       Sites: ${visionSites.map(s => s.name).join(', ')}`);
    console.warn(`       Set VISION_MODEL=qwen2.5vl:7b (or any multimodal Ollama model) to enable.`);
  }
});

// ── Startup: schedule timers and enqueue all enabled sites ───────────────────

rescheduleAll();
for (const site of loadSites().filter(s => s.enabled)) enqueue(site);

// ── Graceful shutdown ─────────────────────────────────────────────────────────
// Closes the shared Puppeteer browser cleanly on SIGTERM / SIGINT so Chromium
// processes don't linger after the server stops.
async function shutdown(signal) {
  console.log(`[server] ${signal} received — shutting down`);
  await closeSharedBrowser();
  process.exit(0);
}
process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT',  () => shutdown('SIGINT'));
