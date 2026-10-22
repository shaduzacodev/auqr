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
