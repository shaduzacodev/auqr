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
