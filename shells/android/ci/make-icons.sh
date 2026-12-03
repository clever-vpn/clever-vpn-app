#!/usr/bin/env bash
# dist/icon.png → legacy mipmap +（可选）自适应图标。
#
# 用法：make-icons.sh <源图> <res 目录> [dist 目录]
#
# 输入：
#   $1                          dist/icon.png（1024×1024，始终用于 legacy 与派生）
#   $3/icons/index.json         有它才生成自适应图标（build.mjs 写）
#   $3/icons/android/*.png      租户覆盖（app/assets/platform/android/**，由 build.mjs 拷来）
#
# 前景派生规则：`icon` 缩到 66.7% 居中（Android 安全区 72/108），透明底；
# 背景默认 = `settings.json` 的 `color`（经 index.json 传进来），有覆盖图就用覆盖图。
#
# 工具：ImageMagick（magick/convert）或 macOS 自带的 sips。
#   · CI：`.github/workflows/_shell-android.yml` 在 ubuntu runner 上显式 `apt install imagemagick`。
#   · 本地 macOS：只有 sips（没有透明补边能力）⇒ 只有"有前景覆盖"时才能出自适应，
#     否则跳过自适应、保留 legacy（想本地验证自适应：brew install imagemagick）。
set -euo pipefail
SRC="$1"
DEST_DIR="$2"
DIST="${3:-}"
[ -f "$SRC" ] || { echo "✗ 找不到图标源文件：$SRC" >&2; exit 1; }

mkdir -p "$DEST_DIR"

# 清掉上一轮生成的（本地重跑时不留残影；CI 是干净目录）
rm -rf "$DEST_DIR/mipmap-anydpi-v26" "$DEST_DIR/values/ic_launcher_background.xml"
rm -f "$DEST_DIR"/mipmap-*/ic_launcher_foreground.png \
      "$DEST_DIR"/mipmap-*/ic_launcher_background.png \
      "$DEST_DIR"/mipmap-*/ic_launcher_monochrome.png

declare -a LEGACY=("mdpi:48" "hdpi:72" "xhdpi:96" "xxhdpi:144" "xxxhdpi:192")
declare -a ADAPTIVE=("mdpi:108" "hdpi:162" "xhdpi:216" "xxhdpi:324" "xxxhdpi:432")

if command -v magick >/dev/null 2>&1; then TOOL=magick
elif command -v convert >/dev/null 2>&1; then TOOL=convert
elif command -v sips >/dev/null 2>&1; then TOOL=sips
else
  echo "✗ 需要 ImageMagick（magick/convert）或 macOS 的 sips" >&2
  exit 1
fi

resize() { # src dest size
  case "$TOOL" in
    magick) magick "$1" -resize "$3x$3" "$2" ;;
    convert) convert "$1" -resize "$3x$3" "$2" ;;
    sips) sips -z "$3" "$3" "$1" --out "$2" >/dev/null ;;
  esac
}

pad_center() { # src dest canvas inner —— 只有 ImageMagick 能补透明边
  case "$TOOL" in
    magick) magick "$1" -resize "$4x$4" -gravity center -background none -extent "$3x$3" "$2" ;;
    convert) convert "$1" -resize "$4x$4" -gravity center -background none -extent "$3x$3" "$2" ;;
    *) return 1 ;;
  esac
}

# ── 1) legacy mipmap（始终）──
for pair in "${LEGACY[@]}"; do
  density="${pair%%:*}"; size="${pair##*:}"
  mkdir -p "$DEST_DIR/mipmap-$density"
  resize "$SRC" "$DEST_DIR/mipmap-$density/ic_launcher.png" "$size"
done
echo "✓ legacy 图标 $SRC → $DEST_DIR/mipmap-*"

# ── 2) 自适应图标（需要 dist/icons/index.json）──
INDEX="$DIST/icons/index.json"
if [ -z "$DIST" ] || [ ! -f "$INDEX" ]; then
  echo "· 没有 dist/icons/index.json：跳过自适应图标（legacy 仍可用）"
  exit 0
fi

BG_IMG="$DIST/icons/android/background.png"
FG_IMG="$DIST/icons/android/foreground.png"
MONO_IMG="$DIST/icons/android/monochrome.png"

# 背景颜色（没有背景图时用 settings.color）
BG_COLOR="$(node -e 'const fs=require("fs");const j=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));process.stdout.write(String(j.color||""))' "$INDEX" 2>/dev/null || true)"
[ -n "$BG_COLOR" ] || { echo "✗ dist/icons/index.json 里没有 color（自适应背景色）" >&2; exit 1; }

# 前景：有覆盖用覆盖；没有就派生（补透明边，sips 做不到）
TMP_DIR=""
if [ ! -f "$FG_IMG" ]; then
  if [ "$TOOL" = sips ]; then
    echo "· 只有 sips：不能补透明边，派生不出自适应前景，跳过自适应（legacy 仍可用）" >&2
    echo "  本地要验证自适应：brew install imagemagick；CI（ubuntu）已由工作流安装" >&2
    exit 0
  fi
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  pad_center "$SRC" "$TMP_DIR/foreground.png" 1024 683
  FG_IMG="$TMP_DIR/foreground.png"
fi

mkdir -p "$DEST_DIR/mipmap-anydpi-v26"
for pair in "${ADAPTIVE[@]}"; do
  density="${pair%%:*}"; size="${pair##*:}"
  mkdir -p "$DEST_DIR/mipmap-$density"
  resize "$FG_IMG" "$DEST_DIR/mipmap-$density/ic_launcher_foreground.png" "$size"
  if [ -f "$BG_IMG" ]; then
    resize "$BG_IMG" "$DEST_DIR/mipmap-$density/ic_launcher_background.png" "$size"
  fi
  if [ -f "$MONO_IMG" ]; then
    resize "$MONO_IMG" "$DEST_DIR/mipmap-$density/ic_launcher_monochrome.png" "$size"
  fi
done

if [ -f "$BG_IMG" ]; then
  BG_DRAWABLE="@mipmap/ic_launcher_background"
else
  mkdir -p "$DEST_DIR/values"
  cat > "$DEST_DIR/values/ic_launcher_background.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${BG_COLOR}</color>
</resources>
XML
  BG_DRAWABLE="@color/ic_launcher_background"
fi

{
  echo '<?xml version="1.0" encoding="utf-8"?>'
  echo '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">'
  echo "    <background android:drawable=\"$BG_DRAWABLE\" />"
  echo '    <foreground android:drawable="@mipmap/ic_launcher_foreground" />'
  if [ -f "$MONO_IMG" ]; then
    echo '    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />'
  fi
  echo '</adaptive-icon>'
} > "$DEST_DIR/mipmap-anydpi-v26/ic_launcher.xml"

echo "✓ 自适应图标 → $DEST_DIR/mipmap-anydpi-v26/ic_launcher.xml（背景 ${BG_DRAWABLE}）"
