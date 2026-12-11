import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

/**
 * build.mjs 的坏配置 fixtures：
 * 验收要求「故意改错 icon / logo / color 各报一条」——这里把三处都做成可重复的断言。
 * 有真实目录 + 真跑子进程，因为构建门的价值就在"它真的会失败"。
 */

const REPO = fileURLToPath(new URL('..', import.meta.url));

const COPY = [
  'app/settings.json',
  'app.lock.json',
  'app/assets/icon.png',
  'app/assets/logo.svg',
  'app/web/index.html',
  'sdk/web/api.js',
  'sdk/web/data.js',
  'sdk/web/shell-guard.js',
  'sdk/design/system.css',
  'scripts/build.mjs',
  'scripts/lib/web-check.mjs',
  'scripts/lib/check-report.mjs',
  'renderer/index.mjs',
];

function tempRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'app-build-'));
  for (const rel of COPY) {
    const to = join(dir, rel);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(join(REPO, rel), to);
  }
  return dir;
}

function run(dir) {
  return spawnSync(process.execPath, ['scripts/build.mjs', '--check'], { cwd: dir, encoding: 'utf8' });
}

function editJson(dir, file, fn) {
  const p = join(dir, file);
  const data = JSON.parse(readFileSync(p, 'utf8'));
  fn(data);
  writeFileSync(p, JSON.stringify(data, null, 2) + '\n');
}

test('基线配置：build --check 通过', () => {
  const dir = tempRepo();
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.stderr + r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('color 写错：#rrggbb 之外的值被拦下', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app/settings.json', (a) => { a.color = 'blue'; });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /color 必须是 #rrggbb/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('icon 写错：不是 1024×1024 被拦下', () => {
  const dir = tempRepo();
  try {
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
    png.writeUInt32BE(512, 16);
    png.writeUInt32BE(512, 20);
    png[25] = 2;
    writeFileSync(join(dir, 'app/assets/icon.png'), png);
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /必须是 1024×1024/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('logo 两个扩展名都在：被拦下（换格式要删掉旧的）', () => {
  const dir = tempRepo();
  try {
    // 加一个合法的正方形 PNG logo，与已有的 logo.svg 同时存在
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
    png.writeUInt32BE(512, 16);
    png.writeUInt32BE(512, 20);
    png[25] = 2;
    writeFileSync(join(dir, 'app/assets/logo.png'), png);
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /只能留一个/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('window：显式值写进 manifest；缺省写 420×800', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app/settings.json', (a) => { a.window = { width: 600, height: 900 }; });
    let r = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    let manifest = JSON.parse(readFileSync(join(dir, 'dist/manifest.json'), 'utf8'));
    assert.deepEqual(manifest.window, { width: 600, height: 900 });

    editJson(dir, 'app/settings.json', (a) => { delete a.window; });
    r = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    manifest = JSON.parse(readFileSync(join(dir, 'dist/manifest.json'), 'utf8'));
    assert.deepEqual(manifest.window, { width: 420, height: 800 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('window：越界 / 非整数被拦下', () => {
  for (const win of [
    { width: 300, height: 800 },
    { width: 420, height: 500 },
    { width: 420.5, height: 800 },
    { width: '420', height: 800 },
  ]) {
    const dir = tempRepo();
    try {
      editJson(dir, 'app/settings.json', (a) => { a.window = win; });
      const r = run(dir);
      assert.equal(r.status, 1, JSON.stringify(win));
      assert.match(r.stderr, /window\.(width|height)/, JSON.stringify(win));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('settings 里的 icon / logo：白名单拦下（素材改成固定路径）', () => {
  for (const extra of [{ icon: 'assets/icon.png' }, { logo: 'assets/logo.svg' }]) {
    const dir = tempRepo();
    try {
      editJson(dir, 'app/settings.json', (a) => Object.assign(a, extra));
      const r = run(dir);
      assert.equal(r.status, 1, JSON.stringify(extra));
      assert.match(r.stderr, /不接受字段 "(icon|logo)"/, JSON.stringify(extra));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('settings.json 写未知字段：白名单拦下（防把构建参数加回来）', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app/settings.json', (a) => { a.kit_version = '1.2.3'; });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /不接受字段 "kit_version"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('app.lock.json 结构错：未知字段被拦下', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app.lock.json', (l) => { l.lock_version = 3; });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /不接受字段 "lock_version"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('settings 未知字段：白名单拦下', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app/settings.json', (a) => { a.theme = { preset: 'system', nope: 1 }; });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /theme 不接受字段 "nope"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('theme.preset 写错：枚举拦下', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app/settings.json', (a) => { a.theme = { preset: 'auto' }; });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /preset 只能是 system \/ light \/ dark/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('theme.colors 写错：非 #rrggbb 拦下', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app/settings.json', (a) => { a.theme = { colors: { accent: 'blue' } }; });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /theme\.colors\.accent 必须是 #rrggbb 或空串/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('settings 合法：theme preset + 空颜色通过', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app/settings.json', (a) => {
      a.theme = { preset: 'dark', colors: { accent: '#0ea5e9', background: '', surface: '', text: '' } };
    });
    const r = run(dir);
    assert.equal(r.status, 0, r.stderr + r.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('app.lock.json template.sha 非法：构建失败', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app.lock.json', (l) => { l.template = { version: 'main', sha: 'not-a-sha' }; });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /template\.sha 必须是 40 位 commit sha/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 只要 PNG 头（build 与闸门都只读 IHDR）：33 字节够用，避免测试里塞真图 */
function pngHeader(width, height, colorType = 2) {
  const buf = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  buf[25] = colorType;
  return buf;
}

test('平台源图：拷进 dist/icons 并写 index.json', () => {
  const dir = tempRepo();
  try {
    mkdirSync(join(dir, 'app/assets/platform/android'), { recursive: true });
    writeFileSync(join(dir, 'app/assets/platform/android/foreground.png'), pngHeader(432, 432, 6));
    const r = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(existsSync(join(dir, 'dist/icons/android/foreground.png')));
    const idx = JSON.parse(readFileSync(join(dir, 'dist/icons/index.json'), 'utf8'));
    assert.equal(idx.base, 'icon.png');
    assert.match(idx.color, /^#[0-9a-f]{6}$/i);
    assert.equal(idx.android.foreground, 'icons/android/foreground.png');
    assert.equal(idx.android.background, null);
    assert.equal(idx.ios.icon, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('平台源图：尺寸不对被拦下', () => {
  const dir = tempRepo();
  try {
    mkdirSync(join(dir, 'app/assets/platform/macos'), { recursive: true });
    writeFileSync(join(dir, 'app/assets/platform/macos/icon.png'), pngHeader(512, 512));
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /必须是 1024×1024/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bundle_id.macos_ex：缺省 = macos + ".ex"（写进 manifest）', () => {
  const dir = tempRepo();
  try {
    // 不依赖基库 seed 的包名：用当前 lock 的 macos 派生。
    const lock = JSON.parse(readFileSync(join(dir, 'app.lock.json'), 'utf8'));
    const expected = `${lock.bundle_id.macos}.ex`;
    editJson(dir, 'app.lock.json', (l) => { delete l.bundle_id.macos_ex; });
    const r = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const manifest = JSON.parse(readFileSync(join(dir, 'dist/manifest.json'), 'utf8'));
    assert.equal(manifest.bundle_id.macos_ex, expected);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bundle_id.macos_ex：显式给值就照用', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app.lock.json', (l) => {
      l.bundle_id.macos_ex = 'com.acme.vpn.direct';
    });
    const r = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    const manifest = JSON.parse(readFileSync(join(dir, 'dist/manifest.json'), 'utf8'));
    assert.equal(manifest.bundle_id.macos_ex, 'com.acme.vpn.direct');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('bundle_id.macos_ex：等于 macos 被拦下（否则直发与商店不能并存）', () => {
  const dir = tempRepo();
  try {
    editJson(dir, 'app.lock.json', (l) => {
      l.bundle_id.macos_ex = l.bundle_id.macos;
    });
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /不能等于 macos/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
