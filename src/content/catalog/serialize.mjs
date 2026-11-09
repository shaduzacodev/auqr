import { ContentError, ERROR_CODES } from '../errors.mjs';

/** Code-point comparison used for every deterministic index ordering. */
export function compareCodePoints(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Compare arrays of sort keys lexicographically by Unicode code point. */
