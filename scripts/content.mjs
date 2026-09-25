#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ContentError,
  inventory,
  loadSchema,
  migrate,
  readManifest,
  rollback,
  validateAgainstSchema,
  verify,
  writeManifest,
} from '../src/content-inventory.mjs';

const USAGE = `Usage: node scripts/content.mjs <command> [options]

Commands:
  inventory   Scan root Markdown files and write data/content-manifest.json
  migrate     Move root Markdown files into content/2026 (verified by checksum)
  rollback    Restore content/2026 files back to the repository root
  verify      Validate manifest schema and verify checksums/encoding

Options:
  --root <dir>   Repository root (default: parent of scripts/)
  --dry-run      Preview changes without writing files (migrate/rollback)
  --help, -h     Show this help message
`;

const commandNames = new Set(['inventory', 'migrate', 'rollback', 'verify']);

export function parseArgs(argv) {
  const args = { command: null, root: null, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--dry-run') args.dryRun = true;
    else if (token === '--root') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new ContentError('--root requires a directory', 'INVALID_ARGS');
      args.root = value;
    } else if (!args.command && commandNames.has(token)) args.command = token;
    else throw new ContentError(`Unknown argument: ${token}`, 'INVALID_ARGS');
  }
  return args;
}
