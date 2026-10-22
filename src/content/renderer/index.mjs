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
