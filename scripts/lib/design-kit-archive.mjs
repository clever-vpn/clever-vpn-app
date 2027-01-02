/**
 * design-kit.zip：同一版本 manifest + manifest.files 的派生下载包。
 *
 * 根目錄就是 manifest.json 與 manifest.files 的相對路徑；
 * 用 store（不壓縮） ZIP，固定時間，輸入相同則輸出 bytes 相同。
 * 只用 Node 內建模組（validate job 不跑 npm ci）。
 */
export const DESIGN_KIT_ARCHIVE_FILENAME = 'design-kit.zip';

const DOS_DATE = (1 << 5) | 1; // 1980-01-01; time = 0

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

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
  const encoder = new TextEncoder();
  const entries = [['manifest.json', encoder.encode(manifestText)]];
  const seen = new Set(['manifest.json']);
  for (const file of manifest.files) {
    const path = archivePath(file.path);
    if (seen.has(path)) throw new Error(`design-kit manifest 文件路徑重複: ${path}`);
    seen.add(path);
    const bytes = files[path];
    if (!(bytes instanceof Uint8Array)) throw new Error(`缺少 design-kit 文件: ${path}`);
    entries.push([path, bytes]);
  }

  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);

    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0, 6);
    h.writeUInt16LE(0, 8);
    h.writeUInt16LE(0, 10);
    h.writeUInt16LE(DOS_DATE, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.byteLength, 18);
    h.writeUInt32LE(data.byteLength, 22);
    h.writeUInt16LE(nameBytes.byteLength, 26);
    h.writeUInt16LE(0, 28);
    local.push(h, nameBytes, data);

    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0, 8);
    c.writeUInt16LE(0, 10);
    c.writeUInt16LE(0, 12);
    c.writeUInt16LE(DOS_DATE, 14);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.byteLength, 20);
    c.writeUInt32LE(data.byteLength, 24);
    c.writeUInt16LE(nameBytes.byteLength, 28);
    c.writeUInt16LE(0, 30);
    c.writeUInt16LE(0, 32);
    c.writeUInt16LE(0, 34);
    c.writeUInt16LE(0, 36);
    c.writeUInt32LE(0, 38);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBytes);

    offset += 30 + nameBytes.byteLength + data.byteLength;
  }

  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.byteLength, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...local, centralBytes, end]));
}

export function designKitArchiveUrl(baseUrl, platformRef) {
  return `${String(baseUrl).replace(/\/+$/, '')}/${platformRef}/${DESIGN_KIT_ARCHIVE_FILENAME}`;
}
