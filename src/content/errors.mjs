/** Structured error codes shared by the content pipeline, config loader and CLI. */
export const ERROR_CODES = Object.freeze({
  INVALID_ARGS: 'INVALID_ARGS',
  INVALID_PATH: 'INVALID_PATH',
  INVALID_CONFIG: 'INVALID_CONFIG',
  CONFIG_NOT_FOUND: 'CONFIG_NOT_FOUND',
  INVALID_NAME: 'INVALID_NAME',
  INVALID_BUFFER: 'INVALID_BUFFER',
  INVALID_MANIFEST: 'INVALID_MANIFEST',
  INVALID_DOCUMENT: 'INVALID_DOCUMENT',
  INVALID_SCHEMA: 'INVALID_SCHEMA',
  INVALID_FRONTMATTER: 'INVALID_FRONTMATTER',
  DUPLICATE_SLUG: 'DUPLICATE_SLUG',
  INVALID_DATE: 'INVALID_DATE',
  MISSING_SOURCE: 'MISSING_SOURCE',
  INVALID_STATUS: 'INVALID_STATUS',
  UNSUPPORTED_ENCODING: 'UNSUPPORTED_ENCODING',
  DUPLICATE_ID: 'DUPLICATE_ID',
  MISSING_FILE: 'MISSING_FILE',
  CHECKSUM_MISMATCH: 'CHECKSUM_MISMATCH',
  TARGET_EXISTS: 'TARGET_EXISTS',
  RENDER_FAILED: 'RENDER_FAILED',
  VERIFY_FAILED: 'VERIFY_FAILED',
  EMPTY_DOCUMENT: 'EMPTY_DOCUMENT',
  INVALID_TITLE: 'INVALID_TITLE',
  INVALID_LINK: 'INVALID_LINK',
  ERROR_LIMIT_EXCEEDED: 'ERROR_LIMIT_EXCEEDED',
  UNKNOWN: 'UNKNOWN',
});

/** Codes that identify a content-level boundary violation in a per-file report. */
export const BOUNDARY_ERROR_CODES = Object.freeze([
  'EMPTY_DOCUMENT',
  'INVALID_FRONTMATTER',
  'INVALID_TITLE',
  'INVALID_NAME',
  'DUPLICATE_SLUG',
  'INVALID_DATE',
  'INVALID_STATUS',
  'MISSING_SOURCE',
  'INVALID_LINK',
  'UNSUPPORTED_ENCODING',
  'INVALID_DOCUMENT',
  'DUPLICATE_ID',
]);

export class ContentError extends Error {
  constructor(message, code = ERROR_CODES.UNKNOWN, details = undefined, context = undefined) {
    super(message);
    this.name = 'ContentError';
    this.code = ERROR_CODES[code] ? code : ERROR_CODES.UNKNOWN;
    if (details !== undefined) this.details = details;
    if (context !== undefined) this.context = context;
  }
}

/** Construct a typed error bound to a specific file and line, for aggregation. */
export function contentError(code, message, { file, line, details } = {}) {
  const context = {};
  if (file !== undefined) context.file = file;
  if (line !== undefined) context.line = line;
  return new ContentError(
    message,
    ERROR_CODES[code] ? code : ERROR_CODES.UNKNOWN,
    details,
    Object.keys(context).length > 0 ? context : undefined,
  );
}

/** Convert any thrown value into a structured error with a known code. */
export function toContentError(error, fallbackCode = ERROR_CODES.UNKNOWN) {
  if (error instanceof ContentError) return error;
  if (error instanceof Error) {
    const err = new ContentError(
      error.message,
      error.code && ERROR_CODES[error.code] ? error.code : fallbackCode,
    );
    if (error.file !== undefined || error.line !== undefined) {
      err.context = { file: error.file, line: error.line };
    }
    return err;
  }
  return new ContentError(String(error), fallbackCode);
}

/** Format a single structured error for CLI stderr output. */
export function formatError(error) {
  const err = toContentError(error);
  const location = err.context?.file
    ? `${err.context.file}${err.context.line ? `:${err.context.line}` : ''}: `
    : '';
  const detail = err.details
    ? `\n${Array.isArray(err.details) ? err.details.join('\n') : JSON.stringify(err.details)}`
    : '';
  return `Error [${err.code}]: ${location}${err.message}${detail}`;
}

/** Format every error of an aggregated report as stable, human-readable lines. */
export function formatErrors(errors) {
  const list = Array.isArray(errors) ? errors : [errors];
  return list.map((error) => formatError(error)).join('\n');
}
