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

