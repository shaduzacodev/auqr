import { createHash } from 'node:crypto';
import { ContentError, ERROR_CODES } from '../errors.mjs';
import { BOUNDARY_LIMITS } from '../validator/boundaries.mjs';

/** Valid canonical slug pattern shared by frontmatter and generated indexes. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DEFAULT_MAX_LENGTH = BOUNDARY_LIMITS.MAX_SLUG_LENGTH;
const HASH_HEX_LENGTH = 8;

/**
 * Unicode normalization map for compatibility forms that NFKD does not decompose
 * into ASCII (full-width Latin/digits, mathematical bold/sans/monospace, circled
 * numbers, Roman numerals, CJK compatibility ideographs).
 */
const COMPAT_MAP = Object.freeze({
  '⓪': '0', '①': '1', '②': '2', '③': '3', '④': '4',
  '⑤': '5', '⑥': '6', '⑦': '7', '⑧': '8', '⑨': '9',
  '⑴': '1', '⑵': '2', '⑶': '3', '⑷': '4', '⑸': '5',
  '⑹': '6', '⑺': '7', '⑻': '8', '⑼': '9', '⑽': '10',
  'ⅰ': 'i', 'ⅱ': 'ii', 'ⅲ': 'iii', 'ⅳ': 'iv', 'ⅴ': 'v',
  'ⅵ': 'vi', 'ⅶ': 'vii', 'ⅷ': 'viii', 'ⅸ': 'ix', 'ⅹ': 'x',
  'Ⅰ': 'I', 'Ⅱ': 'II', 'Ⅲ': 'III', 'Ⅳ': 'IV', 'Ⅴ': 'V',
  'Ⅵ': 'VI', 'Ⅶ': 'VII', 'Ⅷ': 'VIII', 'Ⅸ': 'IX', 'Ⅹ': 'X',
  '№': 'no', '℡': 'tel', '℃': 'c', '℉': 'f',
});

/** Normalize text to NFC-compatible lowercase ASCII tokens separated by hyphens. */
export function normalizeSlugTokens(text) {
  if (typeof text !== 'string') return '';
  const expanded = [...text.normalize('NFKC').normalize('NFKD')]
    .map((ch) => COMPAT_MAP[ch] ?? ch)
    .join('')
    .normalize('NFC');
  return expanded
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x00-\x7F]+/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Compute a deterministic 8-hex-character digest suffix for disambiguation. */
export function slugHash(...parts) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(String(part)).update('\0');
  return hash.digest('hex').slice(0, HASH_HEX_LENGTH);
}

/** Truncate a slug to maxLength without trailing or double hyphens. */
export function truncateSlug(slug, maxLength = DEFAULT_MAX_LENGTH) {
  if (!Number.isInteger(maxLength) || maxLength < HASH_HEX_LENGTH + 2) {
    throw new ContentError(`maxLength must be an integer >= ${HASH_HEX_LENGTH + 2}`, ERROR_CODES.INVALID_ARGS);
  }
  if (slug.length <= maxLength) return slug;
  return slug.slice(0, maxLength).replace(/-+$/, '');
}

/**
 * Generate a stable, lowercase ASCII slug from arbitrary Unicode text.
 * Pure CJK or emoji-only inputs fall back to `doc-<hash>` so every document
 * receives a valid, non-empty slug without losing determinism.
 */
export function generateSlug(text, { maxLength = DEFAULT_MAX_LENGTH, disambiguator = '' } = {}) {
  if (!Number.isInteger(maxLength) || maxLength < HASH_HEX_LENGTH + 2) {
    throw new ContentError(`maxLength must be an integer >= ${HASH_HEX_LENGTH + 2}`, ERROR_CODES.INVALID_ARGS);
  }
  const source = String(text ?? '').trim();
  const suffix = slugHash(source, disambiguator);
  const base = truncateSlug(normalizeSlugTokens(source), maxLength - HASH_HEX_LENGTH - 1);
  const slug = base ? `${base}-${suffix}` : `doc-${suffix}`;
  if (!SLUG_PATTERN.test(slug) || slug.length > maxLength) {
    throw new ContentError(`Generated invalid slug: ${slug}`, ERROR_CODES.DUPLICATE_SLUG);
  }
  return slug;
}

/** Return true when a slug conforms to the canonical ASCII pattern. */
export function isValidSlug(slug) {
  return typeof slug === 'string' && slug.length > 0 && slug.length <= DEFAULT_MAX_LENGTH && SLUG_PATTERN.test(slug);
}

/**
 * Allocate collision-free slugs for a sequence of documents, preserving an
 * existing valid slug when unique and otherwise appending a deterministic
 * hash suffix derived from the source title and document identity.
 */
export function allocateSlugs(entries, { maxLength = DEFAULT_MAX_LENGTH } = {}) {
  if (!Array.isArray(entries)) {
    throw new ContentError('allocateSlugs expects an array of entries', ERROR_CODES.INVALID_DOCUMENT);
  }
  const used = new Map();
  const allocated = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      throw new ContentError('allocateSlugs entries must be objects', ERROR_CODES.INVALID_DOCUMENT);
    }
    const key = String(entry.id ?? entry.fileName ?? entry.title ?? '');
    const title = String(entry.title ?? key);
    const candidate = isValidSlug(entry.slug) ? entry.slug : generateSlug(title, { maxLength });
    let slug = candidate;
    let attempt = 0;
    while (used.has(slug)) {
      attempt += 1;
      slug = generateSlug(title, { maxLength, disambiguator: `${key}:${attempt}` });
      if (attempt > 100) {
        throw new ContentError(`Unable to allocate a unique slug for ${key}`, ERROR_CODES.DUPLICATE_SLUG, { file: key });
      }
    }
    used.set(slug, key);
    allocated.push({ ...entry, slug });
  }
  return allocated;
}
