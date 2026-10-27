import { ContentError, ERROR_CODES } from '../errors.mjs';
import { validateAgainstSchema } from '../validator/index.mjs';

export const FRONTMATTER_REQUIRED_FIELDS = Object.freeze([
  'title', 'slug', 'category', 'source', 'topic', 'published_at', 'status',
]);
export const FRONTMATTER_ALLOWED_FIELDS = new Set(FRONTMATTER_REQUIRED_FIELDS);
export const FRONTMATTER_STATUS = Object.freeze(['draft', 'published', 'archived']);
export const FRONTMATTER_DELIMITER = '---';
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const FRONTMATTER_LINE_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/;

/** Validate a calendar date/time and its real calendar bounds (e.g. rejects 2026-02-30). */
export function isValidPublishedAt(value) {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value.trim());
  if (!match) return false;
  const [, year, month, day, hour, minute, second] = match;
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > daysInMonth) return false;
  if (hour !== undefined) {
    if (Number(hour) > 23 || Number(minute) > 59) return false;
    if (second !== undefined && Number(second) > 59) return false;
  }
  return true;
}

/** Split raw Markdown text into frontmatter field lines, body lines and metadata. */
