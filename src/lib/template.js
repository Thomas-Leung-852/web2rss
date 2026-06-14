/**
 * lib/template.js
 * Thin Eta wrapper. Renders public/index.html with server-side data.
 *
 * Template syntax:
 *   <%= expr %>        — escaped output
 *   <%~ expr %>        — raw (unescaped) output  ← use only for pre-escaped strings
 *   <% code %>         — logic (loops, conditionals)
 *
 * All template variables live on `it.*`.
 */

import { Eta }    from 'eta';
import { join }   from 'node:path';
import { toSlug } from './sites.js';
import { WINDOW_DAYS } from '../config.js';
import { KNOWN_DEVICES } from './settings.js';

const eta = new Eta({
  views   : join(process.cwd(), 'public'),
  cache   : process.env.NODE_ENV === 'production',
  useWith : false,   // always access vars via `it.`
  rmWhitespace: false,
});

// ── Timezone options ──────────────────────────────────────────────────────────
const TIMEZONES = [
  { value: '',                  label: 'UTC+00:00 — Server default'         },
  { value: 'Pacific/Honolulu',  label: 'UTC−10:00 — Hawaii'                 },
  { value: 'America/Anchorage', label: 'UTC−09:00 — Alaska'                 },
  { value: 'America/Los_Angeles',label:'UTC−08:00 — Los Angeles, Vancouver' },
  { value: 'America/Denver',    label: 'UTC−07:00 — Denver, Phoenix'        },
  { value: 'America/Chicago',   label: 'UTC−06:00 — Chicago, Mexico City'   },
  { value: 'America/New_York',  label: 'UTC−05:00 — New York, Toronto, Miami'},
  { value: 'America/Sao_Paulo', label: 'UTC−03:00 — São Paulo, Buenos Aires'},
  { value: 'Europe/London',     label: 'UTC+00:00 — London, Lisbon'         },
  { value: 'Europe/Paris',      label: 'UTC+01:00 — Paris, Berlin, Rome'    },
  { value: 'Europe/Helsinki',   label: 'UTC+02:00 — Helsinki, Cairo'        },
  { value: 'Europe/Moscow',     label: 'UTC+03:00 — Moscow, Istanbul'       },
  { value: 'Asia/Dubai',        label: 'UTC+04:00 — Dubai, Abu Dhabi'       },
  { value: 'Asia/Karachi',      label: 'UTC+05:00 — Karachi, Tashkent'      },
  { value: 'Asia/Kolkata',      label: 'UTC+05:30 — Mumbai, Delhi'          },
  { value: 'Asia/Dhaka',        label: 'UTC+06:00 — Dhaka, Almaty'          },
  { value: 'Asia/Bangkok',      label: 'UTC+07:00 — Bangkok, Jakarta'       },
  { value: 'Asia/Hong_Kong',    label: 'UTC+08:00 — Hong Kong, Singapore, Taipei'},
  { value: 'Asia/Seoul',        label: 'UTC+09:00 — Seoul, Tokyo'           },
  { value: 'Australia/Sydney',  label: 'UTC+10:00 — Sydney, Melbourne'      },
  { value: 'Pacific/Auckland',  label: 'UTC+12:00 — Auckland'               },
];

// ── Window labels ─────────────────────────────────────────────────────────────
const WINDOW_LABELS = {
  '1w' : 'Last 7 days',
  '2w' : 'Last 14 days',
  '1m' : 'Last 30 days',
  '6m' : 'Last 6 months',
  '12m': 'Last 12 months',
};

// ── HTML escaping helper (passed into template as it.esc) ─────────────────────
const esc = (s = '') =>
  String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// ── Public render function ────────────────────────────────────────────────────

/**
 * renderPage({ sites, settings, feedStats })
 * Returns the rendered HTML string for the UI root.
 */
export const renderPage = ({ sites, settings, feedStats }) =>
  eta.render('index', {
    sites,
    settings,
    feedStats,
    timezones   : TIMEZONES,
    windowLabels: WINDOW_LABELS,
    knownDevices: KNOWN_DEVICES,
    toSlug,
    esc,
  });
