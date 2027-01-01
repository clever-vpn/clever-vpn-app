/** 生成 design-kit/manifest.json：给设计 AI 一个带平台版本和哈希的入口。 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DESIGN_BRIDGE } from './lib/design-kit-states.mjs';

const root = resolve(import.meta.dirname, '..');
const kitRoot = resolve(root, 'design-kit');
const files = ['README.md', 'states.json', 'flows.json', 'reference.json', 'fixtures.json', 'mock-runtime.js'];
const paths = files.map((path) => {
  const bytes = readFileSync(resolve(kitRoot, path));
  return {
    path,
    bytes: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
});
const platformRef = String(process.env.DESIGN_KIT_PLATFORM_REF ?? '').trim() || 'local';
const platformSha = String(process.env.DESIGN_KIT_PLATFORM_SHA ?? '').trim();
const kitVersion = String(process.env.DESIGN_KIT_VERSION ?? '').trim() || '2027.01.01';
const manifest = {
  schema: 'clever-vpn-app/design-kit@3',
  version: kitVersion,
  bridge: DESIGN_BRIDGE,
  platformRef,
  platformSha,
  entrypoints: {
    states: 'states.json',
    flows: 'flows.json',
    reference: 'reference.json',
    fixtures: 'fixtures.json',
    runtime: 'mock-runtime.js',
    readme: 'README.md',
  },
  read: {
    required: ['README.md', 'states.json', 'flows.json', 'reference.json'],
    recommended: ['fixtures.json'],
    'runtime-only': ['mock-runtime.js'],
  },
  files: paths,
};
writeFileSync(resolve(kitRoot, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`built design-kit/manifest.json (${paths.length} files, platform=${platformRef})`);
