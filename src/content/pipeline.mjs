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
