import path from 'node:path';
import { ContentError, ERROR_CODES } from '../errors.mjs';

const EOL_BY_NAME = Object.freeze({ CRLF: '\r\n', LF: '\n', mixed: '\r\n', none: '' });

export function resolveEol(lineEndings = 'CRLF') {
  const eol = EOL_BY_NAME[lineEndings];
  if (eol === undefined) {
    throw new ContentError(`Unsupported line ending mode: ${lineEndings}`, ERROR_CODES.RENDER_FAILED);
  }
  return eol;
}

/**
 * Render a parsed document back to Markdown while preserving the original line
 * sequence, trailing newline and BOM (lossless round-trip of source semantics).
 */
export function renderDocument(parsed, { lineEndings = 'CRLF', encoding = 'utf-8' } = {}) {
  if (!parsed || !Array.isArray(parsed.lines)) {
    throw new ContentError('renderDocument expects a parsed document with lines', ERROR_CODES.RENDER_FAILED);
  }
  const eol = resolveEol(lineEndings);
  const body = parsed.lines.join(eol);
  const bom = encoding === 'utf-8-bom' ? '\uFEFF' : '';
  return `${bom}${body}`;
}

/** Render a deterministic Markdown index for a collection of parsed documents. */
