import path from 'node:path';
import { ContentError, ERROR_CODES, contentError } from '../errors.mjs';
import {
  BOUNDARY_LIMITS,
  hasIllegalChars,
  stripBom,
  validateFrontmatterField,
  validateLinks,
  validateTitle,
} from '../validator/boundaries.mjs';

const UNSAFE_NAME_RE = /[<>:"\\/|?*\x00-\x1f]/;
const DOCUMENT_NAME_RE =
  /^(?!\d{4}：)(?:((?:19|20)\d{2}))?(.+?)：(.+)-([^-]+)\.md$/u;
const UPDATED_AT_RE = /更新时间[:：]\s*(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/;
const PROMO_LINE_RE = /^✅信誉平台：/u;
const NEWS_MARKER = '-----------------------热点新闻导读------------------------';
const NEWS_TITLE_RE = /^原标题：(.+?)\s+简介：(.+?)(?:\s*\|\s*原文链接：.*)?$/u;
const FRONTMATTER_DELIMITER = '---';
const FRONTMATTER_LINE_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/;
const FRONTMATTER_ALLOWED = new Set([
  'title', 'slug', 'category', 'source', 'topic', 'published_at', 'status',
]);

/** Parse `<year>?<category>：<topic>-<publisher>.md` into metadata fields. */
export function parseDocumentName(fileName) {
  if (typeof fileName !== 'string' || !fileName.endsWith('.md')) {
    throw new ContentError(`Expected a .md file name, got: ${String(fileName)}`, ERROR_CODES.INVALID_NAME);
  }
  if (UNSAFE_NAME_RE.test(fileName)) {
    throw new ContentError(`Unsafe characters in file name: ${fileName}`, ERROR_CODES.INVALID_NAME);
  }
  const match = DOCUMENT_NAME_RE.exec(fileName);
  if (!match) {
    throw new ContentError(`File name does not match content naming convention: ${fileName}`, ERROR_CODES.INVALID_NAME);
  }
  const [, year, category, topic, publisher] = match;
  const fields = [category, topic, publisher];
  if (fields.some((field) => !field || field.trim() !== field || field.length === 0)) {
    throw new ContentError(`Malformed metadata segments in: ${fileName}`, ERROR_CODES.INVALID_NAME);
  }
  const title = `${year ?? ''}${category}：${topic}-${publisher}`;
  const titleCheck = validateTitle(title);
  if (!titleCheck.ok) {
    throw new ContentError(`Invalid title derived from file name: ${titleCheck.reason}`, ERROR_CODES.INVALID_TITLE, { fileName });
  }
  return {
    year: year ?? null,
    category,
    topic,
    publisher,
    id: fileName.slice(0, -3),
  };
}

/** Normalize line endings of decoded text to LF for line-wise parsing. */
function toLf(text) {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/**
 * Parse a minimal frontmatter block into data and line-scoped diagnostics.
 * Broken frontmatter is reported as a diagnostic rather than aborting the whole file.
 */
function parseFrontmatterLines(lines, fileName, diagnostics) {
  if (lines[0] !== FRONTMATTER_DELIMITER) return { data: {}, bodyStart: 0, hasFrontmatter: false };
  const end = lines.indexOf(FRONTMATTER_DELIMITER, 1);
  if (end === -1) {
    diagnostics.push(contentError(
      ERROR_CODES.INVALID_FRONTMATTER,
      'Unterminated frontmatter delimiter',
      { file: fileName, line: 1 },
    ));
    return { data: {}, bodyStart: 1, hasFrontmatter: true };
  }
  if (end - 1 > BOUNDARY_LIMITS.MAX_FRONTMATTER_LINES) {
    diagnostics.push(contentError(
      ERROR_CODES.INVALID_FRONTMATTER,
      `Frontmatter exceeds ${BOUNDARY_LIMITS.MAX_FRONTMATTER_LINES} lines`,
      { file: fileName, line: 1 },
    ));
  }
  const data = {};
  const seen = new Set();
  for (let i = 1; i < end; i += 1) {
    const raw = lines[i];
    const lineNo = i + 1;
    if (!raw.trim()) continue;
    const match = FRONTMATTER_LINE_RE.exec(raw);
    if (!match) {
      diagnostics.push(contentError(
        ERROR_CODES.INVALID_FRONTMATTER,
        `invalid frontmatter line "${raw.slice(0, 120)}"`,
        { file: fileName, line: lineNo },
      ));
      continue;
    }
    const [, key, rawValue] = match;
    const fieldCheck = validateFrontmatterField(key, rawValue, FRONTMATTER_ALLOWED);
    if (!fieldCheck.ok) {
      diagnostics.push(contentError(
        ERROR_CODES.INVALID_FRONTMATTER,
        fieldCheck.reason,
        { file: fileName, line: lineNo },
      ));
      continue;
    }
    if (seen.has(key)) {
      diagnostics.push(contentError(
        ERROR_CODES.INVALID_FRONTMATTER,
        `duplicate frontmatter key "${key}"`,
        { file: fileName, line: lineNo },
      ));
      continue;
    }
    seen.add(key);
    const trimmed = rawValue.trim();
    const quoted = /^(['"])(.*)\1$/.exec(trimmed);
    if (quoted && quoted[1] === '"') {
      data[key] = quoted[2].replaceAll('\\"', '"').replaceAll('\\\\', '\\');
    } else if (quoted) {
      data[key] = quoted[2];
    } else if (trimmed.includes('"') || trimmed.includes("'")) {
      diagnostics.push(contentError(
        ERROR_CODES.INVALID_FRONTMATTER,
        `unbalanced quotes for "${key}"`,
        { file: fileName, line: lineNo },
      ));
    } else {
      data[key] = trimmed;
    }
  }
  return { data, bodyStart: end + 1, hasFrontmatter: true };
}

/** Parse the structured sections and boundary diagnostics of one Markdown document. */
export function parseDocument(text, fileName = 'unknown.md', options = {}) {
  if (typeof text !== 'string') {
    throw new ContentError('Document text must be a string', ERROR_CODES.INVALID_DOCUMENT, { fileName });
  }
  const meta = parseDocumentName(fileName);
  const diagnostics = [];
  const decoded = stripBom(text);
  const hasBom = text.startsWith('\uFEFF');
  if (hasIllegalChars(decoded)) {
    diagnostics.push(contentError(
      ERROR_CODES.INVALID_DOCUMENT,
      'document contains illegal control characters (NUL or C0/C1 controls)',
      { file: fileName },
    ));
  }
  const lines = toLf(decoded).split('\n');
  const fm = parseFrontmatterLines(lines, fileName, diagnostics);

  if (decoded.trim().length === 0 || fm.bodyStart >= lines.length && fm.data && Object.keys(fm.data).length === 0) {
    diagnostics.push(contentError(
      ERROR_CODES.EMPTY_DOCUMENT,
      'document is empty or contains only whitespace/frontmatter',
      { file: fileName },
    ));
  }

  const title = fm.data.title ?? meta.id;
  const titleCheck = validateTitle(title);
  if (!titleCheck.ok) {
    diagnostics.push(contentError(
      titleCheck.code,
      titleCheck.reason,
      { file: fileName, line: fm.data.title !== undefined ? 2 : undefined },
    ));
  }
  if (typeof fm.data.slug === 'string' && fm.data.slug.length > BOUNDARY_LIMITS.MAX_SLUG_LENGTH) {
    diagnostics.push(contentError(
      ERROR_CODES.INVALID_TITLE,
      `slug exceeds ${BOUNDARY_LIMITS.MAX_SLUG_LENGTH} characters`,
      { file: fileName },
    ));
  }
  for (const issue of validateLinks(decoded, options.linkOptions)) {
    diagnostics.push(contentError(
      ERROR_CODES.INVALID_LINK,
      issue.reason,
      { file: fileName, details: issue.link },
    ));
  }
  if (options.seenSlugs && typeof fm.data.slug === 'string' && fm.data.slug) {
    const owner = options.seenSlugs.get(fm.data.slug);
    if (owner && owner !== fileName) {
      diagnostics.push(contentError(
        ERROR_CODES.DUPLICATE_SLUG,
        `duplicate slug "${fm.data.slug}" also used by ${owner}`,
        { file: fileName },
      ));
    } else if (!owner) {
      options.seenSlugs.set(fm.data.slug, fileName);
    }
  }

  const promo = [];
  const body = [];
  const news = [];
  let updatedAt = null;
  let inNews = false;

  for (let i = fm.bodyStart; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes(NEWS_MARKER)) {
      inNews = true;
      continue;
    }
    const timeMatch = UPDATED_AT_RE.exec(line.trim());
    if (timeMatch && !updatedAt) {
      updatedAt = timeMatch[1];
      continue;
    }
    if (!inNews && PROMO_LINE_RE.test(line)) {
      promo.push(line.trim());
      continue;
    }
    if (inNews) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const newsMatch = NEWS_TITLE_RE.exec(trimmed);
      if (newsMatch) {
        news.push({ title: newsMatch[1].trim(), summary: newsMatch[2].trim() });
      }
      continue;
    }
    body.push(line);
  }

  return {
    ...meta,
    fileName,
    title,
    frontmatter: fm.data,
    hasFrontmatter: fm.hasFrontmatter,
    hasBom,
    updatedAt,
    promo,
    body,
    news,
    lines,
    bodyText: body.join('\n').trim(),
    lineCount: lines.length,
    diagnostics,
  };
}

/** Parse manifest or build config JSON with a caller-supplied error code. */
export function parseJson(raw, code = ERROR_CODES.INVALID_CONFIG, label = 'JSON') {
  if (typeof raw !== 'string') {
    throw new ContentError(`${label} must be a string`, code);
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new ContentError(`Invalid ${label}: ${error.message}`, code);
  }
}

export function documentTitle(parsed) {
  return parsed?.title ?? path.basename(parsed?.fileName ?? 'unknown.md', '.md');
}
