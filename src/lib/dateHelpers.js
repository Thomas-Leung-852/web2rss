/**
 * lib/dateHelpers.js
 * Relative-time parsing and today-only date filtering.
 *
 * Change vs previous version:
 *  filterTodayOnly() — date-only strings like "2026-05-23" were parsed by
 *  new Date() as UTC midnight, which in negative-offset timezones (e.g.
 *  America/New_York, UTC-4) resolves to the previous calendar day, causing
 *  all URL-date articles to be dropped as "not today".
 *  Fix: date-only strings (no T or space) are treated as local noon (T12:00:00)
 *  so they always resolve to the correct calendar date in any timezone.
 *
 *  parseRelativeTime() — extended to handle all known date formats:
 *  day-first with month name ("7 Jun 2026 - 8:21PM", "07 June 2026"),
 *  YYYY/MM/DD ("2026/06/07"), DD/MM/YYYY or DD-MM-YYYY ("07/06/2026"),
 *  and time-only strings ("8:21 PM", "14:30") treated as today at that time.
 */

/**
 * calcDateTime(minutes)
 * Subtracts `minutes` from now and returns an ISO 8601 string with the local
 * timezone offset (respects TZ env var).
 */
export const calcDateTime = (minutes) => {
  const ms      = Date.now() - minutes * 60_000;
  const d       = new Date(ms);
  const tzOffset = -d.getTimezoneOffset();
  const sign     = tzOffset >= 0 ? '+' : '-';
  const absOff   = Math.abs(tzOffset);
  const offH     = String(Math.floor(absOff / 60)).padStart(2, '0');
  const offM     = String(absOff % 60).padStart(2, '0');
  const pad      = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}` +
         `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
         `${sign}${offH}:${offM}`;
};

/**
 * parseRelativeTime(str)
 * Parses a relative time string and returns an ISO 8601 datetime.
 */
export const parseRelativeTime = (str) => {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim();

  if (/^剛剛$|^just now$/i.test(s))             return calcDateTime(0);

  const zhMin = s.match(/^(\d+)\s*分鐘前$/);
  if (zhMin) return calcDateTime(parseInt(zhMin[1], 10));

  const zhHr = s.match(/^(\d+)\s*小時前$/);
  if (zhHr)  return calcDateTime(parseInt(zhHr[1], 10) * 60);

  const enMin = s.match(/^(\d+)\s*minutes?\s*ago$/i);
  if (enMin) return calcDateTime(parseInt(enMin[1], 10));

  const enHr = s.match(/^(\d+)\s*hours?\s*ago$/i);
  if (enHr)  return calcDateTime(parseInt(enHr[1], 10) * 60);

  // ── Absolute date formats ─────────────────────────────────────────────────

  // ISO date / datetime: "2026-05-23", "2026-05-23 14:30", "2026-05-23T14:30:00"
  const isoDate = s.match(/^(\d{4}-\d{2}-\d{2})([ T](\d{2}:\d{2}(:\d{2})?))?$/);
  if (isoDate) {
    const parsed = isoDate[3]
      ? new Date(`${isoDate[1]}T${isoDate[3]}`)
      : new Date(`${isoDate[1]}T12:00:00`);
    if (!isNaN(parsed.getTime())) return parsed.toISOString();
  }

  // YYYY/MM/DD: "2026/06/07"
  const isoSlash = s.match(/^(\d{4})\/(\d{2})\/(\d{2})$/);
  if (isoSlash) {
    const parsed = new Date(`${isoSlash[1]}-${isoSlash[2]}-${isoSlash[3]}T12:00:00`);
    if (!isNaN(parsed.getTime())) return parsed.toISOString();
  }

  // Day-first with month name + optional time:
  //   "7 Jun 2026 - 8:21PM", "7 Jun 2026 - 14:30", "7 Jun 2026"
  //   "07 June 2026", "7 Jun 2026, 8:21 PM"
  const dayMonthYear = s.match(
    /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s*[-,]?\s*(\d{1,2}):(\d{2})\s*(AM|PM)?)?$/i
  );
  if (dayMonthYear) {
    const [, day, mon, year, hh, mm, ampm] = dayMonthYear;
    let hours = hh ? parseInt(hh, 10) : 12;
    if (ampm) {
      if (ampm.toUpperCase() === 'PM' && hours !== 12) hours += 12;
      if (ampm.toUpperCase() === 'AM' && hours === 12) hours = 0;
    }
    const dateStr = `${mon} ${day}, ${year}`;
    const parsed  = new Date(dateStr);
    if (!isNaN(parsed.getTime())) {
      parsed.setHours(hh ? hours : 12, mm ? parseInt(mm, 10) : 0, 0, 0);
      return parsed.toISOString();
    }
  }

  // Month-name first + optional year: "May 23", "May 23, 2026", "May 23 2026"
  const monthFirst = s.match(/^([A-Za-z]+)\s+(\d{1,2}),?\s*(\d{4})?$/);
  if (monthFirst) {
    const year   = monthFirst[3] || new Date().getFullYear();
    const parsed = new Date(`${monthFirst[1]} ${monthFirst[2]}, ${year}`);
    if (!isNaN(parsed.getTime())) {
      parsed.setHours(12, 0, 0, 0);
      return parsed.toISOString();
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY: "07/06/2026", "07-06-2026"
  const dmySlash = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmySlash) {
    const parsed = new Date(`${dmySlash[3]}-${dmySlash[2].padStart(2,'0')}-${dmySlash[1].padStart(2,'0')}T12:00:00`);
    if (!isNaN(parsed.getTime())) return parsed.toISOString();
  }

  // Time-only on today: "8:21 PM", "14:30", "08:21AM"
  // Used by sites that show publish time but not date — treat as today
  const timeOnly = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (timeOnly) {
    const now   = new Date();
    let hours   = parseInt(timeOnly[1], 10);
    const mins  = parseInt(timeOnly[2], 10);
    const ampm  = timeOnly[3];
    if (ampm) {
      if (ampm.toUpperCase() === 'PM' && hours !== 12) hours += 12;
      if (ampm.toUpperCase() === 'AM' && hours === 12) hours = 0;
    }
    now.setHours(hours, mins, 0, 0);
    return now.toISOString();
  }

  return calcDateTime(0);
};

/**
 * extractDateFromUrl(url)
 * Extracts a publication date from URL path segments.
 */
export const extractDateFromUrl = (url) => {
  if (!url || typeof url !== 'string') return null;
  const m = url.match(/\/(\d{4})[\/\-](\d{2})[\/\-](\d{2})\//);
  if (m) return `${m[1]}-${m[2]}-${m[3]}T00:00:00.000Z`;
  return null;
};

/**
 * parsePublishedAt(str)
 * Safely parse a published_at string to a Date object.
 *
 * Problem: date-only strings ("2026-05-23") are parsed by the JS Date
 * constructor as UTC midnight per the ISO 8601 spec. In timezones behind UTC
 * (America/New_York = UTC-4) this resolves to the previous calendar day
 * (2026-05-22T20:00 local), so filterTodayOnly drops the item as "not today".
 *
 * Fix: detect date-only strings and append T12:00:00 (local noon) before
 * parsing. Noon is always unambiguously the same calendar date in every
 * timezone (UTC offsets range from -12 to +14, noon ± any offset stays
 * within the same day for all practical news publication timezones).
 */
const parsePublishedAt = (str) => {
  if (!str) return null;
  const s = str.trim();
  // Date-only: "2026-05-23" or "2026-05-23T..." already has a T
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(isDateOnly ? `${s}T12:00:00` : s);
  return isNaN(d.getTime()) ? null : d;
};

/**
 * filterTodayOnly(items, siteTimezone)
 * Keep only items whose published_at falls on today's date in the site's
 * configured timezone. Items with an empty/unparseable published_at are dropped.
 */
export const filterTodayOnly = (items, siteTimezone) => {
  const tz       = siteTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayStr = new Date().toLocaleDateString('en-CA', { timeZone: tz });
  const kept    = [];
  const dropped = { noDate: 0, wrongDay: 0 };

  for (const item of items) {
    if (!item.published_at) { dropped.noDate++; continue; }
    const d = parsePublishedAt(item.published_at);
    if (!d) { dropped.noDate++; continue; }
    if (d.toLocaleDateString('en-CA', { timeZone: tz }) === todayStr) {
      kept.push(item);
    } else {
      dropped.wrongDay++;
    }
  }

  if (dropped.noDate || dropped.wrongDay) {
    console.log(
      `[date-filter] dropped ${dropped.noDate} (no date) + ` +
      `${dropped.wrongDay} (not today) → ${kept.length} kept (tz: ${tz})`
    );
  }
  return kept;
};
