import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

/**
 * `make-icons.sh` 是 Android 图标的唯一生成入口。
 *
 * 两条行为钉住：
 *   1. 有覆盖（`dist/icons/index.json` + foreground）→ 自适应 XML + 5 档前景 + 背景色；
 *   2. 没有 `index.json`（老 dist / 本地手跑）→ 只出 legacy，不报错。
 *
 * 依赖 magick / convert / sips 之一；都没有就 skip（CI 的 ubuntu runner 带 ImageMagick）。
 */
const REPO = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(REPO, 'shells/android/ci/make-icons.sh');
const ICON = join(REPO, 'app/assets/icon.png');
const hasTool = ['magick', 'convert', 'sips'].some(
  (cmd) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0,
);

function temp() {
  return mkdtempSync(join(tmpdir(), 'make-icons-'));
}

test('有覆盖：出自适应 XML、5 档前景、背景色', { skip: !hasTool }, () => {
  const dir = temp();
  try {
    const dist = join(dir, 'dist');
    mkdirSync(join(dist, 'icons/android'), { recursive: true });
    copyFileSync(ICON, join(dist, 'icon.png'));
    // 脚本只做 resize（尺寸由闸门保证），这里直接复用 1024 的模板图标
    copyFileSync(ICON, join(dist, 'icons/android/foreground.png'));
    writeFileSync(
      join(dist, 'icons/index.json'),
      JSON.stringify({
        base: 'icon.png',
        color: '#3b82f6',
        android: { foreground: 'icons/android/foreground.png', background: null, monochrome: null },
      }),
    );
    const res = join(dir, 'res');
    mkdirSync(res, { recursive: true });
    const r = spawnSync('bash', [SCRIPT, join(dist, 'icon.png'), res, dist], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(existsSync(join(res, 'mipmap-anydpi-v26/ic_launcher.xml')));
    for (const d of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
      assert.ok(existsSync(join(res, `mipmap-${d}/ic_launcher_foreground.png`)), d);
    }
    const xml = readFileSync(join(res, 'mipmap-anydpi-v26/ic_launcher.xml'), 'utf8');
    assert.match(xml, /@mipmap\/ic_launcher_foreground/);
    assert.match(xml, /@color\/ic_launcher_background/);
    assert.match(readFileSync(join(res, 'values/ic_launcher_background.xml'), 'utf8'), /#3b82f6/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('没有 index.json：只出 legacy，不报错', { skip: !hasTool }, () => {
  const dir = temp();
  try {
    const dist = join(dir, 'dist');
    mkdirSync(dist, { recursive: true });
    copyFileSync(ICON, join(dist, 'icon.png'));
    const res = join(dir, 'res');
    mkdirSync(res, { recursive: true });
    const r = spawnSync('bash', [SCRIPT, join(dist, 'icon.png'), res], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(existsSync(join(res, 'mipmap-mdpi/ic_launcher.png')));
    assert.equal(existsSync(join(res, 'mipmap-anydpi-v26')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const IOS_ICON = join(REPO, 'shells/apple/ci/make-icon-ios.sh');

test('iOS make-icon：单尺寸 Contents.json；有 dark/tinted 覆盖才写进 images', () => {
  const dir = temp();
  try {
    const assets = join(dir, 'Assets.xcassets');
    const contentsPath = join(assets, 'AppIcon.appiconset/Contents.json');

    let r = spawnSync('bash', [IOS_ICON, ICON, assets], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    let contents = JSON.parse(readFileSync(contentsPath, 'utf8'));
    assert.equal(contents.images.length, 1);
    assert.equal(contents.images[0].filename, 'Icon-1024.png');
    assert.equal(contents.images[0].platform, 'ios');
    assert.ok(existsSync(join(assets, 'AppIcon.appiconset/Icon-1024.png')));

    const dist = join(dir, 'dist');
    mkdirSync(join(dist, 'icons/ios'), { recursive: true });
    copyFileSync(ICON, join(dist, 'icons/ios/icon-dark.png'));
    copyFileSync(ICON, join(dist, 'icons/ios/icon-tinted.png'));
    r = spawnSync('bash', [IOS_ICON, ICON, assets, dist], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr + r.stdout);
    contents = JSON.parse(readFileSync(contentsPath, 'utf8'));
    assert.deepEqual(
      contents.images.map((i) => (i.appearances ? i.appearances[0].value : 'light')),
      ['light', 'dark', 'tinted'],
    );
    assert.ok(existsSync(join(assets, 'AppIcon.appiconset/Icon-1024-Dark.png')));
    assert.ok(existsSync(join(assets, 'AppIcon.appiconset/Icon-1024-Tinted.png')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
