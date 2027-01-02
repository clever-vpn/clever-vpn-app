import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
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

test('design-kit.zip 根目錄含 manifest.json 與 manifest.files', () => {
  const zip = designKitArchiveBytes(manifestText, manifest, files);
  const entries = unzipSync(zip);
  assert.deepEqual(Object.keys(entries).sort(), ['README.md', 'manifest.json', 'states.json']);
  assert.equal(strFromU8(entries['manifest.json']), manifestText);
  assert.equal(strFromU8(entries['states.json']), '{}');
});

test('同一份 manifest + files 輸出相同 bytes（固定 mtime）', () => {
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
