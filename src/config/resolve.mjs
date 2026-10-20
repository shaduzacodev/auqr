import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentError, ERROR_CODES } from '../content/errors.mjs';

export const DEFAULT_CONFIG_RELATIVE_PATH = 'src/config/build.config.json';
const FORBIDDEN_SEGMENTS = new Set(['..', '.', '']);

/** Resolve a POSIX-style relative path against rootDir, rejecting traversal and absolute paths. */
export function assertSafeRelativePath(relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new ContentError('Relative path must be a non-empty string', ERROR_CODES.INVALID_PATH);
  }
  if (path.isAbsolute(relativePath) || relativePath.includes('\\')) {
    throw new ContentError(`Path must be POSIX-relative: ${relativePath}`, ERROR_CODES.INVALID_PATH);
  }
  const segments = relativePath.split('/');
  if (segments.some((s) => FORBIDDEN_SEGMENTS.has(s))) {
    throw new ContentError(`Unsafe path segments in: ${relativePath}`, ERROR_CODES.INVALID_PATH);
  }
  return relativePath;
}

export function resolveFromRoot(rootDir, relativePath) {
  const safe = assertSafeRelativePath(relativePath);
  return path.join(path.resolve(rootDir), safe);
}

export function getProjectRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}
