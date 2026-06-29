/**
 * lib/errorLog.js
 * Prepend errors to error.log (most-recent-first) and read the log.
 * File is capped at CONFIG.errorLogMaxLines entries (default 500) —
 * oldest entries are discarded when the cap is exceeded.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { CONFIG } from '../config.js';

/**
 * Prepend a line to error.log.
 * Format: [ISO datetime] ERR_UPDATE_RSS_JSON | site name | message
 */
export const logError = (siteName, message) => {
  const line     = `[${new Date().toISOString()}] ERR_UPDATE_RSS_JSON | ${siteName} | ${message}\n`;
  const existing = existsSync(CONFIG.errorLogPath)
    ? readFileSync(CONFIG.errorLogPath, 'utf-8') : '';
  const combined = line + existing;

  // Trim to cap — split on newlines, keep first N non-empty lines, rejoin.
  // Since the file is newest-first, keeping the first N lines preserves
  // the most recent entries and discards the oldest.
  const lines    = combined.split('\n').filter(l => l.trim() !== '');
  const trimmed  = lines.slice(0, CONFIG.errorLogMaxLines).join('\n') + '\n';

  writeFileSync(CONFIG.errorLogPath, trimmed, 'utf-8');
  console.error(`[error] ${siteName}: ${message}`);
};

export const readErrorLog = () =>
  existsSync(CONFIG.errorLogPath)
    ? readFileSync(CONFIG.errorLogPath, 'utf-8')
    : '(no errors logged)';
