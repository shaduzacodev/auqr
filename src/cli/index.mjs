import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContentError, ERROR_CODES, formatError, formatErrors } from '../src/content/errors.mjs';
import { ErrorCollector, normalizeError } from '../src/content/errors/aggregate.mjs';
import { lint, build } from '../src/content/pipeline.mjs';
import { renderLintReport } from '../src/content/renderer/index.mjs';

const DEFAULT_REPORT = 'reports/build-report.json';
const USAGE = `Usage: node src/cli/index.mjs <command> [options]

Commands:
  lint     Validate documents and manifest, aggregate per-file errors
  build    Render documents into outputDir (aborts on boundary errors)

Options:
  --root <dir>        Repository root (default: project root)
  --config <file>     Build config path (default: src/config/build.config.json)
  --max-errors <n>    Fail when more than n errors are collected (default: 0 = any error)
  --report <file>     Write aggregated JSON build report (default: ${DEFAULT_REPORT} for lint)
  --include-report    Include reportText in stdout for lint
  --help, -h          Show this help message
`;

export function parseArgs(argv) {
  const args = {
    command: null, root: undefined, config: undefined,
    maxErrors: 0, report: undefined, includeReport: false, help: false,
  };
  const commands = new Set(['lint', 'build']);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--include-report') args.includeReport = true;
    else if (token === '--root' || token === '--config' || token === '--max-errors' || token === '--report') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new ContentError(`${token} requires a value`, ERROR_CODES.INVALID_ARGS);
      if (token === '--max-errors') {
        const n = Number(value);
        if (!Number.isInteger(n) || n < 0) throw new ContentError('--max-errors must be a non-negative integer', ERROR_CODES.INVALID_ARGS);
        args.maxErrors = n;
      } else {
        args[token.slice(2)] = value;
      }
    } else if (!args.command && commands.has(token)) args.command = token;
    else throw new ContentError(`Unknown argument: ${token}`, ERROR_CODES.INVALID_ARGS);
  }
  return args;
}

/** Execute a CLI command and return the process exit status. */
export async function run(argv = process.argv.slice(2), io = {}) {
  const out = io.stdout ?? ((text) => process.stdout.write(text));
  const err = io.stderr ?? ((text) => process.stderr.write(text));
  const root = io.root ?? process.cwd();
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    err(`${formatError(error)}\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    out(USAGE);
    return 0;
  }
  if (!args.command) {
    err(`${formatError(new ContentError('Missing command', ERROR_CODES.INVALID_ARGS))}\n${USAGE}`);
    return 2;
  }

  try {
    if (args.command === 'build') {
      const result = await build(args.root ?? root, { configPath: args.config });
      out(`Build OK: ${result.documents} documents, ${result.written.length} artifacts\n`);
      return 0;
    }
    const report = await lint(args.root ?? root, {
      configPath: args.config,
      maxErrors: args.maxErrors,
      includeReport: args.includeReport,
    });
    const reportPath = args.report ?? DEFAULT_REPORT;
    const absolute = path.resolve(root, reportPath);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, renderLintReport(report));
    out(`Lint ${report.ok ? 'OK' : 'FAILED'}: ${report.checked} checked, ${report.errorCount} error(s) across ${report.failedFiles} file(s); report: ${reportPath}\n`);
    if (args.includeReport) out(report.reportText);
    if (!report.ok) {
      err(`${formatErrors(report.errors.map((entry) => normalizeError(entry)))}\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    err(`${formatError(error)}\n`);
    return error.code === ERROR_CODES.INVALID_ARGS ? 2 : 1;
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  run().then((code) => { process.exitCode = code; });
}
