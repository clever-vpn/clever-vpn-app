#!/usr/bin/env bash
# dist/icon.png → Assets.xcassets/AppIcon.appiconset（单尺寸 1024）。
#
# 用法：make-icon.sh <icon.png> <Assets.xcassets 目录> [dist 目录]
#
# Xcode 14+ 的 Single Size：一张 1024 就够，Xcode 构建时生成全部尺寸。
# iOS 18 的 dark / tinted 只在有覆盖（dist/icons/ios/icon-dark|icon-tinted.png）时才写进 Contents.json，
# 缺省由系统从主图推导。
set -euo pipefail
ICON="$1"
ASSETS="$2"
DIST="${3:-}"
[ -f "$ICON" ] || { echo "✗ 找不到图标源文件：$ICON" >&2; exit 1; }

APPICON="$ASSETS/AppIcon.appiconset"
mkdir -p "$APPICON"
cp "$ICON" "$APPICON/Icon-1024.png"

DARK=0
TINTED=0
if [ -n "$DIST" ] && [ -f "$DIST/icons/ios/icon-dark.png" ]; then
  cp "$DIST/icons/ios/icon-dark.png" "$APPICON/Icon-1024-Dark.png"
  DARK=1
fi
if [ -n "$DIST" ] && [ -f "$DIST/icons/ios/icon-tinted.png" ]; then
  cp "$DIST/icons/ios/icon-tinted.png" "$APPICON/Icon-1024-Tinted.png"
  TINTED=1
fi

node - "$APPICON" "$DARK" "$TINTED" <<'JS'
const fs = require('fs');
const path = require('path');
const [dir, dark, tinted] = process.argv.slice(2);
const entry = (filename, appearance) => ({
  filename,
  idiom: 'universal',
  platform: 'ios',
  size: '1024x1024',
  ...(appearance ? { appearances: [{ appearance: 'luminosity', value: appearance }] } : {}),
});
const images = [entry('Icon-1024.png')];
if (dark === '1') images.push(entry('Icon-1024-Dark.png', 'dark'));
if (tinted === '1') images.push(entry('Icon-1024-Tinted.png', 'tinted'));
fs.writeFileSync(
  path.join(dir, 'Contents.json'),
  JSON.stringify({ images, info: { author: 'xcode', version: 1 } }, null, 2) + '\n',
);
JS

echo "✓ iOS AppIcon → ${APPICON}（dark=${DARK} tinted=${TINTED}）"
