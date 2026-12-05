#!/usr/bin/env bash
# macOS App Store（MAS）：dist → SwiftPM 单测 → xcodegen → archive（CleverVpn）→ .pkg。
#
# 与直发版的区别只有三处：
#   1. 用 universal app target `CleverVpn` 的 macOS 切片（沙盒 + NE **应用扩展**），不是 `CleverVpnEx`；
#   2. 签名材料是 App Store 分发（Apple Distribution / Mac Installer Distribution + MAS profile）；
#   3. 产物是 `.pkg`（上传 App Store Connect），不是 `.dmg`。
#
# 环境变量：
#   RELEASE_TAG
#   签名（可选）：APPLE_DIST_CERT_P12_BASE64 / APPLE_DIST_CERT_PASSWORD / APPLE_TEAM_ID /
#                APPLE_MAS_PROFILE_APP_BASE64 / APPLE_MAS_PROFILE_EXT_BASE64
#   没有签名材料 ⇒ 只做 unsigned archive（验证编译），不产出 .pkg。
# 产物：shells/apple/ci/out/clever-vpn-app-macos-<tag>.pkg（仅签名时）
set -euo pipefail

CI_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(cd "$CI_DIR/.." && pwd)"
ROOT="$(cd "$APP_DIR/../.." && pwd)"
DIST="$ROOT/dist"
OUT="$CI_DIR/out"
WORK="$APP_DIR/build"

log() { echo "→ $*"; }
die() { echo "✗ $*" >&2; exit 1; }

[ -f "$DIST/manifest.json" ] || die "缺少 dist/manifest.json —— 先跑 node scripts/build.mjs"
[ -f "$DIST/icon.png" ] || die "缺少 dist/icon.png —— 先跑 node scripts/build.mjs"
[ -d "$DIST/web" ] || die "缺少 dist/web —— 先跑 node scripts/build.mjs"

# ── 1) 读 manifest / kit 版本 ──────────────────────────────
META="$(node -e '
  const fs = require("fs");
  const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  process.stdout.write([m.name || "", m.version || "v0.0.0", ((m.bundle_id || {}).macos) || ""].join("\n"));
' "$DIST/manifest.json")"
APP_DISPLAY_NAME="$(printf '%s' "$META" | sed -n '1p')"
VERSION="$(printf '%s' "$META" | sed -n '2p' | sed 's/^v//' | sed 's/-.*$//')"
case "$VERSION" in '' | *[!0-9.]*) VERSION=0.0.0 ;; esac
APP_BUNDLE_ID="$(printf '%s' "$META" | sed -n '3p')"
[ -n "$APP_BUNDLE_ID" ] || die "dist/manifest.json 里没有 bundle_id.macos"

KIT_VERSION="$(node "$ROOT/scripts/kit-version.mjs" --platform apple)"
RELEASE_TAG="${RELEASE_TAG:-v$VERSION}"
log "MAS 版本 ${RELEASE_TAG} · kit ${KIT_VERSION} · ${APP_DISPLAY_NAME} (${APP_BUNDLE_ID})"

# ── 2) 资源：web / manifest / 图标 ────────────────────────
RES="$APP_DIR/CleverVpn/Resources"
mkdir -p "$RES"
rm -rf "$RES/web"
cp -R "$DIST/web" "$RES/web"
cp "$DIST/manifest.json" "$RES/manifest.json"
ICON_SRC="$DIST/icon.png"
[ -f "$DIST/icons/macos/icon.png" ] && ICON_SRC="$DIST/icons/macos/icon.png"
"$CI_DIR/make-icon-macos.sh" "$ICON_SRC" "$RES/AppIcon.icns"

# App Store 要求包内有编译后的 asset catalog；生成 macOS AppIcon 和 iOS universal 图标。
ASSET_DIR="$APP_DIR/CleverVpn/Assets.xcassets/AppIcon.appiconset"
rm -rf "$ASSET_DIR"
mkdir -p "$ASSET_DIR"
for size in 16 32 64 128 256 512 1024; do
  sips -z "$size" "$size" "$ICON_SRC" --out "$ASSET_DIR/icon_${size}.png" >/dev/null
done
cat > "$ASSET_DIR/Contents.json" <<'JSON'
{
  "images" : [
    { "filename" : "icon_16.png",   "idiom" : "mac", "scale" : "1x", "size" : "16x16" },
    { "filename" : "icon_32.png",   "idiom" : "mac", "scale" : "2x", "size" : "16x16" },
    { "filename" : "icon_32.png",   "idiom" : "mac", "scale" : "1x", "size" : "32x32" },
    { "filename" : "icon_64.png",   "idiom" : "mac", "scale" : "2x", "size" : "32x32" },
    { "filename" : "icon_128.png",  "idiom" : "mac", "scale" : "1x", "size" : "128x128" },
    { "filename" : "icon_256.png",  "idiom" : "mac", "scale" : "2x", "size" : "128x128" },
    { "filename" : "icon_256.png",  "idiom" : "mac", "scale" : "1x", "size" : "256x256" },
    { "filename" : "icon_512.png",  "idiom" : "mac", "scale" : "2x", "size" : "256x256" },
    { "filename" : "icon_512.png",  "idiom" : "mac", "scale" : "1x", "size" : "512x512" },
    { "filename" : "icon_1024.png", "idiom" : "mac", "scale" : "2x", "size" : "512x512" },
    { "filename" : "icon_1024.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" }
  ],
  "info" : { "author" : "xcode", "version" : 1 }
}
JSON

# ── 3) 签名材料（没有就只验证编译）────────────────────────
SIGNED=0
APP_PROFILE=""
EXT_PROFILE=""
if [ -n "${APPLE_DIST_CERT_P12_BASE64:-}" ]; then
  [ -n "${APPLE_MAS_PROFILE_APP_BASE64:-}" ] && [ -n "${APPLE_MAS_PROFILE_EXT_BASE64:-}" ] && [ -n "${APPLE_TEAM_ID:-}" ] \
    || die "有 APPLE_DIST_CERT_P12_BASE64 但缺少 APPLE_MAS_PROFILE_APP_BASE64 / APPLE_MAS_PROFILE_EXT_BASE64 / APPLE_TEAM_ID"

  KEYCHAIN="$RUNNER_TEMP/ci-mas.keychain-db"
  KEYCHAIN_PASSWORD="$(uuidgen)"
  CERT_PATH="$RUNNER_TEMP/mas-distribution.p12"
  printf '%s' "$APPLE_DIST_CERT_P12_BASE64" | openssl base64 -d -A > "$CERT_PATH"
  security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
  security set-keychain-settings -lut 21600 "$KEYCHAIN"
  security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
  security import "$CERT_PATH" -k "$KEYCHAIN" -P "${APPLE_DIST_CERT_PASSWORD:-}" \
    -T /usr/bin/codesign -T /usr/bin/security -T /usr/bin/productbuild
  security list-keychains -d user -s "$KEYCHAIN" login.keychain-db
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null

  PROFILE_DIR="$HOME/Library/MobileDevice/Provisioning Profiles"
  mkdir -p "$PROFILE_DIR"
  printf '%s' "$APPLE_MAS_PROFILE_APP_BASE64" | openssl base64 -d -A > "$PROFILE_DIR/mas-app.provisionprofile"
  printf '%s' "$APPLE_MAS_PROFILE_EXT_BASE64" | openssl base64 -d -A > "$PROFILE_DIR/mas-ext.provisionprofile"
  APP_PROFILE="$(security cms -D -i "$PROFILE_DIR/mas-app.provisionprofile" | plutil -extract Name raw -o - -)"
  EXT_PROFILE="$(security cms -D -i "$PROFILE_DIR/mas-ext.provisionprofile" | plutil -extract Name raw -o - -)"
  [ -n "$APP_PROFILE" ] && [ -n "$EXT_PROFILE" ] || die "MAS profile 里读不到 Name"
  SIGNED=1
  APP_SIGN_IDENTITY="$(security find-identity -v -p codesigning | sed -n 's/.*"\(Apple Distribution: .*\)"/\1/p' | head -1)"
  INSTALLER_SIGN_IDENTITY="$(security find-identity -v -p basic | sed -n 's/.*"\(3rd Party Mac Developer Installer: .*\)"/\1/p' | head -1)"
  [ -n "$APP_SIGN_IDENTITY" ] || die "找不到 Apple Distribution identity"
  [ -n "$INSTALLER_SIGN_IDENTITY" ] || die "找不到 Mac Installer Distribution identity"
  log "签名身份：${APP_SIGN_IDENTITY} / ${INSTALLER_SIGN_IDENTITY}"
  log "签名材料就绪（profile：${APP_PROFILE} / ${EXT_PROFILE}）"
else
  log "⚠ 没有 APPLE_DIST_CERT_P12_BASE64：只做 unsigned archive（验证编译），不出 .pkg"
fi

# ── 4) 工程 ──────────────────────────────────────────────
APP_GROUP_ID="$([ "$SIGNED" = 1 ] && echo "${APPLE_TEAM_ID}.group.$APP_BUNDLE_ID" || echo "group.$APP_BUNDLE_ID")"
KEYCHAIN_GROUP_ID="${APPLE_TEAM_ID:-}.group.$APP_BUNDLE_ID"
APP_BUILD="${APP_BUILD:-${GITHUB_RUN_NUMBER:-1}}"

command -v xcodegen >/dev/null 2>&1 || die "缺少 xcodegen：macOS runner 上 brew install xcodegen"

export KIT_VERSION APPLE_TEAM_ID="${APPLE_TEAM_ID:-}" APP_VERSION="$VERSION" APP_BUILD
export APP_DISPLAY_NAME
export APP_BUNDLE_ID_MACOS="$APP_BUNDLE_ID" APP_BUNDLE_ID_MACOS_EX="" APP_BUNDLE_ID_IOS=""
export APP_GROUP_ID_MACOS="$APP_GROUP_ID" APP_GROUP_ID_MACOS_EX="" APP_GROUP_ID_IOS=""
export KEYCHAIN_GROUP_ID_MACOS="$KEYCHAIN_GROUP_ID" KEYCHAIN_GROUP_ID_MACOS_EX="" KEYCHAIN_GROUP_ID_IOS=""
export APP_PROFILE_MAS="$APP_PROFILE" APP_PROFILE_MAS_EXT="$EXT_PROFILE"
export APP_PROFILE_IOS="" APP_PROFILE_EXT_IOS="" APP_PROFILE_DIRECT="" APP_PROFILE_SYSEXT=""

# shellcheck source=project.sh
. "$CI_DIR/project.sh"
log "生成 Xcode 工程"
generate_project "$APP_DIR"

log "SwiftPM 单测（Core）"
swift test --package-path "$ROOT/shells/apple/core/Core"

# ── 5) archive / export .pkg ─────────────────────────────
ARCH="$WORK/CleverVpnMas.xcarchive"
rm -rf "$WORK"
mkdir -p "$WORK"

if [ "$SIGNED" = 1 ]; then
  xcodebuild \
    -project "$APP_DIR/CleverVpnApple.xcodeproj" \
    -scheme CleverVpn \
    -configuration Release \
    -destination 'generic/platform=macOS' \
    -archivePath "$ARCH" \
    CODE_SIGN_STYLE=Manual \
    archive

  EXPORT_PLIST="$WORK/ExportOptions.plist"
  xml_escape() { printf '%s' "$1" | sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g'; }
  APP_SIGN_IDENTITY_XML="$(xml_escape "$APP_SIGN_IDENTITY")"
  INSTALLER_SIGN_IDENTITY_XML="$(xml_escape "$INSTALLER_SIGN_IDENTITY")"
  cat > "$EXPORT_PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key>
  <string>app-store-connect</string>
  <key>signingStyle</key>
  <string>manual</string>
  <key>teamID</key>
  <string>${APPLE_TEAM_ID}</string>
  <key>signingCertificate</key>
  <string>${APP_SIGN_IDENTITY_XML}</string>
  <key>installerSigningCertificate</key>
  <string>${INSTALLER_SIGN_IDENTITY_XML}</string>
  <key>provisioningProfiles</key>
  <dict>
    <key>${APP_BUNDLE_ID}</key>
    <string>${APP_PROFILE}</string>
    <key>${APP_BUNDLE_ID}.network-extension</key>
    <string>${EXT_PROFILE}</string>
  </dict>
</dict>
</plist>
PLIST

  xcodebuild -exportArchive -archivePath "$ARCH" -exportPath "$WORK/export" -exportOptionsPlist "$EXPORT_PLIST"
  PKG="$(find "$WORK/export" -maxdepth 1 -name '*.pkg' -print -quit)"
  [ -n "$PKG" ] || die "没有找到导出的 .pkg"

  mkdir -p "$OUT"
  cp "$PKG" "$OUT/clever-vpn-app-macos-$RELEASE_TAG.pkg"
  log "✓ 产物：$OUT/clever-vpn-app-macos-$RELEASE_TAG.pkg"
else
  xcodebuild \
    -project "$APP_DIR/CleverVpnApple.xcodeproj" \
    -scheme CleverVpn \
    -configuration Release \
    -destination 'generic/platform=macOS' \
    -archivePath "$ARCH" \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= \
    archive
  log "· 编译通过（unsigned archive）；配置 APPLE_DIST_CERT_* 与两份 MAS profile 后才会出 .pkg"
fi
