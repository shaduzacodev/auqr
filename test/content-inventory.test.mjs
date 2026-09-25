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
