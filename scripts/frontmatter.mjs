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

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!args.command) throw new ContentError('Missing command', ERROR_CODES.INVALID_ARGS);
  const root = path.resolve(args.root ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const schema = await readJsonFile(path.resolve(root, args.schema), ERROR_CODES.INVALID_SCHEMA);
  const { targetDir, names } = await collectTargets(root, args.dir, args);
  const documents = await loadInputs(targetDir, names);

  if (args.command === 'lint') {
    const result = lintCollection(documents, schema);
    if (args.report) {
      await writeFileAtomic(path.resolve(root, args.report), renderLintReport(result));
    }
    if (!result.ok) {
      throw new ContentError(`Frontmatter lint failed with ${result.errors.length} error(s)`, ERROR_CODES.INVALID_FRONTMATTER, result.errors);
    }
    process.stdout.write(`Frontmatter lint OK: ${result.checked} documents\n`);
    return 0;
  }

  const normalized = normalizeCollection(documents, schema);
  let written = 0;
  if (!args.dryRun) {
    for (const item of normalized.documents) {
      const bytes = Buffer.from(item.text, 'utf8');
      await writeFileAtomic(path.join(targetDir, item.fileName), bytes);
      written += 1;
    }
  }
  const errorCount = normalized.errors.length + (normalized.documents.length + normalized.errors.length < documents.length ? 1 : 0);
  if (errorCount > 0) {
    const allErrors = [...normalized.errors];
    if (normalized.documents.length + normalized.errors.length < documents.length) {
      allErrors.push('normalizeCollection dropped one or more documents');
    }
    throw new ContentError(`Frontmatter normalization failed for ${errorCount} document(s)`, ERROR_CODES.INVALID_FRONTMATTER, allErrors);
  }
  process.stdout.write(`Normalized ${normalized.documents.length}/${documents.length} documents${args.dryRun ? ' (dry run)' : ''}\n`);
  return written;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => {
    const detail = error instanceof ContentError && error.details
      ? `\n${Array.isArray(error.details) ? error.details.join('\n') : JSON.stringify(error.details)}`
      : '';
    process.stderr.write(`Error [${error.code ?? 'UNKNOWN'}]: ${error.message}${detail}\n`);
    process.exitCode = 1;
  });
}
