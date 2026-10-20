import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentError, ERROR_CODES } from '../content/errors.mjs';

export const DEFAULT_CONFIG_RELATIVE_PATH = 'src/config/build.config.json';
const FORBIDDEN_SEGMENTS = new Set(['..', '.', '']);

/** Resolve a POSIX-style relative path against rootDir, rejecting traversal and absolute paths. */
