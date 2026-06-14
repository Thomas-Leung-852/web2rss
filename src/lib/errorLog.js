/**
 * lib/errorLog.js
 * Prepend errors to error.log (most-recent-first) and read the log.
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
  writeFileSync(CONFIG.errorLogPath, line + existing, 'utf-8');
  console.error(`[error] ${siteName}: ${message}`);
};

export const readErrorLog = () =>
  existsSync(CONFIG.errorLogPath)
    ? readFileSync(CONFIG.errorLogPath, 'utf-8')
    : '(no errors logged)';
