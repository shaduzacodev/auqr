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
  UNSUPPORTED_ENCODING: 'UNSUPPORTED_ENCODING',
  DUPLICATE_ID: 'DUPLICATE_ID',
  MISSING_FILE: 'MISSING_FILE',
  CHECKSUM_MISMATCH: 'CHECKSUM_MISMATCH',
  TARGET_EXISTS: 'TARGET_EXISTS',
  RENDER_FAILED: 'RENDER_FAILED',
  VERIFY_FAILED: 'VERIFY_FAILED',
  UNKNOWN: 'UNKNOWN',
});

export class ContentError extends Error {
  constructor(message, code = ERROR_CODES.UNKNOWN, details = undefined) {
    super(message);
    this.name = 'ContentError';
    this.code = ERROR_CODES[code] ? code : ERROR_CODES.UNKNOWN;
    if (details !== undefined) this.details = details;
  }
}
