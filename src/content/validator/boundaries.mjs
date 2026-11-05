import { ContentError, ERROR_CODES } from '../errors.mjs';

/** Boundary limits shared by parser, validator and report generation. */
export const BOUNDARY_LIMITS = Object.freeze({
  MAX_TITLE_LENGTH: 200,
  MAX_SLUG_LENGTH: 160,
  MAX_FRONTMATTER_LINES: 128,
  MAX_FRONTMATTER_VALUE_LENGTH: 512,
  MAX_LINK_LENGTH: 2048,
  MAX_DOCUMENT_BYTES: 2 * 1024 * 1024,
  MAX_ERRORS_PER_FILE: 50,
  MAX_TOTAL_ERRORS: 1000,
});

const CONTROL_CHARS_RE = /[\x00-\x08\x0b-\x1f\x7f]/;
const INVALID_TITLE_CHARS_RE = /[<>{}|\\]/;
const FRONTMATTER_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ALLOWED_LINK_RE = /^(?:https?:\/\/|\/|#|\.\/|\.\.\/|mailto:)/i;
const MARKDOWN_LINK_RE = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const ANGLE_LINK_RE = /<(https?:\/\/[^>\s]+)>/gi;
const BARE_URL_RE = /(?:https?:\/\/|www\.)[^\s<>"'`)\]]+/gi;

/** Detect UTF-8 BOM and strip it exactly once from decoded text. */
export function stripBom(text) {
  return typeof text === 'string' ? text.replace(/^\uFEFF/, '') : text;
}

/** Return true when a string contains NUL or other disallowed control characters. */
export function hasIllegalChars(value) {
  return typeof value !== 'string' || CONTROL_CHARS_RE.test(value);
}

/** Validate a title's length, illegal characters and control characters. */
export function validateTitle(title, { maxLength = BOUNDARY_LIMITS.MAX_TITLE_LENGTH } = {}) {
  if (typeof title !== 'string' || title.trim().length === 0) {
    return { ok: false, code: ERROR_CODES.INVALID_TITLE, reason: 'empty title' };
  }
  if (title.length > maxLength) {
    return { ok: false, code: ERROR_CODES.INVALID_TITLE, reason: `title exceeds ${maxLength} characters (${title.length})` };
  }
  if (hasIllegalChars(title)) {
    return { ok: false, code: ERROR_CODES.INVALID_TITLE, reason: 'title contains control characters' };
  }
  if (INVALID_TITLE_CHARS_RE.test(title)) {
    return { ok: false, code: ERROR_CODES.INVALID_TITLE, reason: 'title contains illegal characters (< > { } | \\)' };
  }
  return { ok: true };
}

/** Assert title constraints, throwing a typed ContentError on violation. */
export function assertValidTitle(title, options = {}) {
  const result = validateTitle(title, options);
  if (!result.ok) {
    throw new ContentError(result.reason, result.code, { title: String(title).slice(0, 80) });
  }
  return title;
}

/** Validate a frontmatter key and its raw (unparsed) field value. */
export function validateFrontmatterField(key, rawValue, allowedKeys) {
  if (!FRONTMATTER_KEY_RE.test(key)) {
    return { ok: false, reason: `invalid frontmatter key "${key}"` };
  }
  if (allowedKeys && !allowedKeys.has(key)) {
    return { ok: false, reason: `unknown frontmatter key "${key}"` };
  }
  if (typeof rawValue !== 'string') {
    return { ok: false, reason: `non-string value for "${key}"` };
  }
  if (hasIllegalChars(rawValue)) {
    return { ok: false, reason: `control characters in "${key}"` };
  }
  if (rawValue.length > BOUNDARY_LIMITS.MAX_FRONTMATTER_VALUE_LENGTH) {
    return { ok: false, reason: `"${key}" exceeds ${BOUNDARY_LIMITS.MAX_FRONTMATTER_VALUE_LENGTH} characters` };
  }
  return { ok: true };
}

/** Collect link candidates from Markdown links, autolinks and bare URLs. */
export function extractLinks(text) {
  if (typeof text !== 'string') return [];
  const found = [];
  for (const match of text.matchAll(MARKDOWN_LINK_RE)) found.push(match[1]);
  for (const match of text.matchAll(ANGLE_LINK_RE)) found.push(match[1]);
  for (const match of text.matchAll(BARE_URL_RE)) found.push(match[0]);
  return found;
}

/** Validate a single link target against allowed protocols and length. */
export function validateLink(target, { allowRelative = true } = {}) {
  if (typeof target !== 'string' || target.trim().length === 0) {
    return { ok: false, reason: 'empty link target' };
  }
  if (hasIllegalChars(target)) {
    return { ok: false, reason: 'control characters in link' };
  }
  if (target.length > BOUNDARY_LIMITS.MAX_LINK_LENGTH) {
    return { ok: false, reason: `link exceeds ${BOUNDARY_LIMITS.MAX_LINK_LENGTH} characters` };
  }
  if (ALLOWED_LINK_RE.test(target.trim())) return { ok: true };
  if (/^www\./i.test(target.trim())) return { ok: true };
  if (allowRelative && !target.includes(':') && !target.startsWith('//')) return { ok: true };
  return { ok: false, reason: `disallowed link protocol or target: ${target.slice(0, 120)}` };
}

/** Validate every link in a document, returning one issue per distinct invalid link. */
export function validateLinks(text, options = {}) {
  const issues = [];
  const seen = new Set();
  for (const target of extractLinks(text)) {
    const clean = target.replace(/[.,;:!?]+$/, '');
    const result = validateLink(clean, options);
    if (!result.ok && !seen.has(clean)) {
      seen.add(clean);
      issues.push({ link: clean, reason: result.reason });
    }
  }
  return issues;
}
