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

async function runInventory(root) {
  const manifest = await inventory(root);
  const schema = await loadSchema(root);
  const errors = validateAgainstSchema(manifest, schema);
  if (errors.length > 0) throw new ContentError('Generated manifest failed schema validation', 'INVALID_MANIFEST', errors);
  await writeManifest(root, manifest);
  return { count: manifest.count, encoding: [...new Set(manifest.entries.map((e) => e.encoding))] };
}

async function runVerify(root) {
  const result = await verify(root);
  if (!result.ok) throw new ContentError('Verification failed', 'VERIFY_FAILED', result.errors);
  return { ok: true, checked: result.checked };
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!args.command) throw new ContentError('Missing command', 'INVALID_ARGS');

  const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const root = path.resolve(args.root ?? defaultRoot);
  let result;
  switch (args.command) {
    case 'inventory': result = await runInventory(root); break;
    case 'migrate': result = await migrate(root, { dryRun: args.dryRun }); break;
    case 'rollback': result = await rollback(root, { dryRun: args.dryRun }); break;
    case 'verify': result = await runVerify(root); break;
  }
  if (args.command === 'inventory') {
    const manifest = await readManifest(root);
    process.stdout.write(`Inventoried ${result.count} documents (${result.encoding.join(', ')}); manifest: data/content-manifest.json\n`);
    process.stdout.write(`Sample: ${manifest.entries[0]?.originalName ?? '(none)'}\n`);
  } else if (args.command === 'verify') {
    process.stdout.write(`Verified ${result.checked} documents: OK\n`);
  } else {
    const verb = args.command === 'migrate' ? 'Migrated' : 'Restored';
    process.stdout.write(`${verb} ${result.moved ?? result.restored}/${result.total} documents${args.dryRun ? ' (dry run)' : ''}\n`);
  }
  return 0;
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
