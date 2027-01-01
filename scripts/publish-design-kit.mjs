/**
 * 发布一个平台版本的 design-kit 到 R2。
 *
 * 版本 = template-v* 平台版本；对象路径 <platformRef>/...，目录不可覆盖。
 * 真实发布使用 Bitwarden(SM) 注入的 CLOUDFLARE_API_TOKEN（bucket-scoped）；
 * 只有上游仓库的 template-release 工作流调用它。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const kitRoot = resolve(root, 'design-kit');
const dryRun = process.argv.includes('--dry-run');
const manifest = JSON.parse(readFileSync(resolve(kitRoot, 'manifest.json'), 'utf8'));
const platformRef = String(process.env.DESIGN_KIT_PLATFORM_REF ?? '').trim();
const platformSha = String(process.env.DESIGN_KIT_PLATFORM_SHA ?? '').trim();
const publicBase = String(process.env.DESIGN_KIT_PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '');
const bucket = String(process.env.DESIGN_KIT_R2_BUCKET ?? '').trim();
const wranglerVersion = String(process.env.DESIGN_KIT_WRANGLER_VERSION ?? '').trim() || '4.152.0';

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}

if (manifest.schema !== 'clever-vpn-app/design-kit@3') fail(`manifest.schema 应为 design-kit@3，实际 ${manifest.schema}`);
if (manifest.bridge !== 6) fail('manifest.bridge 应为 6');
if (!platformRef) fail('缺少 DESIGN_KIT_PLATFORM_REF');
if (!dryRun && platformRef === 'local') fail('真实发布不能使用 platformRef=local');
if (!dryRun && !/^template-v\d+\.\d+\.\d+$/.test(platformRef)) fail(`platformRef 必须为 template-vX.Y.Z（收到 ${platformRef}）`);
if (manifest.platformRef !== platformRef) fail(`manifest.platformRef=${manifest.platformRef} 与发布版本 ${platformRef} 不一致`);
if (!dryRun && !/^[a-f0-9]{40}$/i.test(platformSha)) fail('缺少有效的 DESIGN_KIT_PLATFORM_SHA（40 位 commit）');
if (platformSha && manifest.platformSha !== platformSha) fail('manifest.platformSha 与发布 commit 不一致');
if (!publicBase) fail('缺少 DESIGN_KIT_PUBLIC_BASE_URL');
if (!dryRun && !bucket) fail('缺少 DESIGN_KIT_R2_BUCKET');
if (!dryRun && !String(process.env.CLOUDFLARE_API_TOKEN ?? '').trim()) fail('缺少 CLOUDFLARE_API_TOKEN（应由 Bitwarden SM 注入）');
if (!dryRun && !String(process.env.CLOUDFLARE_ACCOUNT_ID ?? '').trim()) fail('缺少 CLOUDFLARE_ACCOUNT_ID');

for (const file of manifest.files) {
  const bytes = readFileSync(resolve(kitRoot, file.path));
  if (bytes.byteLength !== file.bytes) fail(`${file.path} 字节数与 manifest 不一致`);
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) fail(`${file.path} SHA-256 与 manifest 不一致`);
  if (!manifest.read.required.includes(file.path) && !manifest.read.recommended.includes(file.path) && !manifest.read['runtime-only'].includes(file.path)) {
    fail(`${file.path} 未声明阅读角色`);
  }
}

const manifestUrl = `${publicBase}/${platformRef}/manifest.json`;
const indexUrl = `${publicBase}/index.json`;
const entry = {
  platformRef,
  platformSha,
  bridge: manifest.bridge,
  kitVersion: manifest.version,
  manifest: `${platformRef}/manifest.json`,
};
const contentType = (path) => path.endsWith('.json') ? 'application/json; charset=utf-8'
  : path.endsWith('.js') ? 'text/javascript; charset=utf-8'
  : path.endsWith('.md') ? 'text/markdown; charset=utf-8'
  : 'application/octet-stream';

if (dryRun) {
  console.log(`dry-run: ${platformRef} -> ${bucket || '<bucket>'}/${platformRef}/`);
  for (const file of manifest.files) console.log(`  ${file.path} (${file.bytes} bytes)`);
  console.log(`  manifest.json`);
  console.log(`  index.json (${entry.manifest})`);
  process.exit(0);
}

async function getJson(url) {
  let res;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch (e) {
    fail(`读取公开地址失败 ${url}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) fail(`读取公开地址失败 ${url}: HTTP ${res.status}`);
  try {
    return await res.json();
  } catch {
    fail(`公开地址不是 JSON: ${url}`);
  }
}

function put(key, body, path, cacheControl) {
  const env = { ...process.env };
  execFileSync('npx', [
    '--yes', `wrangler@${wranglerVersion}`,
    'r2', 'object', 'put', `${bucket}/${key}`,
    '--file', path,
    '--content-type', contentType(body.path),
    '--cache-control', cacheControl,
    '--remote',
    '--force',
  ], { cwd: root, env, stdio: 'inherit' });
}

const index = await getJson(indexUrl) ?? {
  schema: 'clever-vpn-app/design-kit-index@1',
  versions: {},
};
if (index.schema !== 'clever-vpn-app/design-kit-index@1' || !index.versions || typeof index.versions !== 'object') {
  fail('公开 index.json schema 不成立');
}
if (index.versions[platformRef]) {
  const old = index.versions[platformRef];
  if (JSON.stringify(old) !== JSON.stringify(entry)) fail(`index 已存在 ${platformRef} 的不同条目；拒绝覆盖`);
}

const existing = await getJson(manifestUrl);
let changed = false;
if (existing) {
  if (existing.schema !== manifest.schema || existing.bridge !== manifest.bridge || existing.platformRef !== platformRef) {
    fail(`R2 中 ${platformRef} 的已有 manifest 与本版本不兼容；拒绝覆盖`);
  }
  if (existing.platformSha !== manifest.platformSha) fail(`${platformRef} 已发布但 commit 不一致；拒绝覆盖`);
  const existingPaths = (existing.files ?? []).map((f) => f.path).sort();
  const currentPaths = manifest.files.map((f) => f.path).sort();
  if (JSON.stringify(existingPaths) !== JSON.stringify(currentPaths)) fail(`${platformRef} 已发布但文件清单不同；拒绝覆盖`);
  for (const file of manifest.files) {
    const oldFile = (existing.files ?? []).find((f) => f.path === file.path);
    if (!oldFile || oldFile.sha256 !== file.sha256 || oldFile.bytes !== file.bytes) {
      fail(`${platformRef}/${file.path} 已发布但内容不同；版本不可变，请发布新版本`);
    }
  }
  console.log(`↺ ${platformRef} 已存在且哈希一致，跳过文件上传`);
} else {
  for (const file of manifest.files) {
    put(`${platformRef}/${file.path}`, file, resolve(kitRoot, file.path), 'public, max-age=31536000, immutable');
  }
  const manifestPath = resolve(kitRoot, 'manifest.json');
  put(`${platformRef}/manifest.json`, { path: 'manifest.json' }, manifestPath, 'public, max-age=31536000, immutable');
  console.log(`✓ uploaded ${manifest.files.length + 1} objects for ${platformRef}`);
  changed = true;
}

if (!index.versions[platformRef]) {
  index.versions[platformRef] = entry;
  changed = true;
}
if (changed) {
  const temp = resolve(tmpdir(), `design-kit-index-${platformRef}.json`);
  writeFileSync(temp, JSON.stringify(index, null, 2) + '\n');
  put('index.json', { path: 'index.json' }, temp, 'public, max-age=300');
  rmSync(temp, { force: true });
  console.log(`✓ updated index.json with ${platformRef}`);
}
const verify = await getJson(manifestUrl);
if (!verify || verify.schema !== manifest.schema || verify.platformRef !== platformRef || verify.platformSha !== platformSha) {
  fail('上传后公开 manifest 校验失败');
}
const verifyIndex = await getJson(indexUrl);
if (!verifyIndex?.versions?.[platformRef]) fail('上传后公开 index 校验失败');
console.log(`design-kit published: ${manifestUrl}`);
