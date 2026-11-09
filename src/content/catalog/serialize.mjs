import { ContentError, ERROR_CODES } from '../errors.mjs';

/** Code-point comparison used for every deterministic index ordering. */
export function compareCodePoints(a, b) {
  const left = String(a ?? '');
  const right = String(b ?? '');
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Compare arrays of sort keys lexicographically by Unicode code point. */
export function compareKeys(leftKeys, rightKeys) {
  const left = Array.isArray(leftKeys) ? leftKeys : [leftKeys];
  const right = Array.isArray(rightKeys) ? rightKeys : [rightKeys];
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const result = compareCodePoints(left[i] ?? '', right[i] ?? '');
    if (result !== 0) return result;
  }
  return 0;
}

/** Sort objects by a stable key tuple with an optional secondary tie-breaker. */
export function sortDeterministic(items, keyFn, tieBreaker = null) {
  if (!Array.isArray(items)) {
    throw new ContentError('sortDeterministic expects an array', ERROR_CODES.INVALID_DOCUMENT);
  }
  return [...items].sort((a, b) => {
    const primary = compareKeys(keyFn(a), keyFn(b));
    if (primary !== 0) return primary;
    return tieBreaker ? compareKeys(tieBreaker(a), tieBreaker(b)) : 0;
  });
}

/**
 * JSON stringify with canonical key ordering and stable 2-space indentation.
 * Keys are sorted by Unicode code point, never by locale, so repeated builds
 * produce byte-identical output across environments.
 */
