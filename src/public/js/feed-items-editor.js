/*
 * FILE: public/js/feed-items-editor.js
 * LOADED BY: index.eta via <script src="/js/feed-items-editor.js">
 *            Must load AFTER app.js (depends on showToast()).
 *
 * PURPOSE:
 *   All client-side logic for the Feed Items Editor overlay.
 *   Paginated item list (50/page) with:
 *     - keyword search (across full feed via lightweight index)
 *     - duplicate title detection (across full feed)
 *     - inline published_at date editing
 *     - individual delete with confirmation
 *
 * DOM IDS THIS FILE OWNS:
 *   #feedItemsModal   — overlay root
 *   #fieTitle         — panel title
 *   #fieSubtitle      — item count / page info
 *   #fieSearchInput   — keyword search input
 *   #fieDupBtn        — duplicate filter toggle button
 *   #fieThumbBtn      — thumbnail show/hide toggle button
 *   #fieList          — scrollable item rows container
 *   #fiePagination    — pagination bar wrapper
 *   #fiePrevBtn       — previous page button
 *   #fieNextBtn       — next page button
 *   #fiePageInfo      — "X / Y" page counter label
 *
 * API ENDPOINTS CALLED:
 *   GET    /api/feeds/:slug/items/all            — lightweight index (guid+title+date)
 *   GET    /api/feeds/:slug/items?page=&limit=50 — paginated full item list
 *   PATCH  /api/feeds/:slug/items/:guid          — update published_at
 *   DELETE /api/feeds/:slug/items/:guid          — delete item
 *
 * FILTER ARCHITECTURE:
 *   On panel open, /items/all is fetched once and cached in fieIndex[].
 *   Keyword search and dup detection run against fieIndex[] (instant, no API).
 *   When a filter is active:
 *     - matching GUIDs are stored in fieFilteredGuids (Set)
 *     - paginated list fetches still go to /items?page= but items not in
 *       fieFilteredGuids are hidden — this keeps the full item detail
 *       (url, image, etc.) without a separate filtered endpoint
 *     - subtitle shows "N matches" instead of page info
 *     - pagination is hidden when filter results fit on one page
 *   When no filter: normal pagination mode.
 *
 * DUPLICATE DETECTION:
 *   Titles are normalised (lowercase, strip punctuation, collapse spaces).
 *   Items sharing the same normalised title are grouped.
 *   In dup mode only groups of 2+ are shown; each group gets a colour band
 *   so pairs are visually obvious on mobile.
 */

// ── Module state ──────────────────────────────────────────────
const fieState = {
  slug         : null,
  siteName     : null,
  page         : 1,
  totalPages   : 1,
  total        : 0,
  loading      : false,
  filterKeyword    : '',
  filterDup        : false,
  filterCaseSensitive: false,
  showThumbs   : true,   // S2-4: per-session thumbnail visibility
};

// Lightweight index cache: [{ guid, title, published_at }]
let fieIndex          = [];
// Active filter result: Set of guid strings, or null when no filter
let fieFilteredGuids  = null;
// Dup group colours: guid → colour CSS var index (0–4)
let fieDupColours     = {};

const FIE_LIMIT = 50;

// ── Open / close ──────────────────────────────────────────────
function openFeedItems(slug, siteName) {
  fieState.slug          = slug;
  fieState.siteName      = siteName;
  fieState.page          = 1;
  fieState.filterKeyword = '';
  fieState.filterDup     = false;
  fieIndex               = [];
  fieFilteredGuids       = null;
  fieDupColours          = {};

  // S2-4: initialise thumbnail toggle from global setting (set in Sprint 3);
  // fall back to true so thumbnails are on by default.
  fieState.showThumbs = (typeof window.SHOW_FEED_THUMBNAILS !== 'undefined')
    ? Boolean(window.SHOW_FEED_THUMBNAILS)
    : true;
  fieApplyThumbClass();

  document.getElementById('fieTitle').textContent = siteName + ' — Feed Items';
  document.getElementById('fieSearchInput').value = '';
  document.getElementById('fieClearBtn').style.display = 'none';
  document.getElementById('fieCaseBtn').classList.remove('active');
  document.getElementById('fieDupBtn').classList.remove('active');
  fieState.filterCaseSensitive = false;
  document.getElementById('feedItemsModal').classList.remove('hidden');

  // Fetch index + first page in parallel
  fieFetchIndex();
  fieFetchPage(1);
}

function closeFeedItems() {
  document.getElementById('feedItemsModal').classList.add('hidden');
  fieState.slug = null;
}

// ── Lightweight index fetch (for filters) ─────────────────────
async function fieFetchIndex() {
  try {
    const res  = await fetch(`/api/feeds/${encodeURIComponent(fieState.slug)}/items/all`);
    if (!res.ok) return;
    const data = await res.json();
    fieIndex   = data.items || [];
  } catch { /* silent — filters just won't work */ }
}

// ── Fetch a paginated page ────────────────────────────────────
async function fieFetchPage(page) {
  if (fieState.loading) return;
  fieState.loading = true;

  const list = document.getElementById('fieList');
  list.innerHTML = '<div class="fie-state"><div class="fie-spinner"></div><span>Loading…</span></div>';
  fieSetPagination(page, fieState.totalPages);

  try {
    const res  = await fetch(
      `/api/feeds/${encodeURIComponent(fieState.slug)}/items?page=${page}&limit=${FIE_LIMIT}`
    );
    if (!res.ok) throw new Error((await res.json()).error || 'Request failed');
    const data = await res.json();

    fieState.page       = data.page;
    fieState.totalPages = data.totalPages;
    fieState.total      = data.total;

    fieRenderItems(data.items);
    fieUpdateSubtitle();
    fieSetPagination(data.page, data.totalPages);
  } catch (err) {
    list.innerHTML =
      `<div class="fie-state"><span style="color:var(--danger)">⚠ ${err.message}</span></div>`;
  } finally {
    fieState.loading = false;
  }
}

// ── Filter: keyword search ────────────────────────────────────
function fieOnSearch() {
  const raw = document.getElementById('fieSearchInput').value.trim();
  // Minimum 2 characters before triggering search
  const kw = raw.length >= 2
    ? (fieState.filterCaseSensitive ? raw : raw.toLowerCase())
    : '';
  fieState.filterKeyword = kw;
  fieState.filterDup     = false;
  document.getElementById('fieDupBtn').classList.remove('active');
  document.getElementById('fieClearBtn').style.display = raw ? 'flex' : 'none';
  fieApplyFilter();
}

function fieClearSearch() {
  document.getElementById('fieSearchInput').value = '';
  document.getElementById('fieClearBtn').style.display = 'none';
  fieState.filterKeyword = '';
  fieState.filterDup     = false;
  document.getElementById('fieDupBtn').classList.remove('active');
  fieApplyFilter();
  document.getElementById('fieSearchInput').focus();
}

function fieToggleCase() {
  fieState.filterCaseSensitive = !fieState.filterCaseSensitive;
  document.getElementById('fieCaseBtn').classList.toggle('active', fieState.filterCaseSensitive);
  // Re-run search with new case setting
  fieOnSearch();
}

// ── Filter: duplicate detection ───────────────────────────────
function fieToggleDup() {
  fieState.filterDup     = !fieState.filterDup;
  fieState.filterKeyword = '';
  document.getElementById('fieSearchInput').value = '';
  document.getElementById('fieDupBtn').classList.toggle('active', fieState.filterDup);
  fieApplyFilter();
}

// ── Thumbnail toggle (S2-3 / S2-4) ───────────────────────────
function fieToggleThumbs() {
  fieState.showThumbs = !fieState.showThumbs;
  fieApplyThumbClass();
}

/** Sync the hide-thumbs CSS class and button active state. */
function fieApplyThumbClass() {
  const list = document.getElementById('fieList');
  const btn  = document.getElementById('fieThumbBtn');
  if (!list || !btn) return;
  list.classList.toggle('hide-thumbs', !fieState.showThumbs);
  btn.classList.toggle('active', fieState.showThumbs);
}

function fieNormaliseTitle(title) {
  // Only normalise whitespace and case — do NOT strip non-ASCII characters.
  // The previous regex /[^\w\s]/g removed all CJK characters (Chinese, Japanese,
  // Korean) since \w only matches [a-zA-Z0-9_], causing all Chinese titles to
  // collapse to the same empty string and show as false duplicates.
  return title.toLowerCase().replace(/\s+/g, ' ').trim();
}

function fieApplyFilter() {
  fieDupColours    = {};
  fieFilteredGuids = null;

  const list = document.getElementById('fieList');

  // ── No filter: restore normal paginated view ──────────────
  if (!fieState.filterKeyword && !fieState.filterDup) {
    document.getElementById('fiePagination').classList.remove('hidden');
    fieFetchPage(fieState.page);
    return;
  }

  // ── Keyword filter: render all matches directly from index ──
  // Previously only hid/showed rows on the current page — matches on
  // other pages were never in the DOM and showed "No matches on this page".
  // Fix: render all matching index entries directly (same pattern as dup mode).
  if (fieState.filterKeyword) {
    const kw = fieState.filterKeyword;
    document.getElementById('fiePagination').classList.add('hidden');

    if (!fieIndex.length) {
      document.getElementById('fieList').innerHTML =
        '<div class="fie-state"><span>Index not loaded yet — try again.</span></div>';
      return;
    }

    const matches = fieIndex.filter(i => {
      const title = fieState.filterCaseSensitive ? i.title : i.title.toLowerCase();
      return title.includes(kw);
    });
    fieFilteredGuids = new Set(matches.map(i => i.guid));

    if (!matches.length) {
      document.getElementById('fieList').innerHTML =
        '<div class="fie-state"><span>No matches found.</span></div>';
      fieUpdateSubtitle();
      return;
    }

    // Render matched items using fieRenderItems — includes thumbnails,
    // date editing and delete, same as normal paginated view.
    fieRenderItems(matches);
    fieUpdateSubtitle();
    fieApplyThumbClass();
    return;
  }

  // ── Dup mode: render entirely from fieIndex ───────────────
  if (fieState.filterDup) {
    document.getElementById('fiePagination').classList.add('hidden');

    if (!fieIndex.length) {
      list.innerHTML = '<div class="fie-state"><span>Index not loaded yet — try again.</span></div>';
      return;
    }

    // Group by normalised title OR canonical URL — whichever matches first.
    // Two items are duplicates if they share the same title (case-insensitive,
    // whitespace-normalised) OR the same URL (query-string stripped).
    // Uses a union-find approach: each item maps to a group key, and groups
    // that share a URL are merged into the same bucket.
    const canonicalise = (url) => {
      try {
        const u = new URL(url || '');
        u.search = ''; u.hash = '';
        return u.toString().replace(/\/+$/, '');
      } catch { return (url || '').split('?')[0].replace(/\/+$/, ''); }
    };

    // First pass: build title → groupKey and url → groupKey maps
    const titleToKey = {};  // normalisedTitle → groupKey
    const urlToKey   = {};  // canonicalUrl    → groupKey
    const groups     = {};  // groupKey        → items[]

    fieIndex.forEach(item => {
      const tKey = fieNormaliseTitle(item.title);
      const uKey = canonicalise(item.url);

      // Find existing group via title or URL
      let groupKey = titleToKey[tKey] || urlToKey[uKey];

      if (!groupKey) {
        // New group — use guid as key
        groupKey = item.guid;
        groups[groupKey] = [];
      }

      // Register both keys → this groupKey so future items merge in
      if (tKey) titleToKey[tKey] = groupKey;
      if (uKey) urlToKey[uKey]   = groupKey;

      groups[groupKey].push(item);
    });

    const dupGroups = Object.values(groups).filter(g => g.length >= 2);

    if (!dupGroups.length) {
      list.innerHTML = '<div class="fie-state"><span>✓ No duplicate titles or URLs found.</span></div>';
      fieUpdateSubtitle();
      return;
    }

    const colours = [
      'var(--fie-dup-0)', 'var(--fie-dup-1)', 'var(--fie-dup-2)',
      'var(--fie-dup-3)', 'var(--fie-dup-4)',
    ];

    // Build total dup guid set for subtitle count
    fieFilteredGuids = new Set();
    dupGroups.forEach(g => g.forEach(i => fieFilteredGuids.add(i.guid)));

    // Render grouped rows directly from index (title + date + delete)
    list.innerHTML = dupGroups.map((group, colIdx) => {
      const colour = colours[colIdx % colours.length];
      return group.map(item => {
        const guidEsc  = fieEsc(item.guid);
        const titleEsc = fieEsc(item.title || '(no title)');
        const dateStr  = fieFormatDate(item.published_at);
        const urlEsc   = fieEsc(item.url || '#');
        return `
        <div class="fie-item fie-dup-row" id="fie-row-${guidEsc}"
             style="border-left:3px solid ${colour};background:color-mix(in srgb,${colour} 8%,transparent)">
          <div class="fie-thumb"><span class="fie-thumb-empty">—</span></div>
          <div class="fie-item-body">
            <div class="fie-item-title">
              <a href="${urlEsc}" target="_blank" rel="noopener">${titleEsc}</a>
            </div>
            <div class="fie-date-wrap">
              <span class="fie-date-label">📅 ${dateStr}</span>
            </div>
          </div>
          <button class="fie-item-del" title="Delete item"
                  data-guid="${guidEsc}" data-title="${titleEsc}"
                  onclick="fieConfirmDelete(this.dataset.guid, this.dataset.title)">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
              <polyline points="3 6 5 6 21 6"/>
              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
              <path d="M10 11v6M14 11v6"/>
              <path d="M9 6V4h6v2"/>
            </svg>
          </button>
        </div>`;
      }).join('') +
      // Divider between groups
      `<div class="fie-dup-divider"></div>`;
    }).join('');

    fieUpdateSubtitle();
    // S2-4: re-sync thumb class after innerHTML replacement
    fieApplyThumbClass();
  }
}

// Re-render current page items applying keyword filter
function fieRenderCurrentPageWithFilter() {
  const rows = document.querySelectorAll('#fieList .fie-item');
  if (!rows.length) return;

  if (!fieFilteredGuids) {
    rows.forEach(r => { r.style.display = ''; r.style.background = ''; r.style.borderLeft = ''; });
    return;
  }

  let visible = 0;
  rows.forEach(r => {
    const guid = r.id.replace('fie-row-', '');
    if (fieFilteredGuids.has(guid)) {
      r.style.display = '';
      visible++;
    } else {
      r.style.display = 'none';
    }
  });

  const existing = document.getElementById('fie-no-results');
  if (visible === 0 && !existing) {
    const el = document.createElement('div');
    el.className = 'fie-state'; el.id = 'fie-no-results';
    el.innerHTML = '<span>No matches on this page.</span>';
    document.getElementById('fieList').appendChild(el);
  } else if (visible > 0 && existing) {
    existing.remove();
  }
}

// ── Render item rows ──────────────────────────────────────────
function fieRenderItems(items) {
  const list = document.getElementById('fieList');
  if (!items.length) {
    list.innerHTML = '<div class="fie-state"><span>No items in this feed yet.</span></div>';
    return;
  }

  list.innerHTML = items.map(item => {
    const dateStr  = fieFormatDate(item.published_at || item.savedAt);
    const inputVal = fieToLocalInput(item.published_at || item.savedAt);
    const titleEsc = fieEsc(item.title || '(no title)');
    const urlEsc   = fieEsc(item.url || '#');
    const guidEsc  = fieEsc(item.guid);

    // S2-1: thumbnail cell — show image if image_url set, dash placeholder if empty
    const thumbHtml = item.image_url
      ? `<div class="fie-thumb">
           <img src="${fieEsc(item.image_url)}" alt="" loading="lazy"
                onerror="this.parentElement.innerHTML='<span class=fie-thumb-empty>—</span>'">
         </div>`
      : `<div class="fie-thumb"><span class="fie-thumb-empty">—</span></div>`;

    return `
    <div class="fie-item" id="fie-row-${guidEsc}">
      ${thumbHtml}
      <div class="fie-item-body">
        <div class="fie-item-title">
          <a href="${urlEsc}" target="_blank" rel="noopener">${titleEsc}</a>
        </div>
        <div class="fie-date-wrap">
          <span class="fie-date-label"
                id="fie-label-${guidEsc}"
                title="Click to edit date"
                data-guid="${guidEsc}"
                onclick="fieStartEdit(this.dataset.guid)">📅 ${dateStr}</span>
          <input type="datetime-local"
                 class="fie-date-input"
                 id="fie-input-${guidEsc}"
                 value="${inputVal}"
                 data-guid="${guidEsc}"
                 onkeydown="if(event.key==='Enter')fieSaveDate(this.dataset.guid);if(event.key==='Escape')fieCancelEdit(this.dataset.guid)"/>
          <button class="fie-date-save"
                  id="fie-save-${guidEsc}"
                  data-guid="${guidEsc}"
                  onclick="fieSaveDate(this.dataset.guid)">Save</button>
        </div>
      </div>
      <button class="fie-item-del"
              title="Delete item"
              data-guid="${guidEsc}"
              data-title="${titleEsc}"
              onclick="fieConfirmDelete(this.dataset.guid, this.dataset.title)">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <polyline points="3 6 5 6 21 6"/>
          <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
          <path d="M10 11v6M14 11v6"/>
          <path d="M9 6V4h6v2"/>
        </svg>
      </button>
    </div>`;
  }).join('');

  // Apply any active filter to newly rendered rows
  if (fieFilteredGuids) fieRenderCurrentPageWithFilter();
  // S2-4: re-sync thumb class after innerHTML replacement
  fieApplyThumbClass();
}

// ── Subtitle update ───────────────────────────────────────────
function fieUpdateSubtitle() {
  const sub = document.getElementById('fieSubtitle');
  if (fieFilteredGuids) {
    const label = fieState.filterDup ? 'duplicates' : 'matches';
    sub.textContent = `${fieFilteredGuids.size.toLocaleString()} ${label} of ${fieState.total.toLocaleString()} items`;
  } else {
    sub.textContent = `${fieState.total.toLocaleString()} items · page ${fieState.page} of ${fieState.totalPages}`;
  }
}

// ── Date helpers ──────────────────────────────────────────────
function fieFormatDate(iso) {
  if (!iso) return '(no date)';
  try {
    return new Date(iso).toLocaleString([], {
      year: 'numeric', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
  } catch { return iso; }
}

function fieToLocalInput(iso) {
  if (!iso) return '';
  try {
    const d   = new Date(iso);
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch { return ''; }
}

// ── Inline date editing ───────────────────────────────────────
function fieStartEdit(guid) {
  document.getElementById('fie-label-' + guid).style.display = 'none';
  document.getElementById('fie-input-' + guid).classList.add('active');
  document.getElementById('fie-save-'  + guid).classList.add('active');
  document.getElementById('fie-input-' + guid).focus();
}

function fieCancelEdit(guid) {
  document.getElementById('fie-label-' + guid).style.display = '';
  document.getElementById('fie-input-' + guid).classList.remove('active');
  document.getElementById('fie-save-'  + guid).classList.remove('active');
}

async function fieSaveDate(guid) {
  const input = document.getElementById('fie-input-' + guid);
  const val   = input.value;
  if (!val) { showToast('Enter a valid date', 'err'); return; }

  const iso = new Date(val).toISOString();

  try {
    const res = await fetch(
      `/api/feeds/${encodeURIComponent(fieState.slug)}/items/${encodeURIComponent(guid)}`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ published_at: iso }) }
    );
    if (!res.ok) throw new Error((await res.json()).error || 'Update failed');

    // Update label in-place + sync index cache
    const label = document.getElementById('fie-label-' + guid);
    label.textContent = '📅 ' + fieFormatDate(iso);
    fieCancelEdit(guid);

    const idxItem = fieIndex.find(i => i.guid === guid);
    if (idxItem) idxItem.published_at = iso;

    showToast('✓ Date updated', 'ok');
  } catch (err) {
    showToast('⚠ ' + err.message, 'err');
  }
}

// ── Item delete ───────────────────────────────────────────────
function fieConfirmDelete(guid, title) {
  window._fieDeleteGuid = guid;

  document.getElementById('confirmMsg').textContent =
    `Delete "${title}"? This removes the item from the feed permanently.`;

  window._fieOrigConfirmDelete = window.confirmDelete;
  window.confirmDelete = async function () {
    await fieDeleteItem(window._fieDeleteGuid);
    window.confirmDelete = window._fieOrigConfirmDelete;
    closeConfirm();
  };

  document.getElementById('confirmOverlay').classList.remove('hidden');
}

async function fieDeleteItem(guid) {
  try {
    const res = await fetch(
      `/api/feeds/${encodeURIComponent(fieState.slug)}/items/${encodeURIComponent(guid)}`,
      { method: 'DELETE' }
    );
    if (!res.ok) throw new Error((await res.json()).error || 'Delete failed');

    showToast('✓ Item deleted', 'ok');

    // Remove from DOM and index cache
    const row = document.getElementById('fie-row-' + guid);
    if (row) row.remove();
    fieIndex = fieIndex.filter(i => i.guid !== guid);
    if (fieFilteredGuids) fieFilteredGuids.delete(guid);
    fieState.total = Math.max(0, fieState.total - 1);

    // In dup mode: re-run dup detection so singleton survivors are removed
    if (fieState.filterDup) {
      fieApplyFilter();
      return;
    }

    const remaining = document.querySelectorAll('#fieList .fie-item').length;
    if (remaining === 0 && fieState.page > 1) {
      fieFetchPage(fieState.page - 1);
    } else if (remaining === 0) {
      document.getElementById('fieList').innerHTML =
        '<div class="fie-state"><span>No items in this feed yet.</span></div>';
    }
    fieUpdateSubtitle();
  } catch (err) {
    showToast('⚠ ' + err.message, 'err');
  }
}

// ── Pagination ────────────────────────────────────────────────
function fieSetPagination(page, totalPages) {
  document.getElementById('fiePrevBtn').disabled     = page <= 1;
  document.getElementById('fieNextBtn').disabled     = page >= totalPages;
  document.getElementById('fiePageInfo').textContent = `${page} / ${totalPages}`;
}

function fiePrevPage() {
  if (fieState.page > 1) fieFetchPage(fieState.page - 1);
}
function fieNextPage() {
  if (fieState.page < fieState.totalPages) fieFetchPage(fieState.page + 1);
}

// ── Utility ───────────────────────────────────────────────────
function fieEsc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
