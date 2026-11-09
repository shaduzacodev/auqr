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
export function canonicalStringify(value, { indent = 2 } = {}) {
  const seen = new Set();
  const serialize = (node, depth) => {
    if (node === null) return 'null';
    if (typeof node === 'string') return JSON.stringify(node);
    if (typeof node === 'number' || typeof node === 'boolean') {
      if (!Number.isFinite(node)) return 'null';
      return JSON.stringify(node);
    }
    if (typeof node !== 'object') return 'null';
    if (seen.has(node)) {
      throw new ContentError('Cannot serialize circular structure', ERROR_CODES.RENDER_FAILED);
    }
    seen.add(node);
    const pad = ' '.repeat(indent * (depth + 1));
    const closePad = ' '.repeat(indent * depth);
    if (Array.isArray(node)) {
      if (node.length === 0) return '[]';
      const items = node.map((item) => `${pad}${serialize(item, depth + 1)}`);
      seen.delete(node);
      return `[\n${items.join(',\n')}\n${closePad}]`;
    }
    const keys = Object.keys(node)
      .filter((key) => node[key] !== undefined)
      .sort(compareCodePoints);
    if (keys.length === 0) {
      seen.delete(node);
      return '{}';
    }
    const items = keys.map((key) => `${pad}${JSON.stringify(key)}: ${serialize(node[key], depth + 1)}`);
    seen.delete(node);
    return `{\n${items.join(',\n')}\n${closePad}}`;
  };
  return `${serialize(value, 0)}\n`;
}

/** Serialize a canonical JSON payload with a trailing newline. */
export function serializeJson(value) {
  return canonicalStringify(value);
}
