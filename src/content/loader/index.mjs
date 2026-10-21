import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ContentError, ERROR_CODES } from '../errors.mjs';
import { assertSafeRelativePath } from '../../config/resolve.mjs';

/** Detect UTF-8 BOM / UTF-8 / unknown without silently replacing invalid bytes. */
export function detectEncoding(buffer) {
  if (!(buffer instanceof Buffer)) {
    throw new ContentError('Encoding detection expects a Buffer', ERROR_CODES.INVALID_BUFFER);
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
    throw new ContentError('Line ending detection expects a Buffer', ERROR_CODES.INVALID_BUFFER);
  }
  const text = buffer.toString('latin1');
  const crlf = text.includes('\r\n');
  const stripped = text.replace(/\r\n/g, '');
  const lf = stripped.includes('\n');
  const cr = stripped.includes('\r');
  if (crlf && (lf || cr)) return 'mixed';
  if (crlf) return 'CRLF';
  if (lf || cr) return 'LF';
  return 'none';
}

export function sha256(buffer) {
  if (!(buffer instanceof Buffer)) {
    throw new ContentError('Checksum expects a Buffer', ERROR_CODES.INVALID_BUFFER);
  }
  return createHash('sha256').update(buffer).digest('hex');
}

export async function isFile(filePath) {
  try {
    return (await fs.lstat(filePath)).isFile();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Read a JSON file with structured errors. */
export async function readJsonFile(filePath, code = ERROR_CODES.INVALID_CONFIG) {
  let raw;
  try {
    raw = await fs.readFile(filePath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new ContentError(`File not found: ${filePath}`, ERROR_CODES.MISSING_FILE, { file: filePath });
    }
    throw new ContentError(`Unable to read file ${filePath}: ${error.message}`, code, { file: filePath });
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new ContentError(`Invalid JSON in ${filePath}: ${error.message}`, code, { file: filePath });
  }
}

/** Load one document from disk, preserving original bytes and line endings. */
export async function loadDocument(filePath) {
  const absolute = path.resolve(filePath);
  let buffer;
  try {
    buffer = await fs.readFile(absolute);
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new ContentError(`Document not found: ${absolute}`, ERROR_CODES.MISSING_FILE, { file: absolute });
    }
    throw new ContentError(`Unable to read document ${absolute}: ${error.message}`, ERROR_CODES.INVALID_DOCUMENT, { file: absolute });
  }
  const encoding = detectEncoding(buffer);
  if (encoding === 'unknown') {
    throw new ContentError(`Unsupported encoding in document: ${absolute}`, ERROR_CODES.UNSUPPORTED_ENCODING, { file: absolute });
  }
  return {
    file: absolute,
    buffer,
    text: buffer.toString('utf8').replace(/^\uFEFF/, ''),
    encoding,
    lineEndings: detectLineEndings(buffer),
    bytes: buffer.length,
    sha256: sha256(buffer),
  };
}

/** Load every .md document directly under rootDir in deterministic locale order. */
export async function loadDocuments(rootDir, { includeSubdirs = false } = {}) {
  const root = path.resolve(rootDir);
  let dirents;
  try {
    dirents = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new ContentError(`Content directory not found: ${root}`, ERROR_CODES.MISSING_FILE, { file: root });
    }
    throw new ContentError(`Unable to read content directory ${root}: ${error.message}`, ERROR_CODES.INVALID_PATH, { file: root });
  }
  const names = dirents
    .filter((d) => d.name.endsWith('.md') && (d.isFile() || (includeSubdirs && d.isDirectory())))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const documents = [];
  for (const name of names) {
    const relative = assertSafeRelativePath(name);
    documents.push(await loadDocument(path.join(root, relative)));
  }
  return documents;
}

/** Write a file atomically via a temporary sibling file. */
export async function writeFileAtomic(filePath, content) {
  const absolute = path.resolve(filePath);
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  const tmp = `${absolute}.tmp`;
  await fs.writeFile(tmp, content, 'utf8');
  await fs.rename(tmp, absolute);
  return absolute;
}
