/*
 * FILE: public/js/app.js
 * LOADED BY: index.eta via <script src="/js/app.js">
 *            Must load AFTER the boot <script> in index.eta that sets
 *            window.DEFAULT_POLL_INTERVAL.
 *
 * PURPOSE:
 *   All client-side logic for the web-to-rss UI. No Eta expressions —
 *   pure static JS. Covers tab switching, modal open/close, form
 *   submission, site toggle/delete, settings save, feed URL copy,
 *   and the 3-second live queue + card sync loop.
 *
 * BOOT CONTRACT (set by inline <script> in index.eta):
 *   window.DEFAULT_POLL_INTERVAL — integer, e.g. 30
 *     Used by openAddModal() to reset the poll interval slider.
 *     Source: it.settings.pollIntervalMinutes at server render time.
 *
 * DOM IDS THIS FILE READS / WRITES (do not rename without updating here):
 *   Tabs       : #tab-sites, #tab-settings, .tab, .nav-btn
 *   Nav        : #nav-sites, #nav-settings, #fabAdd
 *   Toast      : #toast
 *   Modal      : #siteModal, #modalTitle, #nameGroup, #siteName,
 *                #siteUrl, #siteInterval, #siteIntervalDisplay,
 *                #pollNow, #useVision, #useJsBrowser, #jsBrowserGroup,
 *                #visionMobileGroup, #visionMobileDesktop, #visionMobileMobile,
 *                #requireUrlDate, #siteTimezone, #btnTestUrl, #spaResult
 *   Confirm    : #confirmOverlay, #confirmMsg
 *   Sites tab  : #queueBar, #queueMsg, #count-<slug>, #status-<slug>
 *   Settings   : #publishWindow, #pollInterval, #pollDisplay,
 *                #retryCount, #timeoutMinutes
 *
 * API ENDPOINTS CALLED:
 *   POST   /api/sites              — add site
 *   PATCH  /api/sites/:slug        — edit site / toggle enabled
 *   DELETE /api/sites/:slug        — delete site
 *   POST   /api/sites/test         — SPA detection test
 *   POST   /api/settings           — save settings
 *   GET    /api/queue              — poll queue status (every 3s)
 *   GET    /feeds                  — feed list for live card sync
 *
 * GOTCHAS:
 *   1. editingSlug === null means Add mode; any string means Edit mode.
 *      submitSite() branches on this — do not change the null sentinel.
 *   2. syncCardStats() derives slug client-side with the same regex as
 *      lib/sites.js toSlug(). If toSlug() changes server-side, update
 *      the regex here too: /[^a-z0-9]+/g → '-', strip leading/trailing.
 *   3. refreshQueueStatus() calls syncCardStats() when the queue was
 *      running OR just finished (lastQueueRunning flag). This ensures
 *      a final sync after polling completes.
 *   4. knownErrors{} deduplicates error toasts — only fires once per
 *      unique error string per slug. Reset to null when error clears.
 *   5. All mutating actions (add, edit, delete, toggle) call
 *      location.reload() after a short delay. There is no optimistic UI.
 *   6. testSiteUrl() auto-checks #useVision and fires its 'change' event
 *      if the page is detected as a SPA. onVisionChange() must be wired
 *      to that checkbox's onchange (done in _modal.eta).
 *   7. copyFeed() requires the Clipboard API (https context or localhost).
 *      Falls back to a manual-copy toast on failure.
 */

// ── State ────────────────────────────────────────────────────
let editingSlug  = null;
let deleteTarget = null;

// ── Tab switching ────────────────────────────────────────────
function switchTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('tab-' + name).classList.add('active');
  document.getElementById('nav-' + name).classList.add('active');
  document.getElementById('fabAdd').classList.toggle('hidden', name !== 'sites');
}

// ── Toast ────────────────────────────────────────────────────
function showToast(msg, type = 'ok') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'toast ' + type + ' show';
  setTimeout(() => t.classList.remove('show'), 2500);
}

// ── Poll interval formatter ──────────────────────────────────
function formatMinutes(m) {
  const h = Math.floor(m / 60);
  const min = m % 60;
  if (h === 0)   return min + ' min';
  if (min === 0) return h + ' hr';
  return h + ' hr ' + min + ' min';
}

// ── ADD modal ────────────────────────────────────────────────
function openAddModal() {
  editingSlug = null;
  document.getElementById('modalTitle').textContent           = 'Add Site';
  document.getElementById('siteName').value                   = '';
  document.getElementById('siteUrl').value                    = '';
  document.getElementById('pollNow').checked                  = false;
  document.getElementById('useVision').checked                = false;
  document.getElementById('useJsBrowser').checked             = false;
  document.getElementById('visionMobileDesktop').checked      = true;
  document.getElementById('requireUrlDate').value             = '';
  document.getElementById('siteTimezone').value               = '';
  document.getElementById('nameGroup').style.display          = '';
  document.getElementById('priorityGroup').style.display      = 'none';
  document.getElementById('siteName').disabled                = false;
  const defInterval = window.DEFAULT_POLL_INTERVAL;
  document.getElementById('siteInterval').value               = defInterval;
  document.getElementById('siteIntervalDisplay').textContent  = formatMinutes(defInterval);
  document.getElementById('siteModal').classList.remove('hidden');
  onVisionChange();
  clearSpaResult();
}

// ── EDIT modal ───────────────────────────────────────────────
function openEditModal(slug, url, interval, useVision, timezone, useJsBrowser, requireUrlDate, priority, visionMobile) {
  editingSlug = slug;
  document.getElementById('modalTitle').textContent           = 'Edit Site';
  document.getElementById('siteUrl').value                    = url;
  document.getElementById('pollNow').checked                  = false;
  document.getElementById('useVision').checked                = Boolean(useVision);
  document.getElementById('useJsBrowser').checked             = Boolean(useJsBrowser);
  document.getElementById('requireUrlDate').value             = requireUrlDate || '';
  document.getElementById('siteTimezone').value               = timezone || '';
  document.getElementById('nameGroup').style.display          = 'none';
  document.getElementById('priorityGroup').style.display      = '';
  document.getElementById('sitePriority').value               = priority || 3;
  document.getElementById('siteInterval').value               = interval;
  document.getElementById('siteIntervalDisplay').textContent  = formatMinutes(interval);
  // Restore vision mobile/desktop radio
  const isMobile = Boolean(visionMobile);
  document.getElementById('visionMobileDesktop').checked = !isMobile;
  document.getElementById('visionMobileMobile').checked  = isMobile;
  document.getElementById('siteModal').classList.remove('hidden');
  onVisionChange();
  clearSpaResult();
}

function closeModal() {
  document.getElementById('siteModal').classList.add('hidden');
  clearSpaResult();
}

// ── Vision / JsBrowser mutual visibility ─────────────────────
function onVisionChange() {
  const visionOn = document.getElementById('useVision').checked;
  document.getElementById('jsBrowserGroup').style.display    = visionOn ? 'none' : '';
  document.getElementById('visionMobileGroup').style.display = visionOn ? '' : 'none';
  if (visionOn) document.getElementById('useJsBrowser').checked = false;
}

// ── SPA detection test ───────────────────────────────────────
function clearSpaResult() {
  const el = document.getElementById('spaResult');
  el.className   = 'spa-result';
  el.textContent = '';
}

async function testSiteUrl() {
  const url = document.getElementById('siteUrl').value.trim();
  if (!url) { showToast('Enter a URL first', 'err'); return; }

  const btn    = document.getElementById('btnTestUrl');
  const result = document.getElementById('spaResult');

  btn.disabled       = true;
  btn.innerHTML      = '<span class="queue-spinner" style="width:12px;height:12px;border-width:2px"></span> Testing…';
  result.className   = 'spa-result';
  result.textContent = '';

  try {
    const res  = await fetch('/api/sites/test', {
      method : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body   : JSON.stringify({ url }),
    });
    const data = await res.json();

    if (!data.ok && data.error) {
      result.className   = 'spa-result err show';
      result.textContent = '⚠ ' + data.error;
    } else if (data.isSpa) {
      result.className = 'spa-result warn show';
      result.innerHTML = '⚠ JS-rendered page detected (' + data.articleLinks + ' links found) — <strong>Vision mode recommended</strong>';
      const cb = document.getElementById('useVision');
      if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change')); }
    } else {
      result.className = 'spa-result ok show';
      result.innerHTML = '✓ Static page detected (' + data.articleLinks + ' links found) — <strong>Text mode should work</strong>';
    }
  } catch (err) {
    result.className   = 'spa-result err show';
    result.textContent = '⚠ Test failed: ' + err.message;
  } finally {
    btn.disabled  = false;
    btn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg> Test URL';
  }
}

// ── Name validation ──────────────────────────────────────────
function validateNameField() {
  const val     = document.getElementById('siteName').value;
  const invalid = /[/\\:*?"<>|]/.test(val);
  document.getElementById('siteName').style.borderColor = invalid ? 'var(--danger)' : '';
  return !invalid && val.trim().length > 0;
}

// ── Submit Add / Edit ────────────────────────────────────────
async function submitSite() {
  const url            = document.getElementById('siteUrl').value.trim();
  const interval       = parseInt(document.getElementById('siteInterval').value, 10);
  const pollNow        = document.getElementById('pollNow').checked;
  const useVision      = document.getElementById('useVision').checked;
  const useJsBrowser   = document.getElementById('useJsBrowser').checked;
  const requireUrlDate = document.getElementById('requireUrlDate').value;
  const timezone       = document.getElementById('siteTimezone').value;
  const visionMobile   = document.getElementById('visionMobileMobile').checked;

  if (!url) { showToast('URL is required', 'err'); return; }

  if (editingSlug === null) {
    const name = document.getElementById('siteName').value.trim();
    if (!validateNameField()) { showToast('Invalid site name', 'err'); return; }
    const res  = await fetch('/api/sites', {
      method : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body   : JSON.stringify({ name, url, pollIntervalMinutes: interval, pollNow, useVision, useJsBrowser, requireUrlDate, timezone, visionMobile }),
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Error adding site', 'err'); return; }
  } else {
    const priority = parseInt(document.getElementById('sitePriority').value, 10);
    const res  = await fetch('/api/sites/' + encodeURIComponent(editingSlug), {
      method : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body   : JSON.stringify({ url, pollIntervalMinutes: interval, pollNow, useVision, useJsBrowser, requireUrlDate, timezone, priority, visionMobile }),
    });
    const data = await res.json();
    if (!res.ok) { showToast(data.error || 'Error updating site', 'err'); return; }
  }

  closeModal();
  showToast('✓ Saved', 'ok');
  setTimeout(() => location.reload(), 600);
}

// ── Toggle enable / disable ──────────────────────────────────
async function toggleSite(slug, enabled) {
  const res = await fetch('/api/sites/' + encodeURIComponent(slug), {
    method : 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body   : JSON.stringify({ enabled }),
  });
  if (!res.ok) { showToast('Error updating site', 'err'); return; }
  setTimeout(() => location.reload(), 300);
}

// ── Delete ───────────────────────────────────────────────────
function openDeleteConfirm(slug, name) {
  deleteTarget = slug;
  document.getElementById('confirmMsg').textContent =
    'Delete "' + name + '"? This will remove its JSON store and XML feed. This cannot be undone.';
  document.getElementById('confirmOverlay').classList.remove('hidden');
}
function closeConfirm() {
  document.getElementById('confirmOverlay').classList.add('hidden');
  deleteTarget = null;
}
async function confirmDelete() {
  if (!deleteTarget) return;
  const res = await fetch('/api/sites/' + encodeURIComponent(deleteTarget), { method: 'DELETE' });
  closeConfirm();
  if (!res.ok) { showToast('Error deleting site', 'err'); return; }
  showToast('✓ Deleted', 'ok');
  setTimeout(() => location.reload(), 600);
}

// ── Save settings ────────────────────────────────────────────
async function saveSettings() {
  const res = await fetch('/api/settings', {
    method : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body   : JSON.stringify({
      publishWindow      : document.getElementById('publishWindow').value,
      pollIntervalMinutes: parseInt(document.getElementById('pollInterval').value, 10),
      retryCount         : parseInt(document.getElementById('retryCount').value, 10),
      timeoutMinutes     : parseInt(document.getElementById('timeoutMinutes').value, 10),
      visionMobileDevice : document.getElementById('visionMobileDevice').value.trim(),
      showFeedThumbnails : (() => {
        const el = document.getElementById('showFeedThumbnails');
        if (!el) return true;
        // <select> with values "true"/"false"
        if (el.tagName === 'SELECT') return el.value === 'true';
        // <input type="checkbox">
        if (el.type === 'checkbox') return el.checked;
        return el.value === 'true';
      })(),
    }),
  });
  if (res.ok) showToast('✓ Settings saved', 'ok');
  else        showToast('Error saving settings', 'err');
}

// ── Copy feed URL ────────────────────────────────────────────
const copyIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

async function copyFeed(url, btn) {
  try {
    await navigator.clipboard.writeText(url);
    btn.classList.add('copied');
    btn.title     = 'Copied!';
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><polyline points="20 6 9 17 4 12"/></svg>';
    setTimeout(() => { btn.classList.remove('copied'); btn.title = 'Copy feed URL'; btn.innerHTML = copyIcon; }, 2000);
    showToast('✓ Feed URL copied', 'ok');
  } catch {
    showToast('Copy failed — select manually', 'err');
  }
}

// ── Site filter ──────────────────────────────────────────────
function filterSites(value) {
  document.querySelectorAll('#siteList .site-card').forEach(card => {
    const enabled = card.dataset.enabled === 'true';
    const show = value === 'all'
      || (value === 'enabled'  && enabled)
      || (value === 'disabled' && !enabled);
    card.style.display = show ? '' : 'none';
  });
}

// ── Poll queue status + live card sync ───────────────────────
let lastQueueRunning = false;
const knownErrors    = {};

function formatNextPoll(isoString) {
  if (!isoString) return null;
  const next  = new Date(isoString);
  const now   = new Date();
  const hhmm  = next.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const diffMs = next - now;
  if (diffMs < 0) return 'soon';
  const todayMidnight = new Date(now); todayMidnight.setHours(24, 0, 0, 0);
  if (next < todayMidnight) return 'Today ' + hhmm;
  return 'Tomorrow ' + hhmm;
}

// Derives a slug from a site name — must match toSlug() in lib/sites.js.
function nameToSlug(name) {
  return (name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

async function refreshQueueStatus() {
  try {
    const res  = await fetch('/api/queue');
    const data = await res.json();
    const bar  = document.getElementById('queueBar');
    const msg  = document.getElementById('queueMsg');

    if (data.running || data.pending > 0) {
      bar.classList.remove('hidden');
      if (data.running && data.pending > 0) {
        const pendingNames = (data.pendingNames || []).join(', ');
        msg.textContent = 'Polling: ' + data.current + ' — queued: ' + pendingNames;
      } else if (data.running) {
        msg.textContent = 'Polling: ' + data.current;
      } else {
        msg.textContent = (data.pendingNames || []).join(', ') + ' queued…';
      }
    } else {
      bar.classList.add('hidden');
    }

    // Update next poll time on each card
    if (data.nextPollTimes) {
      for (const [slug, isoTime] of Object.entries(data.nextPollTimes)) {
        const el = document.getElementById('next-poll-' + slug);
        if (el) el.textContent = 'Next poll: ' + (formatNextPoll(isoTime) || '—');
      }
    }

    // Dim the card currently being polled — block all interactions via CSS.
    // Restored automatically when polling finishes and data.current is null.
    const currentSlug = data.running && data.current ? nameToSlug(data.current) : null;
    document.querySelectorAll('#siteList .site-card').forEach(card => {
      const isPolling = currentSlug && card.dataset.slug === currentSlug;
      card.classList.toggle('polling', Boolean(isPolling));
    });

    if (data.running || data.pending > 0 || lastQueueRunning) await syncCardStats();
    lastQueueRunning = data.running || data.pending > 0;
  } catch {}
}

async function syncCardStats() {
  try {
    const res   = await fetch('/feeds');
    const feeds = await res.json();
    for (const feed of feeds) {
      const slug     = feed.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const countEl  = document.getElementById('count-'  + slug);
      const statusEl = document.getElementById('status-' + slug);
      if (countEl) countEl.textContent = '📦 ' + feed.stored.toLocaleString() + ' items';

      if (feed.lastError) {
        if (knownErrors[slug] !== feed.lastError) {
          knownErrors[slug] = feed.lastError;
          showToast('⚠️ ' + feed.name + ' — poll failed. Check error.log for details.', 'err');
        }
        if (statusEl) { statusEl.textContent = '● Error'; statusEl.className = 'badge badge-err'; }
      } else {
        if (knownErrors[slug]) knownErrors[slug] = null;
        if (statusEl && feed.ready) { statusEl.textContent = '● Ready'; statusEl.className = 'badge badge-ok'; }
      }
    }
  } catch {}
}

setInterval(refreshQueueStatus, 3000);
refreshQueueStatus();

// Initialise the Settings tab poll interval display — cannot be done inline in
// the template because formatMinutes() is defined here in app.js which loads
// after the template is parsed.
document.getElementById('pollDisplay').textContent = formatMinutes(window.DEFAULT_POLL_INTERVAL);
