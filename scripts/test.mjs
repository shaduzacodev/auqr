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
export async function listTestFiles(config, rootDir = PROJECT_ROOT) {
  const { promises: fs } = await import('node:fs');
  const pattern = new RegExp(config.filePattern);
  const found = [];
  const walk = async (dir) => {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && pattern.test(entry.name)) found.push(full);
    }
  };
  for (const dir of config.testDirectories) await walk(path.resolve(rootDir, dir));
  return found;
}

const USAGE = [
  'Usage: node scripts/test.mjs [options]',
  '',
  'Options:',
  '  -c, --config <path>   Runner config (default: config/test-runner.json)',
  '  -f, --filter <regex>  Run only tests matching a name pattern',
  '      --coverage        Force coverage thresholds on',
  '      --no-coverage     Skip coverage collection and thresholds',
  '      --list            List discovered test files and exit',
  '  -h, --help            Show this help message',
].join('\n');

export async function main(argv = process.argv.slice(2), rootDir = PROJECT_ROOT) {
  const options = parseTestArgs(argv);
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const configPath = path.resolve(rootDir, options.config);
  const config = validateRunnerConfig(await readJsonFile(configPath));
  if (options.list) {
    const files = await listTestFiles(config, rootDir);
    process.stdout.write(`${files.map((file) => path.relative(rootDir, file)).join('\n')}\n`);
    return 0;
  }
  const args = buildNodeArgs(config, options, rootDir);
  const code = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: rootDir, stdio: 'inherit' });
    child.on('error', reject);
    child.on('exit', (status) => resolve(status ?? 1));
  });
  if (code !== 0) {
    process.stderr.write(`Test run failed with coverage thresholds from ${path.relative(rootDir, configPath)}\n`);
  }
  return code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => {
    process.exitCode = code;
  }, (error) => {
    process.stderr.write(`${formatError(error)}\n`);
    process.exitCode = 1;
  });
}
