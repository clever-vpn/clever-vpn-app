import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { designKitArchiveBytes, designKitArchiveUrl } from '../scripts/lib/design-kit-archive.mjs';

const manifest = {
  schema: 'clever-vpn-app/design-kit@3',
  platformRef: 'template-v1.1.1',
  files: [
    { path: 'README.md' },
    { path: 'states.json' },
  ],
};
const manifestText = JSON.stringify(manifest);
const files = {
  'README.md': new TextEncoder().encode('readme'),
  'states.json': new TextEncoder().encode('{}'),
};

/** 只讀 store（method 0）ZIP，回傳 name -> utf8 內容。 */
function readStoreZip(bytes) {
  const b = Buffer.from(bytes);
  let p = b.length - 22;
  while (p >= 0 && b.readUInt32LE(p) !== 0x06054b50) p -= 1;
  assert.ok(p >= 0, 'EOCD 缺失');
  const count = b.readUInt16LE(p + 10);
  let c = b.readUInt32LE(p + 16);
  const entries = {};
  for (let i = 0; i < count; i += 1) {
    assert.equal(b.readUInt32LE(c), 0x02014b50);
    assert.equal(b.readUInt16LE(c + 10), 0, 'method 必須是 store');
    const size = b.readUInt32LE(c + 20);
    const nameLen = b.readUInt16LE(c + 28);
    const extraLen = b.readUInt16LE(c + 30);
    const commentLen = b.readUInt16LE(c + 32);
    const offset = b.readUInt32LE(c + 42);
    const name = b.subarray(c + 46, c + 46 + nameLen).toString('utf8');
    assert.equal(b.readUInt32LE(offset), 0x04034b50);
    const dataStart = offset + 30 + b.readUInt16LE(offset + 26) + b.readUInt16LE(offset + 28);
    entries[name] = b.subarray(dataStart, dataStart + size).toString('utf8');
    c += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

test('design-kit.zip 根目錄含 manifest.json 與 manifest.files', () => {
  const entries = readStoreZip(designKitArchiveBytes(manifestText, manifest, files));
  assert.deepEqual(Object.keys(entries).sort(), ['README.md', 'manifest.json', 'states.json']);
  assert.equal(entries['manifest.json'], manifestText);
  assert.equal(entries['states.json'], '{}');
});

test('同一份 manifest + files 輸出相同 bytes（固定日期）', () => {
  const a = designKitArchiveBytes(manifestText, manifest, files);
  const b = designKitArchiveBytes(manifestText, manifest, files);
  assert.deepEqual(a, b);
  assert.equal(designKitArchiveUrl('https://design-kit.example.test/', 'template-v1.1.1'), 'https://design-kit.example.test/template-v1.1.1/design-kit.zip');
});

test('缺檔或重複路徑拒絕打包', () => {
  assert.throws(() => designKitArchiveBytes(manifestText, manifest, { 'README.md': files['README.md'] }), /缺少 design-kit 文件/);
  assert.throws(() => designKitArchiveBytes(manifestText, { ...manifest, files: [{ path: 'README.md' }, { path: 'README.md' }] }, files), /重複/);
});

test('archive 由 app 的 workflow 發佈，template-release 也會在發佈時產出', () => {
  const wf = readFileSync(new URL('../.github/workflows/design-kit-archive.yml', import.meta.url), 'utf8');
  assert.match(wf, /workflow_dispatch/);
  assert.match(wf, /publish-design-kit-archive\.mjs/);
  assert.match(wf, /github\.repository == 'clever-vpn\/clever-vpn-app'/);
  const release = readFileSync(new URL('../.github/workflows/template-release.yml', import.meta.url), 'utf8');
  assert.match(release, /publish-design-kit-archive\.mjs/);
});
