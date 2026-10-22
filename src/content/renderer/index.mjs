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
export function renderIndex(documents, { title = '# Content Index', eol = '\r\n' } = {}) {
  if (!Array.isArray(documents)) {
    throw new ContentError('renderIndex expects an array of documents', ERROR_CODES.RENDER_FAILED);
  }
  const sorted = [...documents].sort((a, b) => String(a.id).localeCompare(String(b.id), 'zh-CN'));
  const lines = [title, '', `Total: ${sorted.length}`, '', '| ID | Category | Topic | Publisher | Updated |', '| --- | --- | --- | --- | --- |'];
  for (const doc of sorted) {
    const cells = [doc.id, doc.category, doc.topic, doc.publisher, doc.updatedAt ?? '']
      .map((value) => String(value ?? '').replaceAll('|', '\\|').replaceAll('\r', ' ').replaceAll('\n', ' '));
    lines.push(`| ${cells.join(' | ')} |`);
  }
  return `${lines.join(eol)}${eol}`;
}

/** Render structured lint results as deterministic JSON. */
export function renderLintReport(report) {
  if (!report || typeof report !== 'object') {
    throw new ContentError('renderLintReport expects a report object', ERROR_CODES.RENDER_FAILED);
  }
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** Produce every build artifact (rendered Markdown + index) in memory. */
export function renderArtifacts(documents, config) {
  if (!Array.isArray(documents)) {
    throw new ContentError('renderArtifacts expects an array of documents', ERROR_CODES.RENDER_FAILED);
  }
  const lineEndings = config?.lineEndings ?? 'CRLF';
  const indexFile = config?.documentIndexFile ?? 'INDEX.md';
  const eol = resolveEol(lineEndings);
  const indexContent = renderIndex(documents, { eol });
  const artifacts = documents.map(({ document, parsed }) => ({
    relativePath: path.posix.join(config.outputDir ?? 'dist/content', path.basename(parsed.fileName)),
    content: renderDocument(parsed, { lineEndings, encoding: document.encoding }),
  }));
  artifacts.push({
    relativePath: path.posix.join(config.outputDir ?? 'dist/content', indexFile),
    content: indexContent,
  });
  return artifacts;
}
