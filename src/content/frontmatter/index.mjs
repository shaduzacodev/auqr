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
export function splitFrontmatter(text, fileName = 'unknown.md') {
  if (typeof text !== 'string') {
    throw new ContentError('Document text must be a string', ERROR_CODES.INVALID_DOCUMENT, { fileName });
  }
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0] !== FRONTMATTER_DELIMITER) {
    return { hasFrontmatter: false, lines, bodyStart: 0, rawLines: [] };
  }
  const end = lines.indexOf(FRONTMATTER_DELIMITER, 1);
  if (end === -1) {
    throw new ContentError('Unterminated frontmatter delimiter', ERROR_CODES.INVALID_FRONTMATTER, { fileName });
  }
  return {
    hasFrontmatter: true,
    lines,
    bodyStart: end + 1,
    rawLines: lines.slice(1, end),
  };
}

/** Parse frontmatter into a plain object, preserving order and rejecting duplicate keys. */
export function parseFrontmatter(text, fileName = 'unknown.md') {
  const split = splitFrontmatter(text, fileName);
  if (!split.hasFrontmatter) {
    return { hasFrontmatter: false, data: {}, bodyLines: split.lines, bodyStart: 0, rawLines: [] };
  }
  const data = {};
  const seen = new Set();
  const errors = [];
  for (let i = 0; i < split.rawLines.length; i += 1) {
    const raw = split.rawLines[i];
    const lineNo = i + 2;
    if (!raw.trim()) continue;
    const match = FRONTMATTER_LINE_RE.exec(raw);
    if (!match) {
      errors.push(`line ${lineNo}: invalid frontmatter line "${raw}"`);
      continue;
    }
    const [, key, rawValue] = match;
    if (seen.has(key)) {
      errors.push(`line ${lineNo}: duplicate key "${key}"`);
      continue;
    }
    seen.add(key);
    if (!FRONTMATTER_ALLOWED_FIELDS.has(key)) {
      errors.push(`line ${lineNo}: unknown key "${key}"`);
      continue;
    }
    const trimmed = rawValue.trim();
    const quoted = /^(['"])(.*)\1$/.exec(trimmed);
    if (quoted && quoted[1] === '"') {
      data[key] = quoted[2].replaceAll('\\"', '"').replaceAll('\\\\', '\\');
    } else if (quoted) {
      data[key] = quoted[2];
    } else if (trimmed.includes('"') || trimmed.includes("'")) {
      errors.push(`line ${lineNo}: unbalanced quotes for "${key}"`);
    } else {
      data[key] = trimmed;
    }
  }
  if (errors.length > 0) {
    throw new ContentError(`Malformed frontmatter in ${fileName}`, ERROR_CODES.INVALID_FRONTMATTER, errors);
  }
  return {
    hasFrontmatter: true,
    data,
    bodyLines: split.lines.slice(split.bodyStart),
    bodyStart: split.bodyStart,
    rawLines: split.rawLines,
  };
}

/** Validate frontmatter against the JSON schema plus semantic lint rules. */
export function validateFrontmatter(data, schema, { fileName = 'unknown.md', seenSlugs = null } = {}) {
  const errors = validateAgainstSchema(data, schema).map((message) => `${fileName}: ${message}`);
  for (const field of FRONTMATTER_REQUIRED_FIELDS) {
    const value = data[field];
    if (typeof value !== 'string' || value.trim().length === 0) {
      const code = field === 'source'
        ? ERROR_CODES.MISSING_SOURCE
        : field === 'slug'
          ? ERROR_CODES.DUPLICATE_SLUG
          : ERROR_CODES.INVALID_FRONTMATTER;
      errors.push(`${fileName}: ${code === ERROR_CODES.MISSING_SOURCE ? 'missing source' : `missing required field "${field}"`} (${code})`);
    }
  }
  if (typeof data.slug === 'string' && data.slug.length > 0 && !SLUG_RE.test(data.slug)) {
    errors.push(`${fileName}: invalid slug "${data.slug}" (${ERROR_CODES.DUPLICATE_SLUG})`);
  }
  if (typeof data.published_at === 'string' && data.published_at.length > 0 && !isValidPublishedAt(data.published_at)) {
    errors.push(`${fileName}: invalid published_at "${data.published_at}" (${ERROR_CODES.INVALID_DATE})`);
  }
  if (data.status !== undefined && !FRONTMATTER_STATUS.includes(data.status)) {
    errors.push(`${fileName}: invalid status "${data.status}" (${ERROR_CODES.INVALID_STATUS})`);
  }
  if (seenSlugs && typeof data.slug === 'string' && seenSlugs.has(data.slug)) {
    errors.push(`${fileName}: duplicate slug "${data.slug}" (${ERROR_CODES.DUPLICATE_SLUG})`);
  }
  return errors;
}

/** Serialize frontmatter fields in canonical order with quoted values where needed. */
export function serializeFrontmatter(data) {
  const lines = [FRONTMATTER_DELIMITER];
  for (const key of FRONTMATTER_REQUIRED_FIELDS) {
    const value = data[key];
    if (value === undefined || value === null) {
      throw new ContentError(`Cannot serialize frontmatter without "${key}"`, ERROR_CODES.INVALID_FRONTMATTER, { key });
    }
    const text = String(value).trim();
    if (/[:#"'{}\[\]]/.test(text) || /^\s|\s$/.test(text)) {
      lines.push(`${key}: "${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`);
    } else {
      lines.push(`${key}: ${text}`);
    }
  }
  lines.push(FRONTMATTER_DELIMITER);
  return lines;
}

/** Build canonical frontmatter from filename-derived metadata and an explicit source/published_at. */
export function buildFrontmatter(meta, { source, publishedAt, status = 'draft', title, slug }) {
  if (!source || typeof source !== 'string' || !source.trim()) {
    throw new ContentError('Missing source for frontmatter', ERROR_CODES.MISSING_SOURCE, { file: meta?.fileName });
  }
  if (!isValidPublishedAt(publishedAt)) {
    throw new ContentError(`Invalid published_at: ${String(publishedAt)}`, ERROR_CODES.INVALID_DATE, { file: meta?.fileName });
  }
  if (!FRONTMATTER_STATUS.includes(status)) {
    throw new ContentError(`Invalid status: ${String(status)}`, ERROR_CODES.INVALID_STATUS, { file: meta?.fileName });
  }
  return {
    title: title ?? meta.id ?? meta.topic,
    slug: slug ?? slugify(meta.id ?? meta.topic),
    category: meta.category,
    source: source.trim(),
    topic: meta.topic,
    published_at: publishedAt.trim(),
    status,
  };
}

/** Convert arbitrary Unicode text into a lowercase ASCII slug fallback. */
export function slugify(text) {
  return String(text ?? '')
    .normalize('NFKD')
    .replace(/[^\x00-\x7F]+/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
