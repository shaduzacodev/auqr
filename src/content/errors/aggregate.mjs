import { ContentError, ERROR_CODES, BOUNDARY_ERROR_CODES, contentError, toContentError } from '../errors.mjs';
import { BOUNDARY_LIMITS, stripBom } from '../validator/boundaries.mjs';
import { renderLintReport } from '../renderer/index.mjs';

/** Normalize any error-like object into a plain, serializable report entry. */
export function normalizeError(error, file = undefined) {
  const err = toContentError(error);
  const entry = {
    code: ERROR_CODES[err.code] ? err.code : ERROR_CODES.UNKNOWN,
    message: err.message,
  };
  const resolvedFile = err.context?.file ?? file;
  if (resolvedFile !== undefined) entry.file = resolvedFile;
  if (err.context?.line !== undefined) entry.line = err.context.line;
  if (err.details !== undefined) {
    entry.details = Array.isArray(err.details) ? err.details.map(String) : err.details;
  }
  return entry;
}

/** Aggregate per-file errors and enforce a failure threshold plus overall cap. */
export class ErrorCollector {
  constructor({ maxErrors = BOUNDARY_LIMITS.MAX_TOTAL_ERRORS, maxPerFile = BOUNDARY_LIMITS.MAX_ERRORS_PER_FILE } = {}) {
    this.maxErrors = maxErrors;
    this.maxPerFile = maxPerFile;
    this.entries = [];
    this.files = new Set();
    this.truncated = false;
    this.limitReached = false;
  }

  /** Add one error or an array of errors, optionally bound to a file. */
  add(error, file = undefined) {
    const items = Array.isArray(error) ? error : [error];
    for (const item of items) {
      const entry = item instanceof ContentError || (item && typeof item === 'object' && 'code' in item)
        ? normalizeError(item, file)
        : normalizeError(contentError(ERROR_CODES.UNKNOWN, String(item), { file }), file);
      if (this.entries.length >= this.maxErrors) {
        this.truncated = true;
        return false;
      }
      const countForFile = this.entries.filter((e) => e.file === entry.file).length;
      if (entry.file !== undefined && countForFile >= this.maxPerFile) {
        this.truncated = true;
        continue;
      }
      this.entries.push(entry);
      if (entry.file !== undefined) this.files.add(entry.file);
    }
    if (this.entries.length >= this.maxErrors) {
      this.truncated = true;
      this.limitReached = true;
    }
    return !this.limitReached;
  }

  get count() {
    return this.entries.length;
  }

  get failedFiles() {
    return this.files.size;
  }

  get ok() {
    return this.entries.length === 0;
  }

  /** Group recorded errors by file, preserving first-seen order. */
  byFile() {
    const grouped = new Map();
    for (const entry of this.entries) {
      const key = entry.file ?? '(global)';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(entry);
    }
    return grouped;
  }

  /** Produce a stable aggregate summary object for reports and CLI output. */
  toReport({ checked = 0, maxErrors = null, durationMs = 0 } = {}) {
    const byCode = {};
    for (const entry of this.entries) {
      byCode[entry.code] = (byCode[entry.code] ?? 0) + 1;
    }
    const threshold = maxErrors ?? 0;
    const thresholdExceeded = threshold > 0 && this.entries.length > threshold;
    const errors = thresholdExceeded ? this.entries.slice(0, threshold) : [...this.entries];
    return {
      ok: this.entries.length === 0 && !thresholdExceeded,
      checked,
      failedFiles: this.failedFiles,
      errorCount: this.entries.length,
      threshold,
      thresholdExceeded,
      truncated: this.truncated,
      durationMs,
      byCode,
      files: [...this.byFile().entries()].map(([file, items]) => ({ file, errors: items })),
      errors,
    };
  }
}

/** Convert aggregated error entries into typed ContentError instances. */
export function toTypedErrors(entries) {
  return entries.map((entry) => contentError(
    entry.code,
    entry.message,
    { file: entry.file, line: entry.line, details: entry.details },
  ));
}

/** Build a complete build report, optionally writing it to disk via the caller. */
export function buildBuildReport({ collector, checked = 0, maxErrors = 0, durationMs = 0, includeReport = false } = {}) {
  const report = collector.toReport({ checked, maxErrors, durationMs });
  if (includeReport) report.reportText = renderLintReport(report);
  return report;
}

/** Return true when an error code represents a content boundary violation. */
export function isBoundaryError(code) {
  return BOUNDARY_ERROR_CODES.includes(code);
}

/** Validate that raw input is not empty and does not begin with a BOM-only payload. */
export function assertNonEmptyInput(text, fileName = 'unknown.md') {
  if (typeof text !== 'string' || stripBom(text).trim().length === 0) {
    throw new ContentError('Document is empty or contains only whitespace', ERROR_CODES.EMPTY_DOCUMENT, { file: fileName });
  }
  return text;
}

export { BOUNDARY_LIMITS, ERROR_CODES };
