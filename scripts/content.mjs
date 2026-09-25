#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ContentError,
  inventory,
  loadSchema,
  migrate,
  readManifest,
  rollback,
  validateAgainstSchema,
  verify,
  writeManifest,
} from '../src/content-inventory.mjs';

const USAGE = `Usage: node scripts/content.mjs <command> [options]

Commands:
  inventory   Scan root Markdown files and write data/content-manifest.json
  migrate     Move root Markdown files into content/2026 (verified by checksum)
  rollback    Restore content/2026 files back to the repository root
  verify      Validate manifest schema and verify checksums/encoding
