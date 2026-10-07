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

describe('inventory / migrate / rollback / verify', () => {
  let dir;
  before(async () => {
    dir = await makeFixture({
      [SAMPLE_NAME]: SAMPLE_BODY,
      '一分钟速览：千亿888彩票app登录-必应图集.md': 'plain text\r\n',
    });
  });
  after(async () => {
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  });

  it('records original filename, encoding, checksum and metadata', async () => {
    const manifest = await inventory(dir, { generatedAt: FIXED_TIME });
    assert.equal(manifest.count, 2);
    assert.equal(manifest.schemaVersion, '1.0.0');
    assert.equal(manifest.contentDir, CONTENT_DIR);
    const entry = manifest.entries.find((e) => e.originalName === SAMPLE_NAME);
    assert.equal(entry.sha256, sha256(Buffer.from(SAMPLE_BODY)));
    assert.equal(entry.bytes, Buffer.byteLength(SAMPLE_BODY));
    assert.equal(entry.encoding, 'utf-8');
    assert.equal(entry.lineEndings, 'CRLF');
    assert.equal(entry.status, 'pending');
    assert.equal(entry.targetFile, `${CONTENT_DIR}/${SAMPLE_NAME}`);
    assert.equal(validateAgainstSchema(manifest, await loadSchema(dir)).length, 0);
  });

  it('migrates files with checksum verification and is idempotent', async () => {
    const stdout = [];
    const originalWrite = process.stdout.write;
    const originalArgv = process.argv;
    process.stdout.write = (chunk) => { stdout.push(String(chunk)); return true; };
    try {
      const cli = await import('../scripts/content.mjs');
      process.argv = ['node', path.resolve('scripts/content.mjs'), '--root', dir, 'inventory'];
      await cli.main(process.argv.slice(2));
      process.argv = ['node', path.resolve('scripts/content.mjs'), '--root', dir, 'migrate', '--dry-run'];
      await cli.main(process.argv.slice(2));
      assert.ok(stdout.join('').includes('(dry run)'));
      process.argv = ['node', path.resolve('scripts/content.mjs'), '--root', dir, 'migrate'];
      await cli.main(process.argv.slice(2));
      process.argv = ['node', path.resolve('scripts/content.mjs'), '--root', dir, 'verify'];
      await cli.main(process.argv.slice(2));
    } finally {
      process.stdout.write = originalWrite;
      process.argv = originalArgv;
    }
    assert.equal((await readManifest(dir)).entries.every((e) => e.status === 'migrated'), true);
    assert.equal(await fs.readFile(path.join(dir, CONTENT_DIR, SAMPLE_NAME), 'utf8'), SAMPLE_BODY);
    const second = await migrate(dir, { generatedAt: FIXED_TIME });
    assert.equal(second.moved, 0);
    assert.equal(second.skipped, 2);
    assert.equal((await verify(dir)).ok, true);
  });

  it('detects tampering after migration', async () => {
    const target = path.join(dir, CONTENT_DIR, SAMPLE_NAME);
    await fs.appendFile(target, 'tampered\r\n');
    const result = await verify(dir);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /checksum mismatch/);
    await fs.writeFile(target, SAMPLE_BODY);
    assert.equal((await verify(dir)).ok, true);
  });

  it('rolls back all files to root and preserves content', async () => {
    const dry = await rollback(dir, { dryRun: true, generatedAt: FIXED_TIME });
    assert.equal(dry.restored, 2);
    assert.equal(dry.dryRun, true);
    const result = await rollback(dir, { generatedAt: FIXED_TIME });
    assert.equal(result.restored, 2);
    assert.equal((await readManifest(dir)).entries.every((e) => e.status === 'pending'), true);
    assert.equal(await fs.readFile(path.join(dir, SAMPLE_NAME), 'utf8'), SAMPLE_BODY);
    assert.equal((await verify(dir)).ok, true);
  });

  it('refuses to migrate when a pending source changed', async () => {
    await fs.appendFile(path.join(dir, SAMPLE_NAME), 'changed\r\n');
    await assert.rejects(() => migrate(dir), (err) => err.code === 'CHECKSUM_MISMATCH');
  });
});

describe('CLI argument parsing', () => {
  it('parses commands and flags', () => {
    assert.deepEqual(parseArgs(['migrate', '--root', 'tmp', '--dry-run']), {
      command: 'migrate', root: 'tmp', dryRun: true, help: false,
    });
  });

  it('rejects unknown commands and missing root value', () => {
    assert.throws(() => parseArgs(['unknown']), (err) => err.code === 'INVALID_ARGS');
    assert.throws(() => parseArgs(['--root', '--dry-run', 'verify']), (err) => err.code === 'INVALID_ARGS');
  });
});

describe('baseline repository manifest', () => {
  it('is valid and consistent with root documents', async () => {
    const manifest = await readManifest(process.cwd());
    const schema = await loadSchema(process.cwd());
    assert.equal(validateAgainstSchema(manifest, schema).length, 0);
    assert.equal(manifest.count, 500);
    assert.equal(new Set(manifest.entries.map((e) => e.sha256)).size, 500);
    assert.equal(manifest.entries.every((e) => e.encoding === 'utf-8' && e.lineEndings === 'CRLF'), true);
    assert.equal((await verify(process.cwd())).ok, true);
  });

  it('records focus sample documents with parsed metadata', async () => {
    const manifest = await readManifest(process.cwd());
    const samples = [
      ['2026百度迭代：新浪彩票app下载安装-央视并购.md', '新浪彩票app下载安装'],
      ['2026百科科普：新彩网APP下载最新版-消费财经.md', '新彩网APP下载最新版'],
      ['2026彩民公告：新网购平台-网易经济.md', '新网购平台'],
      ['2026第一观察：万彩网手机版app登录-虎嗅刊登.md', '万彩网手机版app登录'],
    ];
    for (const [name, topic] of samples) {
      const entry = manifest.entries.find((e) => e.originalName === name);
      assert.ok(entry, `missing ${name}`);
      assert.equal(entry.topic, topic);
      assert.equal(entry.status, 'pending');
    }
  });
});
