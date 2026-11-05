import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ContentError, ERROR_CODES } from '../errors.mjs';
import { loadBuildConfig, resolveFromRoot } from '../config/resolve.mjs';
import {
  detectEncoding,
  detectLineEndings,
  loadDocument,
  loadDocuments,
  readJsonFile,
  sha256,
  writeFileAtomic,
} from './loader/index.mjs';
import { parseDocument, parseDocumentName } from './parser/index.mjs';
import {
  assertValidManifest,
  validateAgainstSchema,
  validateDocument,
  validateManifestIntegrity,
} from './validator/index.mjs';
import { BOUNDARY_LIMITS, stripBom } from './validator/boundaries.mjs';
import { ErrorCollector, normalizeError } from './errors/aggregate.mjs';
import { renderArtifacts, renderDocument, renderLintReport } from './renderer/index.mjs';

/** Collect and parse every document according to config (contentDir, else rootDir). */
export async function collectDocuments(config, { strict = false, collector = null } = {}) {
  const contentDir = config._paths.contentDir;
  let documents;
  try {
    const stat = await fs.stat(contentDir);
    documents = stat.isDirectory()
      ? await loadDocuments(contentDir)
      : await loadDocuments(config.rootDir);
  } catch (error) {
    if (error instanceof ContentError && error.code === ERROR_CODES.MISSING_FILE) {
      documents = await loadDocuments(config.rootDir);
    } else {
      throw error;
    }
  }
  const collected = [];
  for (const document of documents) {
    const fileName = path.basename(document.file);
    try {
      if (document.buffer.length === 0) {
        throw new ContentError('Document is empty (0 bytes)', ERROR_CODES.EMPTY_DOCUMENT, { file: fileName });
      }
      if (document.buffer.length > BOUNDARY_LIMITS.MAX_DOCUMENT_BYTES) {
        throw new ContentError(
          `Document exceeds ${BOUNDARY_LIMITS.MAX_DOCUMENT_BYTES} bytes`,
          ERROR_CODES.INVALID_DOCUMENT,
          { file: fileName },
        );
      }
      const parsed = parseDocument(document.text, fileName);
      const checked = validateDocument(parsed);
      if (collector) collector.add(checked.issues, fileName);
      else if (strict && checked.issues.length > 0) {
        throw new ContentError(`Invalid document: ${fileName}`, ERROR_CODES.INVALID_DOCUMENT, checked.issues);
      }
      collected.push({ document, parsed });
    } catch (error) {
      if (collector) collector.add(error, fileName);
      else throw error;
    }
  }
  return collected;
}

/** Build all rendered Markdown artifacts from the configured content set. */
export async function build(rootDir = undefined, options = {}) {
  const config = await loadBuildConfig(rootDir ?? options.rootDir, options.configPath);
  const collector = new ErrorCollector();
  const collected = await collectDocuments(config, { collector });
  if (collector.count > 0) {
    const report = collector.toReport({ checked: collected.length });
    throw new ContentError(
      `Build aborted: ${collector.count} error(s) across ${collector.failedFiles} file(s)`,
      ERROR_CODES.INVALID_DOCUMENT,
      report.errors,
    );
  }
  const artifacts = renderArtifacts(collected, config);
  const written = [];
  for (const artifact of artifacts) {
    const target = resolveFromRoot(config.rootDir, artifact.relativePath);
    await writeFileAtomic(target, artifact.content);
    written.push(artifact.relativePath);
  }
  return {
    ok: true,
    config: config.configPath,
    documents: collected.length,
    written,
    lineEndings: config.lineEndings ?? 'CRLF',
  };
}

/**
 * Validate manifest, source files and parsed documents without writing output.
 * Returns a structured report; never throws for content-level failures.
 */
export async function lint(rootDir = undefined, options = {}) {
  const started = Date.now();
  const collector = new ErrorCollector();
  let config;
  try {
    config = await loadBuildConfig(rootDir ?? options.rootDir, options.configPath);
  } catch (error) {
    collector.add(error);
    return collector.toReport({ checked: 0, durationMs: Date.now() - started });
  }
  let schema;
  try {
    schema = await readJsonFile(config._paths.schema, ERROR_CODES.INVALID_SCHEMA);
  } catch (error) {
    collector.add(error);
    return collector.toReport({ checked: 0, durationMs: Date.now() - started });
  }

  let manifest;
  try {
    manifest = await readJsonFile(config._paths.manifest, ERROR_CODES.INVALID_MANIFEST);
    assertValidManifest(manifest, schema);
    validateManifestIntegrity(manifest);
  } catch (error) {
    collector.add(error);
    return collector.toReport({ checked: 0, durationMs: Date.now() - started });
  }

  const seenSlugs = new Map();
  let checked = 0;
  const maxErrors = Number.isInteger(options.maxErrors) && options.maxErrors > 0 ? options.maxErrors : 0;
  for (const entry of manifest.entries) {
    if (maxErrors > 0 && collector.count > maxErrors) break;
    checked += 1;
    const file = resolveFromRoot(config.rootDir, entry.status === 'migrated' ? entry.targetFile : entry.sourceFile);
    let document;
    try {
      document = await loadDocument(file);
    } catch (error) {
      collector.add(error, entry.originalName);
      continue;
    }
    if (document.buffer.length === 0) {
      collector.add(new ContentError('Document is empty (0 bytes)', ERROR_CODES.EMPTY_DOCUMENT, { file: entry.originalName }));
      continue;
    }
    if (document.buffer.length > BOUNDARY_LIMITS.MAX_DOCUMENT_BYTES) {
      collector.add(new ContentError(
        `Document exceeds ${BOUNDARY_LIMITS.MAX_DOCUMENT_BYTES} bytes`,
        ERROR_CODES.INVALID_DOCUMENT,
        { file: entry.originalName },
      ));
      continue;
    }
    if (document.sha256 !== entry.sha256) {
      collector.add(new ContentError('checksum mismatch', ERROR_CODES.CHECKSUM_MISMATCH, undefined, { file: entry.originalName }));
    }
    if (document.encoding !== entry.encoding) {
      collector.add(new ContentError('encoding changed', ERROR_CODES.UNSUPPORTED_ENCODING, undefined, { file: entry.originalName }));
    }
    if (document.lineEndings !== entry.lineEndings) {
      collector.add(new ContentError('line endings changed', ERROR_CODES.INVALID_DOCUMENT, undefined, { file: entry.originalName }));
    }
    if (document.bytes !== entry.bytes) {
      collector.add(new ContentError('byte size changed', ERROR_CODES.INVALID_DOCUMENT, undefined, { file: entry.originalName }));
    }
    try {
      const parsed = parseDocument(document.text, entry.originalName, { seenSlugs });
      if (parsed.id !== entry.id || parsed.year !== entry.year || parsed.category !== entry.category
        || parsed.topic !== entry.topic || parsed.publisher !== entry.publisher) {
        collector.add(new ContentError('manifest metadata mismatch', ERROR_CODES.INVALID_NAME, undefined, { file: entry.originalName }));
      }
      const checkedDoc = validateDocument(parsed);
      collector.add(checkedDoc.issues, entry.originalName);
    } catch (error) {
      collector.add(error, entry.originalName);
    }
  }

  const report = collector.toReport({ checked, maxErrors, durationMs: Date.now() - started });
  if (options.includeReport) report.reportText = renderLintReport(report);
  if (options.reportPath) {
    await writeFileAtomic(resolveFromRoot(config.rootDir, options.reportPath), renderLintReport(report));
  }
  return report;
}

/** Render a single document with the configured line-ending and encoding rules. */
export async function renderFile(filePath, options = {}) {
  const document = await loadDocument(filePath);
  const fileName = path.basename(document.file);
  const parsed = validateDocument(parseDocument(document.text, fileName));
  if (!parsed.valid) {
    throw new ContentError(
      `Invalid document: ${fileName}`,
      ERROR_CODES.INVALID_DOCUMENT,
      parsed.issues.map((issue) => normalizeError(issue, fileName)),
    );
  }
  return renderDocument(parsed, {
    lineEndings: options.lineEndings ?? detectLineEndings(document.buffer),
    encoding: options.encoding ?? detectEncoding(document.buffer),
  });
}

export { ContentError, ERROR_CODES, validateAgainstSchema, parseDocumentName, sha256, stripBom };
