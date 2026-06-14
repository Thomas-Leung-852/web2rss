/**
 * lib/ai.js
 * Text-mode AI extraction: cleanHtml, chunking, AI calls, ignore-list filtering.
 */

import axios         from 'axios';
import * as cheerio  from 'cheerio';
import { CONFIG }    from '../config.js';
import { canonicalUrl } from './sites.js';

// ── HTML cleaner ──────────────────────────────────────────────────────────────

export const cleanHtml = (html) => {
  const $ = cheerio.load(html);
  $('script,style,noscript,iframe,svg,' +
    'nav,header,footer,aside,form,button,' +
    '[class*="ad"],[id*="ad"],[class*="cookie"],[class*="banner"],' +
    '[class*="popup"],[class*="modal"],[class*="subscribe"]').remove();

  const lines = [];
  $('img').each((_, el) => {
    const src = $(el).attr('src')      || $(el).attr('data-src')
             || $(el).attr('data-lazy-src') || $(el).attr('data-original') || '';
    const alt = $(el).attr('alt') || '';
    if (!src || src.startsWith('data:') || src.match(/icon|logo|pixel|spacer/i)) return;
    lines.push(`![${alt}](${src})`);
  });
  $('a[href],h1,h2,h3,h4,p').each((_, el) => {
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    const href = $(el).attr('href') || '';
    if (text.length < 10) return;
    lines.push(href ? `[${text}](${href})` : text);
  });
  const raw    = [...new Set(lines)].join('\n');
  const clipped = raw.slice(0, 14_000);
  console.log(`[cleanHtml] raw lines: ${lines.length} | unique: ${new Set(lines).size} | chars before clip: ${raw.length} | after clip: ${clipped.length}`);
  return clipped;
};

// ── Low-level AI call ─────────────────────────────────────────────────────────

export const aiPost = async (prompt, timeoutMs) => {
  const { data } = await axios.post(
    `${CONFIG.ai.baseUrl}/v1/chat/completions`,
    {
      model     : CONFIG.ai.model,
      messages  : [{ role: 'user', content: prompt }],
      stream    : false,
      max_tokens: 4096,
    },
    {
      timeout: timeoutMs,
      headers: {
        'Content-Type' : 'application/json',
        'Authorization': `Bearer ${CONFIG.ai.apiKey}`,
      },
    },
  );
  const raw = data?.choices?.[0]?.message?.content?.trim() || '[]';
  return raw.replace(/^```[a-z]*\n?/i, '').replace(/```$/, '').trim();
};

// ── JSON repair ───────────────────────────────────────────────────────────────

/**
 * Attempt to repair truncated or malformed JSON from AI responses.
 * Handles: truncated arrays, trailing commas, unescaped control chars.
 */
export const repairJson = (raw) => {
  if (!raw || typeof raw !== 'string') return null;

  let s = raw.trim();

  // Strip markdown code fences: ```json ... ``` or ``` ... ```
  s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();

  // Strip any leading prose before the first [ or {
  const arrStart = s.indexOf('[');
  const objStart = s.indexOf('{');
  if (arrStart === -1 && objStart === -1) return null;

  const firstBracket = (arrStart === -1) ? objStart
                     : (objStart === -1) ? arrStart
                     : Math.min(arrStart, objStart);
  if (firstBracket > 0) s = s.slice(firstBracket);

  // Strip any trailing prose after the last ] or }
  const lastArr = s.lastIndexOf(']');
  const lastObj = s.lastIndexOf('}');
  const lastBracket = Math.max(lastArr, lastObj);
  if (lastBracket !== -1 && lastBracket < s.length - 1)
    s = s.slice(0, lastBracket + 1);

  // Normalise control characters
  s = s.replace(/[\u0000-\u001F\u007F]/g, (c) => {
    if (c === '\n' || c === '\r' || c === '\t') return ' ';
    return '';
  });

  // Remove trailing commas before ] or }
  s = s.replace(/,\s*([}\]])/g, '$1');

  // Try parsing as-is
  try { return JSON.parse(s); } catch {}

  // If it started as an object, wrap in array
  if (s.startsWith('{')) {
    try { return [JSON.parse(s)]; } catch {}
  }

  // Try closing a truncated array
  const lastBrace = s.lastIndexOf('}');
  if (lastBrace !== -1) {
    try { return JSON.parse(s.slice(0, lastBrace + 1) + ']'); } catch {}
  }

  return null;
};

// ── Chunking ──────────────────────────────────────────────────────────────────

const CHUNK_SIZE    = 6_000;
const CHUNK_OVERLAP = 300;

const chunkText = (text) => {
  if (text.length <= CHUNK_SIZE) return [text];
  const chunks = [];
  let pos = 0;
  while (pos < text.length) {
    chunks.push(text.slice(pos, pos + CHUNK_SIZE));
    pos += CHUNK_SIZE - CHUNK_OVERLAP;
  }
  return chunks;
};

// ── AI extraction ─────────────────────────────────────────────────────────────

export const extractItemsWithAI = async (pageText, baseUrl, timeoutMs) => {
  if (!CONFIG.ai.enabled) return [];

  const chunks   = chunkText(pageText);
  const allItems = [];
  const nowIso   = new Date().toISOString();

  console.log(`[ai:extract] pageText length: ${pageText.length} chars → ${chunks.length} chunk(s)`);
  chunks.forEach((c, i) => console.log(`[ai:extract] chunk ${i+1}: ${c.length} chars`));

  for (let i = 0; i < chunks.length; i++) {
    const prompt =
      `You are a news extraction assistant.\n` +
      `Page: ${baseUrl}\nLinks: [text](href)  Images: ![alt](src)\n` +
      `Current UTC time: ${nowIso}\n` +
      (chunks.length > 1 ? `(Chunk ${i+1}/${chunks.length})\n` : '') +
      `\nReturn ONLY a JSON array — no markdown, no explanation:\n` +
      `[{"title":"...","summary":"...","image_url":"...","url":"...","published_at":"..."}]\n` +
      `Rules:\n` +
      `- summary     : 1-2 sentences if body text available, else ""\n` +
      `- image_url   : absolute thumbnail URL or ""\n` +
      `- url         : absolute article URL; prepend ${baseUrl} for relative paths\n` +
      `- published_at: ISO 8601 datetime resolved from any date/time signal on the card.\n` +
      `                Use the Current UTC time above to resolve relative times.\n` +
      `                If NO date/time signal is present, set published_at to ""\n` +
      `- EXCLUDE     : nav, category, author, tag, subscription, cookie links\n` +
      `- If no news articles found in this chunk, return []\n` +
      `\nPage content:\n${chunks[i]}`;

    try {
      console.log(`[ai:extract] chunk ${i+1}/${chunks.length} — sending to AI (${chunks[i].length} chars)…`);
      const raw    = await aiPost(prompt, timeoutMs);
      console.log(`[ai:extract] chunk ${i+1} — AI response length: ${raw.length} chars`);
      console.log(`[ai:extract] chunk ${i+1} — raw response:\n${raw.slice(0, 500)}${raw.length > 500 ? '…(truncated)' : ''}`);
      const parsed = repairJson(raw);
      if (!parsed) {
        console.warn(`[ai:extract] chunk ${i+1} — JSON repair failed, skipping.`);
        continue;
      }
      if (!Array.isArray(parsed)) {
        console.warn(`[ai:extract] chunk ${i+1} — parsed result is not an array, skipping.`);
        continue;
      }
      const valid = parsed.filter(it => it.title && it.url);
      console.log(`[ai:extract] chunk ${i+1} — parsed ${parsed.length} items, ${valid.length} valid (have title+url)`);
      allItems.push(...valid);
    } catch (err) {
      console.warn(`[ai:extract] chunk ${i+1} error: ${err.message}`);
    }
  }

  if (allItems.length === 0)
    throw new Error('AI extraction returned 0 items across all chunks');

  // Deduplicate across chunks by canonical URL
  const seen = new Set();
  const deduped = allItems.filter(item => {
    const key = canonicalUrl(item.url);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  console.log(`[ai:extract] total across all chunks: ${allItems.length} | after dedup: ${deduped.length}`);
  return deduped;
};

// ── Ignore-list filter ────────────────────────────────────────────────────────

export const applyIgnoreList = async (items, timeoutMs) => {
  if (!CONFIG.ai.enabled || CONFIG.ignoreTypes.length === 0) return items;
  const numbered = items.map((it, i) =>
    `${i}. title="${it.title}" url="${it.url}"`).join('\n');
  const prompt =
    `Classify each item as one of: article,video,podcast,audio,gallery,` +
    `slideshow,live-blog,newsletter,sponsored,advertisement,quiz,game,other\n` +
    `Return ONLY: [{"index":0,"type":"article"},...] No backticks.\n\nItems:\n${numbered}`;
  try {
    const json = await aiPost(prompt, timeoutMs);
    const cls  = JSON.parse(json);
    const map  = Object.fromEntries(
      cls.map(({ index, type }) => [index, (type || 'article').toLowerCase()])
    );
    return items
      .map((item, i) => ({ ...item, content_type: map[i] || 'article' }))
      .filter(item => !CONFIG.ignoreTypes.includes(item.content_type));
  } catch {
    return items; // safe fallback
  }
};
