#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentError, ERROR_CODES } from '../src/content/errors.mjs';
import { readJsonFile, writeFileAtomic } from '../src/content/loader/index.mjs';
import { lintCollection, normalizeCollection } from '../src/content/normalize/index.mjs';
import { renderLintReport } from '../src/content/renderer/index.mjs';

const DEFAULT_SCHEMA = 'src/config/frontmatter-schema.json';
const DEFAULT_REPORT = 'data/frontmatter-lint-report.json';

const USAGE = `Usage: node scripts/frontmatter.mjs <command> [options]

Commands:
  normalize   Add or repair canonical frontmatter on Markdown documents
  lint        Check frontmatter schema, duplicate slugs, invalid dates and missing sources

Options:
  --root <dir>       Repository root (default: parent of scripts/)
  --dir <dir>        Markdown directory relative to root (default: repository root)
  --schema <file>    Frontmatter schema path (default: src/config/frontmatter-schema.json)
  --limit <n>        Process only the first n documents (sorted by zh-CN locale)
  --sample <list>    Comma-separated exact .md filenames to process
  --report <file>    Write lint report JSON to this relative path
  --dry-run          Preview normalization without writing files
  --help, -h         Show this help message
`;

export function parseArgs(argv) {
  const args = {
    command: null, root: null, dir: null, schema: DEFAULT_SCHEMA,
    limit: null, sample: null, report: null, dryRun: false, help: false,
  };
  const valueOptions = new Set(['--root', '--dir', '--schema', '--limit', '--sample', '--report']);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--dry-run') args.dryRun = true;
    else if (valueOptions.has(token)) {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new ContentError(`${token} requires a value`, ERROR_CODES.INVALID_ARGS);
      if (token === '--limit') {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 1) throw new ContentError('--limit must be a positive integer', ERROR_CODES.INVALID_ARGS);
        args.limit = n;
      } else if (token === '--sample') {
        args.sample = value.split(',').map((s) => s.trim()).filter(Boolean);
        if (args.sample.length === 0) throw new ContentError('--sample requires at least one filename', ERROR_CODES.INVALID_ARGS);
      } else {
        args[token.slice(2)] = value;
      }
    } else if (!args.command && (token === 'normalize' || token === 'lint')) args.command = token;
    else throw new ContentError(`Unknown argument: ${token}`, ERROR_CODES.INVALID_ARGS);
  }
  if (args.sample && args.limit !== null) {
    throw new ContentError('--sample and --limit cannot be combined', ERROR_CODES.INVALID_ARGS);
  }
  return args;
}

async function collectTargets(root, dir, { limit, sample }) {
  const targetDir = path.resolve(root, dir ?? '.');
  let names;
  try {
    const { readdir } = await import('node:fs/promises');
    names = (await readdir(targetDir, { withFileTypes: true }))
      .filter((d) => d.isFile() && d.name.endsWith('.md'))
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  } catch (error) {
    throw new ContentError(`Unable to read Markdown directory ${targetDir}: ${error.message}`, ERROR_CODES.MISSING_FILE, { dir: targetDir });
  }
  let selected = sample ? names.filter((n) => sample.includes(n)) : names;
  if (sample) {
    const missing = sample.filter((n) => !names.includes(n));
    if (missing.length > 0) {
      throw new ContentError(`Sample files not found: ${missing.join(', ')}`, ERROR_CODES.MISSING_FILE, { missing });
    }
  }
  if (limit !== null) selected = selected.slice(0, limit);
  return { targetDir, names: selected };
}

async function loadInputs(targetDir, names) {
  const { readFile } = await import('node:fs/promises');
  const documents = [];
  for (const fileName of names) {
    const buffer = await readFile(path.join(targetDir, fileName));
    documents.push({
      fileName,
      text: buffer.toString('utf8').replace(/^\uFEFF/, ''),
      hash: buffer.toString('hex'),
    });
  }
  return documents;
}
