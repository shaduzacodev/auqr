import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import {
  ContentError,
  CONTENT_DIR,
  assertSafeRelativePath,
  buildEntry,
  detectEncoding,
  detectLineEndings,
  inventory,
  loadSchema,
  migrate,
  parseDocumentName,
  readManifest,
  rollback,
  sha256,
  validateAgainstSchema,
  verify,
} from '../src/content-inventory.mjs';
import { parseArgs } from '../scripts/content.mjs';

const SAMPLE_NAME = '2026百度迭代：新浪彩票app下载安装-央视并购.md';
const SAMPLE_BODY = '✅信誉平台：❼❼ ＨＦ· ＶＩＰ ✅【新浪彩票app下载安装】\r\n更新时间:2026-09-24 19:05\r\n';
const FIXED_TIME = '2026-10-21T02:41:02.000Z';

async function makeFixture(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'auqr-content-'));
  await fs.mkdir(path.join(dir, 'src/config'), { recursive: true });
  const schema = JSON.parse(await fs.readFile(
    path.resolve('src/config/content-schema.json'), 'utf8',
  ));
  await fs.writeFile(path.join(dir, 'src/config/content-schema.json'), JSON.stringify(schema));
  for (const [name, content] of Object.entries(files)) {
    await fs.writeFile(path.join(dir, name), content);
  }
  return dir;
}

describe('parseDocumentName', () => {
  it('parses year, category, topic and publisher', () => {
    assert.deepEqual(parseDocumentName(SAMPLE_NAME), {
      id: '2026百度迭代：新浪彩票app下载安装-央视并购',
      year: '2026',
      category: '百度迭代',
      topic: '新浪彩票app下载安装',
      publisher: '央视并购',
    });
  });

  it('accepts names without a year prefix', () => {
    const meta = parseDocumentName('一分钟速览：千亿888彩票app登录-必应图集.md');
    assert.equal(meta.year, null);
    assert.equal(meta.category, '一分钟速览');
  });

  it('rejects non-markdown, unsafe and malformed names', () => {
    for (const bad of ['notes.txt', '../escape.md', 'no-separator.md', '2026：topic-pub.md', '2026cat：-pub.md', '']) {
      assert.throws(() => parseDocumentName(bad), (err) => err instanceof ContentError && err.code === 'INVALID_NAME');
    }
  });
});

describe('binary inspection helpers', () => {
  it('detects UTF-8, BOM and invalid encodings', () => {
    assert.equal(detectEncoding(Buffer.from('中文', 'utf8')), 'utf-8');
    assert.equal(detectEncoding(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('中文')])), 'utf-8-bom');
    assert.equal(detectEncoding(Buffer.from([0xff, 0xfe, 0x41])), 'unknown');
  });

  it('detects CRLF, LF, mixed and none', () => {
    assert.equal(detectLineEndings(Buffer.from('a\r\nb\r\n')), 'CRLF');
    assert.equal(detectLineEndings(Buffer.from('a\nb\n')), 'LF');
    assert.equal(detectLineEndings(Buffer.from('a\r\nb\n')), 'mixed');
    assert.equal(detectLineEndings(Buffer.from('a')), 'none');
  });

  it('computes stable sha256 hex digests', () => {
    assert.equal(sha256(Buffer.from('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('rejects unsafe relative paths', () => {
    assert.equal(assertSafeRelativePath('content/2026/a.md'), 'content/2026/a.md');
    for (const bad of ['../a.md', '/abs/a.md', 'a\\b.md', 'content//a.md', '']) {
      assert.throws(() => assertSafeRelativePath(bad), (err) => err.code === 'INVALID_PATH');
    }
  });
});

describe('schema validation', () => {
  it('uses a valid JSON Schema draft 2020-12 document', async () => {
    const schema = await loadSchema(process.cwd());
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.properties.schemaVersion.const, '1.0.0');
    assert.equal(schema.properties.contentDir.const, CONTENT_DIR);
  });

  it('reports missing fields, wrong types and unexpected properties', () => {
    const schema = {
      type: 'object',
      required: ['a'],
      additionalProperties: false,
      properties: { a: { type: 'integer', minimum: 1 }, b: { enum: ['x', 'y'] } },
    };
    const errors = validateAgainstSchema({ a: 0, b: 'z', c: true }, schema);
    assert.equal(errors.length, 3);
    assert.match(errors[0], />= 1/);
    assert.match(errors[1], /must be one of/);
    assert.match(errors[2], /unexpected property/);
  });
});
