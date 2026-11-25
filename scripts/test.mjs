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

/** Validate the structure and threshold ranges of the runner config. */
export function validateRunnerConfig(config) {
  if (!config || typeof config !== 'object') {
    throw new ContentError('Test runner config must be an object', ERROR_CODES.INVALID_CONFIG);
  }
  if (!Array.isArray(config.testDirectories) || config.testDirectories.length === 0
    || config.testDirectories.some((dir) => typeof dir !== 'string' || !dir.trim())) {
    throw new ContentError('testDirectories must be a non-empty string array', ERROR_CODES.INVALID_CONFIG);
  }
  if (typeof config.filePattern !== 'string' || !config.filePattern) {
    throw new ContentError('filePattern must be a non-empty string', ERROR_CODES.INVALID_CONFIG);
  }
  const thresholds = config.coverage?.thresholds;
  if (!thresholds || typeof thresholds !== 'object') {
    throw new ContentError('coverage.thresholds must be an object', ERROR_CODES.INVALID_CONFIG);
  }
  for (const key of ['lines', 'branches', 'functions']) {
    const value = thresholds[key];
    if (!Number.isInteger(value) || value < 0 || value > 100) {
      throw new ContentError(`coverage.thresholds.${key} must be an integer between 0 and 100`, ERROR_CODES.INVALID_CONFIG);
    }
  }
  return config;
}

/** Build the exact node CLI arguments for a validated config and CLI options. */
export function buildNodeArgs(config, options = {}, rootDir = PROJECT_ROOT) {
  const args = ['--test'];
  const enableCoverage = options.coverage ?? config.coverage.enabled;
  if (enableCoverage) {
    args.push('--experimental-test-coverage');
    for (const key of ['lines', 'branches', 'functions']) {
      args.push(`--test-coverage-${key}=${config.coverage.thresholds[key]}`);
    }
    for (const include of config.coverage.include ?? []) {
      args.push(`--test-coverage-include=${include}`);
    }
    for (const exclude of config.coverage.exclude ?? []) {
      args.push(`--test-coverage-exclude=${exclude}`);
    }
  }
  if (options.filter) args.push(`--test-name-pattern=${options.filter}`);
  if (config.reporter) args.push(`--test-reporter=${config.reporter}`);
  args.push(...config.testDirectories.map((dir) => path.resolve(rootDir, dir)));
  return args;
}

/** Discover test files listed by a config, used by --list and config validation tests. */
