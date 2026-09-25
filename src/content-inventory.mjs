import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

export const SCHEMA_VERSION = '1.0.0';
export const CONTENT_DIR = 'content/2026';
export const MANIFEST_RELATIVE_PATH = 'data/content-manifest.json';
export const SCHEMA_RELATIVE_PATH = 'src/config/content-schema.json';

const DOCUMENT_NAME_RE =
  /^(?!\d{4}：)(?:((?:19|20)\d{2}))?(.+?)：(.+)-([^-]+)\.md$/u;
const UNSAFE_NAME_RE = /[<>:"\\/|?*\x00-\x1f]/;

export class ContentError extends Error {
  constructor(message, code = 'CONTENT_ERROR', details = undefined) {
    super(message);
    this.name = 'ContentError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** Normalize a POSIX-style relative path, rejecting traversal and absolute paths. */
export function assertSafeRelativePath(relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new ContentError('Relative path must be a non-empty string', 'INVALID_PATH');
  }
  if (path.isAbsolute(relativePath) || relativePath.includes('\\')) {
    throw new ContentError(`Path must be POSIX-relative: ${relativePath}`, 'INVALID_PATH');
  }
  const segments = relativePath.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) {
    throw new ContentError(`Unsafe path segments in: ${relativePath}`, 'INVALID_PATH');
  }
  return relativePath;
}

/** Parse `<year>?<category>：<topic>-<publisher>.md` into metadata fields. */
export function parseDocumentName(fileName) {
  if (typeof fileName !== 'string' || !fileName.endsWith('.md')) {
    throw new ContentError(`Expected a .md file name, got: ${String(fileName)}`, 'INVALID_NAME');
  }
  if (UNSAFE_NAME_RE.test(fileName)) {
    throw new ContentError(`Unsafe characters in file name: ${fileName}`, 'INVALID_NAME');
  }
  const match = DOCUMENT_NAME_RE.exec(fileName);
  if (!match) {
    throw new ContentError(`File name does not match content naming convention: ${fileName}`, 'INVALID_NAME');
  }
  const [, year, category, topic, publisher] = match;
  const fields = [category, topic, publisher];
  if (fields.some((field) => !field || field.trim() !== field || field.length === 0)) {
    throw new ContentError(`Malformed metadata segments in: ${fileName}`, 'INVALID_NAME');
  }
  return {
    year: year ?? null,
    category,
    topic,
    publisher,
    id: fileName.slice(0, -3),
  };
}

/** Detect UTF-8 BOM / UTF-8 / unknown without silently replacing invalid bytes. */
export function detectEncoding(buffer) {
  if (!(buffer instanceof Buffer)) {
    throw new ContentError('Encoding detection expects a Buffer', 'INVALID_BUFFER');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return 'utf-8-bom';
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return 'utf-8';
  } catch {
    return 'unknown';
  }
}

/** Detect CRLF, LF, mixed or no line endings. */
export function detectLineEndings(buffer) {
  if (!(buffer instanceof Buffer)) {
    throw new ContentError('Line ending detection expects a Buffer', 'INVALID_BUFFER');
  }
  const text = buffer.toString('latin1');
  const crlf = text.includes('\r\n');
  const lf = text.replace(/\r\n/g, '').includes('\n');
  const cr = text.replace(/\r\n/g, '').includes('\r');
  if (crlf && (lf || cr)) return 'mixed';
  if (crlf) return 'CRLF';
  if (lf || cr) return 'LF';
  return 'none';
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/** Build one manifest entry from a raw file name and its bytes. */
export function buildEntry(fileName, buffer, status = 'pending') {
  const meta = parseDocumentName(fileName);
  return {
    id: meta.id,
    originalName: fileName,
    sourceFile: fileName,
    targetFile: `${CONTENT_DIR}/${fileName}`,
    sha256: sha256(buffer),
    bytes: buffer.length,
    encoding: detectEncoding(buffer),
    lineEndings: detectLineEndings(buffer),
    year: meta.year,
    category: meta.category,
    topic: meta.topic,
    publisher: meta.publisher,
    status,
  };
}

async function isFile(filePath) {
  try {
    return (await fs.lstat(filePath)).isFile();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Scan root-level Markdown files and produce a deterministic manifest. */
export async function inventory(rootDir, { generatedAt = new Date().toISOString() } = {}) {
  const root = path.resolve(rootDir);
  const names = (await fs.readdir(root, { withFileTypes: true }))
    .filter((dirent) => dirent.isFile() && dirent.name.endsWith('.md'))
    .map((dirent) => dirent.name)
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));

  const entries = [];
  const seen = new Set();
  for (const name of names) {
    const meta = parseDocumentName(name);
    if (seen.has(meta.id)) {
      throw new ContentError(`Duplicate content id: ${meta.id}`, 'DUPLICATE_ID', { name });
    }
    seen.add(meta.id);
    const buffer = await fs.readFile(path.join(root, name));
    entries.push(buildEntry(name, buffer, 'pending'));
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt,
    rootDir: '.',
    contentDir: CONTENT_DIR,
    count: entries.length,
    entries,
  };
}

/** Minimal JSON Schema (draft 2020-12 subset) validator with no external dependencies. */
export function validateAgainstSchema(value, schema, rootSchema = schema, pathLabel = '$') {
  const errors = [];
  const add = (msg) => errors.push(`${pathLabel}: ${msg}`);

  if (schema.$ref) {
    const ref = schema.$ref;
    if (!ref.startsWith('#/')) {
      add(`unsupported $ref ${ref}`);
      return errors;
    }
    const target = ref.slice(2).split('/').reduce((node, key) => node?.[key], rootSchema);
    if (!target || typeof target !== 'object') {
      add(`unresolved $ref ${ref}`);
      return errors;
    }
    return validateAgainstSchema(value, target, rootSchema, pathLabel);
  }
  if (schema.const !== undefined && value !== schema.const) {
    add(`expected constant ${JSON.stringify(schema.const)}`);
    return errors;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    add(`must be one of ${schema.enum.join(', ')}`);
    return errors;
  }
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length > 0) {
    const actual = value === null
      ? 'null'
      : Array.isArray(value)
        ? 'array'
        : typeof value === 'number'
          ? Number.isInteger(value) ? 'integer' : 'number'
          : typeof value;
    const allowed = types.some((t) => (t === 'number' && actual === 'integer') || t === actual);
    if (!allowed) {
      add(`expected type ${types.join('|')}, got ${actual}`);
      return errors;
    }
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      add(`must be at least ${schema.minLength} characters`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      add(`does not match pattern ${schema.pattern}`);
    }
    if (schema.format === 'date-time' && Number.isNaN(Date.parse(value))) {
      add('must be a valid ISO date-time');
    }
  }
  if (typeof value === 'number' && typeof schema.minimum === 'number' && value < schema.minimum) {
    add(`must be >= ${schema.minimum}`);
  }
  if (Array.isArray(value)) {
    if (schema.items) {
      for (let i = 0; i < value.length; i += 1) {
        errors.push(...validateAgainstSchema(value[i], schema.items, rootSchema, `${pathLabel}[${i}]`));
      }
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) add(`missing required property "${key}"`);
      }
    }
    const props = schema.properties ?? {};
    for (const [key, item] of Object.entries(value)) {
      if (props[key]) {
        errors.push(...validateAgainstSchema(item, props[key], rootSchema, `${pathLabel}.${key}`));
      } else if (schema.additionalProperties === false) {
        add(`unexpected property "${key}"`);
      }
    }
  }
  return errors;
}

export async function loadSchema(rootDir) {
  const raw = await fs.readFile(path.join(path.resolve(rootDir), SCHEMA_RELATIVE_PATH), 'utf8');
  return JSON.parse(raw);
}
