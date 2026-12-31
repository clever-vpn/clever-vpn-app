/** 生成 design-kit/manifest.json：给设计 AI 一个带版本和哈希的入口。 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const kitRoot = resolve(root, 'design-kit');
const files = ['states.json', 'mock-data.json', 'mock-runtime.js', 'README.md'];
const paths = files.map((path) => {
  const bytes = readFileSync(resolve(kitRoot, path));
  return {
    path,
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
});
const manifest = {
  schema: 'clever-vpn-app/design-kit@1',
  version: '2026.12.31',
  entrypoints: {
    states: 'states.json',
    data: 'mock-data.json',
    runtime: 'mock-runtime.js',
    readme: 'README.md',
  },
  files: paths,
};
writeFileSync(resolve(kitRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`built design-kit/manifest.json (${paths.length} files)`);
