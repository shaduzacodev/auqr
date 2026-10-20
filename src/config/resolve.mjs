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

/** Load build.config.json from rootDir and validate required string fields. */
export async function loadBuildConfig(rootDir = getProjectRoot(), configPath = DEFAULT_CONFIG_RELATIVE_PATH) {
  const root = path.resolve(rootDir);
  const file = path.isAbsolute(configPath)
    ? path.resolve(configPath)
    : resolveFromRoot(root, configPath);
  let raw;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new ContentError(`Build config not found: ${file}`, ERROR_CODES.CONFIG_NOT_FOUND, { file });
    }
    throw new ContentError(`Unable to read build config: ${error.message}`, ERROR_CODES.INVALID_CONFIG, { file });
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ContentError(`Build config is not valid JSON: ${error.message}`, ERROR_CODES.INVALID_CONFIG, { file });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ContentError('Build config must be a JSON object', ERROR_CODES.INVALID_CONFIG, { file });
  }
  const required = ['version', 'rootDir', 'contentDir', 'manifestPath', 'schemaPath', 'outputDir'];
  const missing = required.filter((key) => typeof parsed[key] !== 'string' || parsed[key].length === 0);
  if (missing.length > 0) {
    throw new ContentError(`Build config missing required fields: ${missing.join(', ')}`, ERROR_CODES.INVALID_CONFIG, { file, missing });
  }
  for (const key of ['contentDir', 'manifestPath', 'schemaPath', 'outputDir']) {
    assertSafeRelativePath(parsed[key]);
  }
  return Object.freeze({
    ...parsed,
    configPath,
    rootDir: root,
    _paths: Object.freeze({
      config: file,
      contentDir: resolveFromRoot(root, parsed.contentDir),
      manifest: resolveFromRoot(root, parsed.manifestPath),
      schema: resolveFromRoot(root, parsed.schemaPath),
      outputDir: resolveFromRoot(root, parsed.outputDir),
    }),
  });
}
