/**
 * 為已發布（或剛發布）的 design-kit 版本生成 design-kit.zip 並上傳 R2。
 *
 * 用法:
 *   node scripts/publish-design-kit-archive.mjs [platformRef ...]
 * 不帶參數 = 確保 index.json 裡的所有版本都有 design-kit.zip。
 * 純派生：輸入是 R2 上已發布的 manifest 與 files；不改原 manifest，也不改其他 files。
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { designKitArchiveBytes, designKitArchiveUrl } from './lib/design-kit-archive.mjs';

const base = String(process.env.DESIGN_KIT_PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '');
const bucket = String(process.env.DESIGN_KIT_R2_BUCKET ?? '').trim();
const account = String(process.env.CLOUDFLARE_ACCOUNT_ID ?? '').trim();
const token = String(process.env.CLOUDFLARE_API_TOKEN ?? '').trim();
const wranglerVersion = String(process.env.DESIGN_KIT_WRANGLER_VERSION ?? '').trim() || '4.152.0';
const refs = process.argv.slice(2).filter((arg) => !arg.startsWith('-'));

function fail(message) {
  console.error(`✗ ${message}`);
  process.exit(1);
}
if (!base) fail('缺少 DESIGN_KIT_PUBLIC_BASE_URL');
if (!bucket) fail('缺少 DESIGN_KIT_R2_BUCKET');
if (!account) fail('缺少 CLOUDFLARE_ACCOUNT_ID');
if (!token) fail('缺少 CLOUDFLARE_API_TOKEN（應由 Bitwarden SM 注入）');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function fetchOrFail(url, what) {
  let res;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch (e) {
    fail(`讀取 ${what} 失敗 ${url}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) fail(`讀取 ${what} 失敗 ${url}: HTTP ${res.status}`);
  return res;
}

let index;
try {
  index = await (await fetchOrFail(`${base}/index.json`, 'design-kit index')).json();
} catch {
  fail('design-kit index 不是有效 JSON');
}
if (!index || index.schema !== 'clever-vpn-app/design-kit-index@1' || !index.versions || typeof index.versions !== 'object') {
  fail('design-kit index 格式無效');
}

const wanted = refs.length ? refs : Object.keys(index.versions);
for (const ref of wanted) {
  const entry = index.versions[ref];
  if (!entry) fail(`index.json 沒有版本 ${ref}`);
  const manifestUrl = `${base}/${entry.manifest}`;
  const manifestText = await (await fetchOrFail(manifestUrl, `${ref} manifest`)).text();
  let manifest;
  try {
    manifest = JSON.parse(manifestText);
  } catch {
    fail(`${ref} manifest 不是有效 JSON`);
  }
  if (
    manifest.schema !== 'clever-vpn-app/design-kit@3' ||
    manifest.platformRef !== ref ||
    manifest.version !== entry.kitVersion ||
    !Array.isArray(manifest.files)
  ) {
    fail(`${ref} manifest 與 index 條目不一致或格式無效`);
  }
  const directory = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);
  const files = {};
  for (const file of manifest.files) {
    const path = file.path;
    if (
      typeof path !== 'string' ||
      !/^[A-Za-z0-9._/-]+$/.test(path) ||
      path.startsWith('/') ||
      path.endsWith('/') ||
      path.split('/').includes('..')
    ) {
      fail(`${ref}: manifest 文件路徑無效: ${String(path)}`);
    }
    const bytes = new Uint8Array(await (await fetchOrFail(`${directory}${path}`, `${ref}/${path}`)).arrayBuffer());
    if (bytes.byteLength !== file.bytes) fail(`${ref}/${path}: 位元組數與 manifest 不一致`);
    if (sha256(bytes) !== file.sha256) fail(`${ref}/${path}: SHA-256 與 manifest 不一致`);
    files[path] = bytes;
  }

  const zip = designKitArchiveBytes(manifestText, manifest, files);
  const zipSha = sha256(zip);
  const url = designKitArchiveUrl(base, ref);
  let existing;
  try {
    existing = await fetch(url, { cache: 'no-store' });
  } catch (e) {
    fail(`讀取 ${url} 失敗: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (existing.status === 200) {
    const old = new Uint8Array(await existing.arrayBuffer());
    if (sha256(old) !== zipSha) fail(`${ref}: 已存在不同內容的 design-kit.zip，拒絕覆蓋`);
    console.log(`↺ ${ref} design-kit.zip 已存在且內容一致`);
    continue;
  }
  if (existing.status !== 404) fail(`${ref}: 檢查 design-kit.zip 失敗（HTTP ${existing.status}）`);

  const temp = mkdtempSync(join(tmpdir(), 'design-kit-archive-'));
  const filePath = join(temp, 'design-kit.zip');
  writeFileSync(filePath, zip);
  try {
    execFileSync('npx', [
      '--yes', `wrangler@${wranglerVersion}`,
      'r2', 'object', 'put', `${bucket}/${ref}/design-kit.zip`,
      '--file', filePath,
      '--content-type', 'application/zip',
      '--cache-control', 'public, max-age=31536000, immutable',
      '--remote', '--force',
    ], { cwd: new URL('..', import.meta.url), env: process.env, stdio: 'inherit' });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  // 自訂網域上傳後可能幾秒內還回 404（常見的邊緣節點更新延遲）；重試並帶 cache-buster。
  let verified = false;
  let last = '';
  for (let attempt = 0; attempt < 15; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      const res = await fetch(`${url}?verify=${zipSha.slice(0, 16)}`, { cache: 'no-store' });
      if (res.ok) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (sha256(bytes) === zipSha) {
          verified = true;
          break;
        }
        last = '內容不一致';
      } else {
        last = `HTTP ${res.status}`;
      }
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
    }
  }
  if (!verified) fail(`${ref}: 上傳後 design-kit.zip 尚未可讀 / 內容核對失敗（${last}）`);
  console.log(`✓ ${ref} design-kit.zip 已發布（${zip.byteLength} bytes）`);
}
