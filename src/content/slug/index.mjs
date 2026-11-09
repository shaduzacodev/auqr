import { createHash } from 'node:crypto';
import { ContentError, ERROR_CODES } from '../errors.mjs';
import { BOUNDARY_LIMITS } from '../validator/boundaries.mjs';

/** Valid canonical slug pattern shared by frontmatter and generated indexes. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DEFAULT_MAX_LENGTH = BOUNDARY_LIMITS.MAX_SLUG_LENGTH;
const HASH_HEX_LENGTH = 8;

/**
 * Unicode normalization map for compatibility forms that NFKD does not decompose
 * into ASCII (full-width Latin/digits, mathematical bold/sans/monospace, circled
 * numbers, Roman numerals, CJK compatibility ideographs).
 */
const COMPAT_MAP = Object.freeze({
  '⓪': '0', '①': '1', '②': '2', '③': '3', '④': '4',
  '⑤': '5', '⑥': '6', '⑦': '7', '⑧': '8', '⑨': '9',
  '⑴': '1', '⑵': '2', '⑶': '3', '⑷': '4', '⑸': '5',
  '⑹': '6', '⑺': '7', '⑻': '8', '⑼': '9', '⑽': '10',
  'ⅰ': 'i', 'ⅱ': 'ii', 'ⅲ': 'iii', 'ⅳ': 'iv', 'ⅴ': 'v',
  'ⅵ': 'vi', 'ⅶ': 'vii', 'ⅷ': 'viii', 'ⅸ': 'ix', 'ⅹ': 'x',
  'Ⅰ': 'I', 'Ⅱ': 'II', 'Ⅲ': 'III', 'Ⅳ': 'IV', 'Ⅴ': 'V',
  'Ⅵ': 'VI', 'Ⅶ': 'VII', 'Ⅷ': 'VIII', 'Ⅸ': 'IX', 'Ⅹ': 'X',
  '№': 'no', '℡': 'tel', '℃': 'c', '℉': 'f',
});
