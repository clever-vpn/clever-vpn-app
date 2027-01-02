/**
 * design-kit.zip：同一版本 manifest + manifest.files 的派生下载包。
 *
 * 根目錄就是 manifest.json 與 manifest.files 的相對路徑；
 * 輸入相同（含固定 mtime）時輸出位元組必相同，這樣補發/重跑可以比對。
 */
import { zipSync } from 'fflate';

export const DESIGN_KIT_ARCHIVE_FILENAME = 'design-kit.zip';
const ARCHIVE_MTIME = new Date('2000-01-01T00:00:00Z');

function archivePath(path) {
  if (
    typeof path !== 'string' ||
    !path ||
    !/^[A-Za-z0-9._/-]+$/.test(path) ||
    path.startsWith('/') ||
    path.endsWith('/') ||
    path.split('/').includes('..')
  ) {
    throw new Error(`design-kit manifest 文件路徑無效: ${String(path)}`);
  }
  return path;
}

export function designKitArchiveBytes(manifestText, manifest, files) {
  const entries = {
    'manifest.json': [new TextEncoder().encode(manifestText), { mtime: ARCHIVE_MTIME }],
  };
  for (const file of manifest.files) {
    const path = archivePath(file.path);
    if (path === 'manifest.json' || Object.prototype.hasOwnProperty.call(entries, path)) {
      throw new Error(`design-kit manifest 文件路徑重複: ${path}`);
    }
    const bytes = files[path];
    if (!(bytes instanceof Uint8Array)) throw new Error(`缺少 design-kit 文件: ${path}`);
    entries[path] = [bytes, { mtime: ARCHIVE_MTIME }];
  }
  return zipSync(entries);
}

export function designKitArchiveUrl(baseUrl, platformRef) {
  return `${String(baseUrl).replace(/\/+$/, '')}/${platformRef}/${DESIGN_KIT_ARCHIVE_FILENAME}`;
}
