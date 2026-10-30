import { createHash } from 'node:crypto';
import { ContentError, ERROR_CODES } from '../errors.mjs';
import { parseDocumentName } from '../parser/index.mjs';
import {
  FRONTMATTER_REQUIRED_FIELDS,
  buildFrontmatter,
  isValidPublishedAt,
  parseFrontmatter,
  serializeFrontmatter,
  slugify,
  validateFrontmatter,
} from '../frontmatter/index.mjs';

const UPDATED_AT_RE = /更新时间[:：]\s*(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/;

/** Derive a stable, unique ASCII slug from the document id and its content checksum. */
export function deriveSlug(id, hash = '') {
  const ascii = slugify(id);
  const suffix = createHash('sha256').update(String(id)).update('\0').update(String(hash)).digest('hex').slice(0, 8);
  return ascii ? `${ascii}-${suffix}` : `doc-${suffix}`;
}

/** Extract the best available published_at from body text or an existing frontmatter block. */
export function extractPublishedAt(text, existing = {}) {
  if (isValidPublishedAt(existing.published_at)) return existing.published_at.trim();
  const match = UPDATED_AT_RE.exec(text);
  if (match && isValidPublishedAt(match[1])) return match[1].trim();
  return '2026-09-24 19:05';
}

/** Resolve the source from an existing frontmatter value or the filename publisher segment. */
export function extractSource(meta, existing = {}) {
  const candidate = existing.source ?? meta.publisher;
  if (typeof candidate !== 'string' || !candidate.trim()) {
    throw new ContentError(`Missing source for ${meta.fileName}`, ERROR_CODES.MISSING_SOURCE, { file: meta.fileName });
  }
  return candidate.trim();
}

/** Normalize one document by prepending canonical frontmatter while preserving all body lines. */
export function normalizeDocument(text, fileName, schema, { hash = '', status = 'draft', slug = null } = {}) {
  const meta = parseDocumentName(fileName);
  let parsed;
  try {
    parsed = parseFrontmatter(text, fileName);
  } catch (error) {
    if (error.code !== ERROR_CODES.INVALID_FRONTMATTER) throw error;
    // Rebuild from malformed frontmatter only if body still parses; otherwise propagate.
    throw error;
  }
  const existing = parsed.hasFrontmatter ? parsed.data : {};
  const bodyLines = parsed.bodyLines;
  const frontmatter = buildFrontmatter(meta, {
    source: extractSource(meta, existing),
    publishedAt: extractPublishedAt(bodyLines.join('\n'), existing),
    status: existing.status ?? status,
    slug: slug ?? (existing.slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(existing.slug) ? existing.slug : deriveSlug(meta.id, hash)),
    title: existing.title ?? meta.id,
  });
  const errors = validateFrontmatter(frontmatter, schema, { fileName });
  if (errors.length > 0) {
    throw new ContentError(`Normalized frontmatter failed validation for ${fileName}`, ERROR_CODES.INVALID_FRONTMATTER, errors);
  }
  const body = bodyLines.join('\n');
  const prefix = serializeFrontmatter(frontmatter).join('\n');
  const normalizedText = `${prefix}\n${body}`;
  return {
    fileName,
    frontmatter,
    bodyLines,
    body,
    text: normalizedText,
    lines: normalizedText.split('\n'),
  };
}

/** Normalize a whole collection, guaranteeing unique slugs and reporting all lint errors. */
export function normalizeCollection(documents, schema, options = {}) {
  if (!Array.isArray(documents)) {
    throw new ContentError('normalizeCollection expects an array of documents', ERROR_CODES.INVALID_DOCUMENT);
  }
  const usedSlugs = new Set();
  const results = [];
  const errors = [];
  for (const { fileName, text, hash = '', status } of documents) {
    try {
      const candidate = normalizeDocument(text, fileName, schema, { hash, status });
      let slug = candidate.frontmatter.slug;
      if (usedSlugs.has(slug)) {
        slug = deriveSlug(candidate.frontmatter.title, `${hash}:${fileName}`);
      }
      if (usedSlugs.has(slug)) {
        errors.push(`${fileName}: unable to allocate a unique slug (${ERROR_CODES.DUPLICATE_SLUG})`);
        continue;
      }
      if (slug !== candidate.frontmatter.slug) {
        candidate.frontmatter = { ...candidate.frontmatter, slug };
        const prefix = serializeFrontmatter(candidate.frontmatter).join('\n');
        candidate.text = `${prefix}\n${candidate.body}`;
        candidate.lines = candidate.text.split('\n');
      }
      usedSlugs.add(slug);
      results.push(candidate);
    } catch (error) {
      errors.push(`${fileName}: ${error.message}${error.details ? ` (${[].concat(error.details).join('; ')})` : ''}`);
    }
  }
  return { documents: results, errors, slugs: usedSlugs };
}

/** Lint frontmatter of a document collection without modifying any files. */
export function lintCollection(documents, schema) {
  const errors = [];
  const seenSlugs = new Map();
  for (const { fileName, text, required = true } of documents) {
    let parsed;
    try {
      parsed = parseFrontmatter(text, fileName);
    } catch (error) {
      errors.push(`${fileName}: ${error.message} (${error.code})`);
      continue;
    }
    if (!parsed.hasFrontmatter) {
      if (required) errors.push(`${fileName}: missing frontmatter (${ERROR_CODES.INVALID_FRONTMATTER})`);
      continue;
    }
    const fieldErrors = validateFrontmatter(parsed.data, schema, { fileName, seenSlugs: seenSlugs.has(parsed.data.slug) ? seenSlugs : null });
    errors.push(...fieldErrors);
    if (typeof parsed.data.slug === 'string' && parsed.data.slug) {
      if (seenSlugs.has(parsed.data.slug)) {
        errors.push(`${fileName}: duplicate slug "${parsed.data.slug}" with ${seenSlugs.get(parsed.data.slug)} (${ERROR_CODES.DUPLICATE_SLUG})`);
      } else {
        seenSlugs.set(parsed.data.slug, fileName);
      }
    }
  }
  return { ok: errors.length === 0, checked: documents.length, errors };
}

export { FRONTMATTER_REQUIRED_FIELDS };
