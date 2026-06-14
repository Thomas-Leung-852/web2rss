/**
 * lib/rss.js
 * Build and regenerate RSS XML from the sidecar JSON store.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { CONFIG, WINDOW_DAYS }                     from '../config.js';
import { loadSettings }                            from './settings.js';
import { xmlPath, jsonPath, feedUrl }              from './sites.js';

const escXml = (s = '') =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
   .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export const buildRssXml = (site, items) => {
  const { pollIntervalMinutes } = loadSettings();
  const itemsXml = items.map(({ guid, title, summary, url, image_url, published_at, savedAt }) => {
    const pubDate = (() => {
      if (published_at) {
        const d = new Date(published_at);
        if (!isNaN(d.getTime())) return d.toUTCString();
      }
      return new Date(savedAt).toUTCString();
    })();
    return `
    <item>
      <title>${escXml(title)}</title>
      <link>${escXml(url)}</link>
      <guid isPermaLink="false">${guid}</guid>
      <pubDate>${pubDate}</pubDate>
      <description>${escXml(summary || title)}</description>${
        image_url
          ? `\n      <media:content url="${escXml(image_url)}" medium="image"/>
      <enclosure url="${escXml(image_url)}" type="image/jpeg" length="0"/>`
          : ''
      }
    </item>`;
  }).join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
     xmlns:atom="http://www.w3.org/2005/Atom"
     xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>${escXml(site.name)}</title>
    <link>${escXml(site.url)}</link>
    <description>AI-extracted news from ${escXml(site.url)}</description>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    <ttl>${pollIntervalMinutes}</ttl>
    <atom:link href="${escXml(feedUrl(site))}" rel="self" type="application/rss+xml"/>
    ${itemsXml}
  </channel>
</rss>`;
};

export const regenerateXml = (site) => {
  if (!existsSync(jsonPath(site))) return;
  const { publishWindow } = loadSettings();
  const days  = WINDOW_DAYS[publishWindow] || 7;
  const start = new Date(Date.now() - days * 86_400_000);
  start.setHours(0, 0, 0, 0);
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const all   = JSON.parse(readFileSync(jsonPath(site), 'utf-8'));
  const items = all
    .filter(i => {
      const t = new Date(i.savedAt).getTime();
      return t >= start.getTime() && t <= end.getTime();
    })
    .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt));
  writeFileSync(xmlPath(site), buildRssXml(site, items), 'utf-8');
};
