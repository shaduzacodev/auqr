import { ContentError, ERROR_CODES, contentError } from '../errors.mjs';
import { assertSafeRelativePath } from '../../config/resolve.mjs';
import { BOUNDARY_LIMITS, validateTitle } from './boundaries.mjs';

/** Minimal JSON Schema (draft 2020-12 subset) validator with no external dependencies. */
export function validateAgainstSchema(value, schema, rootSchema = schema, pathLabel = '$') {
  const errors = [];
  const add = (msg) => errors.push(`${pathLabel}: ${msg}`);

  if (!schema || typeof schema !== 'object') {
    throw new ContentError('Schema must be an object', ERROR_CODES.INVALID_SCHEMA);
  }
  if (schema.$ref) {
    const ref = schema.$ref;
    if (!ref.startsWith('#/')) {
      add(`unsupported $ref ${ref}`);
      return errors;
    }
    const target = ref.slice(2).split('/').reduce((node, key) => node?.[key], rootSchema);
    if (!target || typeof target !== 'object') {
      add(`unresolved $ref ${ref}`);
      return errors;
    }
    return validateAgainstSchema(value, target, rootSchema, pathLabel);
  }
  if (schema.const !== undefined && value !== schema.const) {
    add(`expected constant ${JSON.stringify(schema.const)}`);
    return errors;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    add(`must be one of ${schema.enum.join(', ')}`);
    return errors;
  }
  const types = Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : [];
  if (types.length > 0) {
    const actual = value === null
      ? 'null'
      : Array.isArray(value)
        ? 'array'
        : typeof value === 'number'
          ? Number.isInteger(value) ? 'integer' : 'number'
          : typeof value;
    const allowed = types.some((t) => (t === 'number' && actual === 'integer') || t === actual);
    if (!allowed) {
      add(`expected type ${types.join('|')}, got ${actual}`);
      return errors;
    }
  }
  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      add(`must be at least ${schema.minLength} characters`);
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      add(`must be at most ${schema.maxLength} characters`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      add(`does not match pattern ${schema.pattern}`);
    }
    if (schema.format === 'date-time' && Number.isNaN(Date.parse(value))) {
      add('must be a valid ISO date-time');
    }
  }
  if (typeof value === 'number' && typeof schema.minimum === 'number' && value < schema.minimum) {
    add(`must be >= ${schema.minimum}`);
  }
  if (typeof value === 'number' && typeof schema.maximum === 'number' && value > schema.maximum) {
    add(`must be <= ${schema.maximum}`);
  }
  if (Array.isArray(value) && typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
    add(`must have at most ${schema.maxItems} items`);
  }
  if (Array.isArray(value)) {
    if (schema.items) {
      for (let i = 0; i < value.length; i += 1) {
        errors.push(...validateAgainstSchema(value[i], schema.items, rootSchema, `${pathLabel}[${i}]`));
      }
    }
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value);
    if (Array.isArray(schema.maxProperties) && entries.length > schema.maxProperties) {
      add(`must have at most ${schema.maxProperties} properties`);
    }
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) add(`missing required property "${key}"`);
      }
    }
    const props = schema.properties ?? {};
    for (const [key, item] of Object.entries(value)) {
      if (props[key]) {
        errors.push(...validateAgainstSchema(item, props[key], rootSchema, `${pathLabel}.${key}`));
      } else if (schema.additionalProperties === false) {
        add(`unexpected property "${key}"`);
      }
    }
  }
  return errors;
}

/** Throw a structured error when a manifest fails schema validation. */
export function assertValidManifest(manifest, schema) {
  const errors = validateAgainstSchema(manifest, schema);
  if (errors.length > 0) {
    throw new ContentError('Manifest failed schema validation', ERROR_CODES.INVALID_MANIFEST, errors);
  }
  return manifest;
}

/** Validate a parsed document's structural invariants and boundary diagnostics. */
export function validateDocument(parsed, { strict = false } = {}) {
  if (!parsed || typeof parsed !== 'object') {
    throw new ContentError('Parsed document must be an object', ERROR_CODES.INVALID_DOCUMENT);
  }
  const issues = [];
  if (!parsed.id || !parsed.category || !parsed.topic || !parsed.publisher) {
    issues.push(contentError(ERROR_CODES.INVALID_DOCUMENT, 'missing required metadata fields', { file: parsed.fileName }));
  }
  if (parsed.updatedAt && Number.isNaN(Date.parse(parsed.updatedAt.replace(' ', 'T')))) {
    issues.push(contentError(ERROR_CODES.INVALID_DATE, `invalid updatedAt: ${parsed.updatedAt}`, { file: parsed.fileName }));
  }
  const title = parsed.title ?? parsed.id;
  const titleCheck = validateTitle(title);
  if (!titleCheck.ok) {
    issues.push(contentError(titleCheck.code, titleCheck.reason, { file: parsed.fileName }));
  }
  if (Array.isArray(parsed.diagnostics)) {
    issues.push(...parsed.diagnostics);
  }
  if (issues.length > BOUNDARY_LIMITS.MAX_ERRORS_PER_FILE) {
    issues.length = BOUNDARY_LIMITS.MAX_ERRORS_PER_FILE;
  }
  if (issues.length > 0 && strict) {
    throw new ContentError(`Invalid document: ${parsed.fileName ?? 'unknown'}`, ERROR_CODES.INVALID_DOCUMENT, issues);
  }
  return { ...parsed, issues, valid: issues.length === 0 };
}

/** Validate manifest internal consistency (count, duplicate ids, safe paths). */
export function validateManifestIntegrity(manifest) {
  const errors = [];
  if (!manifest || !Array.isArray(manifest.entries)) {
    throw new ContentError('Manifest entries must be an array', ERROR_CODES.INVALID_MANIFEST);
  }
  if (manifest.count !== manifest.entries.length) {
    errors.push(`count ${manifest.count} does not match ${manifest.entries.length} entries`);
  }
  const seen = new Set();
  for (const entry of manifest.entries) {
    if (seen.has(entry.id)) errors.push(`duplicate content id: ${entry.id}`);
    seen.add(entry.id);
    const file = entry.status === 'migrated' ? entry.targetFile : entry.sourceFile;
    try {
      assertSafeRelativePath(file);
    } catch (error) {
      errors.push(`${entry.originalName}: ${error.message}`);
    }
  }
  if (errors.length > 0) {
    throw new ContentError('Manifest integrity check failed', ERROR_CODES.INVALID_MANIFEST, errors);
  }
  return manifest;
}
