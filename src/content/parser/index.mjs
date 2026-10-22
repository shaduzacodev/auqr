import path from 'node:path';
import { ContentError, ERROR_CODES } from '../errors.mjs';

const UNSAFE_NAME_RE = /[<>:"\\/|?*\x00-\x1f]/;
const DOCUMENT_NAME_RE =
  /^(?!\d{4}：)(?:((?:19|20)\d{2}))?(.+?)：(.+)-([^-]+)\.md$/u;
const UPDATED_AT_RE = /更新时间[:：]\s*(\d{4}-\d{2}-\d{2}(?:\s+\d{2}:\d{2}(?::\d{2})?)?)/;
const PROMO_LINE_RE = /^✅信誉平台：/u;
const NEWS_MARKER = '-----------------------热点新闻导读------------------------';
const NEWS_TITLE_RE = /^原标题：(.+?)\s+简介：(.+?)(?:\s*\|\s*原文链接：.*)?$/u;

/** Parse `<year>?<category>：<topic>-<publisher>.md` into metadata fields. */
export function parseDocumentName(fileName) {
  if (typeof fileName !== 'string' || !fileName.endsWith('.md')) {
    throw new ContentError(`Expected a .md file name, got: ${String(fileName)}`, ERROR_CODES.INVALID_NAME);
  }
  if (UNSAFE_NAME_RE.test(fileName)) {
    throw new ContentError(`Unsafe characters in file name: ${fileName}`, ERROR_CODES.INVALID_NAME);
  }
  const match = DOCUMENT_NAME_RE.exec(fileName);
  if (!match) {
    throw new ContentError(`File name does not match content naming convention: ${fileName}`, ERROR_CODES.INVALID_NAME);
  }
  const [, year, category, topic, publisher] = match;
  const fields = [category, topic, publisher];
  if (fields.some((field) => !field || field.trim() !== field || field.length === 0)) {
    throw new ContentError(`Malformed metadata segments in: ${fileName}`, ERROR_CODES.INVALID_NAME);
  }
  return {
    year: year ?? null,
    category,
    topic,
    publisher,
    id: fileName.slice(0, -3),
  };
}

/** Normalize line endings of decoded text to LF for line-wise parsing. */
function toLf(text) {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

/** Parse the structured sections of one Markdown document. */
