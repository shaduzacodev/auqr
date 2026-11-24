#!/usr/bin/env node
/** Test runner driven by config/test-runner.json with enforced coverage thresholds. */
import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { readJsonFile } from '../src/content/loader/index.mjs';
import { ContentError, ERROR_CODES, formatError } from '../src/content/errors.mjs';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CONFIG = 'config/test-runner.json';

/** Parse runner CLI flags without depending on external packages. */
export function parseTestArgs(argv = []) {
  const options = {
    config: DEFAULT_CONFIG,
    coverage: null,
    filter: null,
    list: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--list') options.list = true;
    else if (arg === '--no-coverage') options.coverage = false;
    else if (arg === '--coverage') options.coverage = true;
    else if (arg === '--config' || arg === '-c') {
      const value = argv[++i];
      if (!value) throw new ContentError('Missing value for --config', ERROR_CODES.INVALID_ARGS);
      options.config = value;
    } else if (arg === '--filter' || arg === '-f') {
      const value = argv[++i];
      if (!value) throw new ContentError('Missing value for --filter', ERROR_CODES.INVALID_ARGS);
      options.filter = value;
    } else {
      throw new ContentError(`Unknown test runner option: ${arg}`, ERROR_CODES.INVALID_ARGS);
    }
  }
  return options;
}
