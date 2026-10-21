import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ContentError, ERROR_CODES } from './errors.mjs';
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
import { renderArtifacts, renderDocument, renderLintReport } from './renderer/index.mjs';

/** Collect and parse every document according to config (contentDir, else rootDir). */
export async function collectDocuments(config) {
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
  return documents.map((document) => ({
    document,
    parsed: validateDocument(parseDocument(document.text, path.basename(document.file))),
  }));
}

/** Build all rendered Markdown artifacts from the configured content set. */
export async function build(rootDir = undefined, options = {}) {
  const config = await loadBuildConfig(rootDir ?? options.rootDir, options.configPath);
  const collected = await collectDocuments(config);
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
