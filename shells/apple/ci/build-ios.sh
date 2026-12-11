#!/usr/bin/env bash
# iOS 商店：dist → SwiftPM 单测 → xcodegen → archive（CleverVpn）→（有材料才）导出 .ipa。
#
# 输入：仓库根的 dist/（web/ + manifest.json + icon.png；有覆盖时还有 icons/）
# 环境变量：
#   RELEASE_TAG（含 v 前缀）
#   签名（可选）：APPLE_DIST_CERT_P12_BASE64 / APPLE_DIST_CERT_PASSWORD / APPLE_TEAM_ID /
#                APPLE_IOS_PROFILE_APP_BASE64 / APPLE_IOS_PROFILE_EXT_BASE64
#   没有签名材料 ⇒ 只做 unsigned archive（验证编译），不产出 .ipa。
# 产物：shells/apple/ci/out/clever-vpn-app-ios-<tag>.ipa（仅签名时）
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
  process.stdout.write([m.name || "", m.version || "v0.0.0", ((m.bundle_id || {}).ios) || ""].join("\n"));
' "$DIST/manifest.json")"
APP_DISPLAY_NAME="$(printf '%s' "$META" | sed -n '1p')"
VERSION="$(printf '%s' "$META" | sed -n '2p' | sed 's/^v//' | sed 's/-.*$//')"
case "$VERSION" in '' | *[!0-9.]*) VERSION=0.0.0 ;; esac
APP_ID="$(printf '%s' "$META" | sed -n '3p')"
[ -n "$APP_ID" ] || die "dist/manifest.json 里没有 bundle_id.ios"

KIT_VERSION="$(node "$ROOT/scripts/kit-version.mjs" --platform apple)"
RELEASE_TAG="${RELEASE_TAG:-v$VERSION}"
log "版本 ${RELEASE_TAG} · kit ${KIT_VERSION} · ${APP_DISPLAY_NAME} (${APP_ID})"

# ── 2) 资源：web / manifest / 图标 ────────────────────────
RES="$APP_DIR/CleverVpn/Resources"
mkdir -p "$RES"
rm -rf "$RES/web"
cp -R "$DIST/web" "$RES/web"
cp "$DIST/manifest.json" "$RES/manifest.json"
"$CI_DIR/make-icon-ios.sh" "$DIST/icon.png" "$APP_DIR/CleverVpn/Assets.xcassets" "$DIST"
# 通用 target 的资源里也有 macOS 的 AppIcon.icns（project.yml 里是 optional，但一旦缺失
# xcodebuild 的资源阶段会 lstat 失败）；iOS 模式也生成一份，代价很小。
"$CI_DIR/make-icon-macos.sh" "$DIST/icon.png" "$RES/AppIcon.icns"

# ── 3) 签名材料（没有就只验证编译）────────────────────────
SIGNED=0
APP_PROFILE=""
EXT_PROFILE=""
if [ -n "${APPLE_DIST_CERT_P12_BASE64:-}" ]; then
  [ -n "${APPLE_IOS_PROFILE_APP_BASE64:-}" ] && [ -n "${APPLE_IOS_PROFILE_EXT_BASE64:-}" ] && [ -n "${APPLE_TEAM_ID:-}" ] \
    || die "有 APPLE_DIST_CERT_P12_BASE64 但缺少 APPLE_IOS_PROFILE_APP_BASE64 / APPLE_IOS_PROFILE_EXT_BASE64 / APPLE_TEAM_ID"

  KEYCHAIN="$RUNNER_TEMP/ci-ios.keychain-db"
  KEYCHAIN_PASSWORD="$(uuidgen)"
  CERT_PATH="$RUNNER_TEMP/ios-distribution.p12"
  printf '%s' "$APPLE_DIST_CERT_P12_BASE64" | openssl base64 -d -A > "$CERT_PATH"
  security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
  security set-keychain-settings -lut 21600 "$KEYCHAIN"
  security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
  security import "$CERT_PATH" -k "$KEYCHAIN" -P "${APPLE_DIST_CERT_PASSWORD:-}" \
    -T /usr/bin/codesign -T /usr/bin/security
  security list-keychains -d user -s "$KEYCHAIN" login.keychain-db
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null

  PROFILE_DIR="$HOME/Library/MobileDevice/Provisioning Profiles"
  mkdir -p "$PROFILE_DIR"
  printf '%s' "$APPLE_IOS_PROFILE_APP_BASE64" | openssl base64 -d -A > "$PROFILE_DIR/app.mobileprovision"
  printf '%s' "$APPLE_IOS_PROFILE_EXT_BASE64" | openssl base64 -d -A > "$PROFILE_DIR/ext.mobileprovision"
  security cms -D -i "$PROFILE_DIR/app.mobileprovision" > "$PROFILE_DIR/app.decoded.plist"
  security cms -D -i "$PROFILE_DIR/ext.mobileprovision" > "$PROFILE_DIR/ext.decoded.plist"
  APP_PROFILE="$(plutil -extract Name raw -o - "$PROFILE_DIR/app.decoded.plist")"
  EXT_PROFILE="$(plutil -extract Name raw -o - "$PROFILE_DIR/ext.decoded.plist")"
  log "签名材料就绪（profile：${APP_PROFILE} / ${EXT_PROFILE}）"
  # 包名与 profile 是两份独立配置：包名一换，App Group 也跟着变，Xcode 只在
  # archive 阶段连报三行英文。这里提前对一遍，直接把"profile 是哪个包"说清。
  python3 "$CI_DIR/check-ios-profile.py" \
    --app-profile "$PROFILE_DIR/app.decoded.plist" \
    --ext-profile "$PROFILE_DIR/ext.decoded.plist" \
    --bundle-id "$APP_ID" \
    --team-id "$APPLE_TEAM_ID"
  SIGNED=1
else
  log "⚠ 没有 APPLE_DIST_CERT_P12_BASE64：只做 unsigned archive（验证编译），不出 .ipa"
fi

# ── 4) 工程 ──────────────────────────────────────────────
APP_GROUP_ID="group.$APP_ID"
KEYCHAIN_GROUP_ID="${APPLE_TEAM_ID:-}.group.$APP_ID"
APP_BUILD="${APP_BUILD:-${GITHUB_RUN_NUMBER:-1}}"

command -v xcodegen >/dev/null 2>&1 || die "缺少 xcodegen：macOS runner 上 brew install xcodegen"

export KIT_VERSION APPLE_TEAM_ID="${APPLE_TEAM_ID:-}" APP_VERSION="$VERSION" APP_BUILD
export APP_DISPLAY_NAME
export APP_BUNDLE_ID_IOS="$APP_ID" APP_BUNDLE_ID_MACOS="" APP_BUNDLE_ID_MACOS_EX=""
export APP_GROUP_ID_IOS="$APP_GROUP_ID" APP_GROUP_ID_MACOS="" APP_GROUP_ID_MACOS_EX=""
export KEYCHAIN_GROUP_ID_IOS="$KEYCHAIN_GROUP_ID" KEYCHAIN_GROUP_ID_MACOS="" KEYCHAIN_GROUP_ID_MACOS_EX=""
export APP_PROFILE_IOS="$APP_PROFILE" APP_PROFILE_EXT_IOS="$EXT_PROFILE"
export APP_PROFILE_DIRECT="" APP_PROFILE_SYSEXT="" APP_PROFILE_MAS="" APP_PROFILE_MAS_EXT=""

# shellcheck source=project.sh
. "$CI_DIR/project.sh"
log "生成 Xcode 工程"
generate_project "$APP_DIR"

log "SwiftPM 单测（Core）"
swift test --package-path "$ROOT/shells/apple/core/Core"

# ── 5) archive / export ──────────────────────────────────
ARCH="$WORK/CleverVpnIos.xcarchive"
rm -rf "$WORK"
mkdir -p "$WORK"

if [ "$SIGNED" = 1 ]; then
  xcodebuild \
    -project "$APP_DIR/CleverVpnApple.xcodeproj" \
    -scheme CleverVpn \
    -configuration Release \
    -destination 'generic/platform=iOS' \
    -archivePath "$ARCH" \
    CODE_SIGN_STYLE=Manual \
    archive

  EXPORT_PLIST="$WORK/ExportOptions.plist"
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
  <key>uploadSymbols</key>
  <true/>
  <key>provisioningProfiles</key>
  <dict>
    <key>${APP_ID}</key>
    <string>${APP_PROFILE}</string>
    <key>${APP_ID}.network-extension</key>
    <string>${EXT_PROFILE}</string>
  </dict>
</dict>
</plist>
PLIST

  xcodebuild -exportArchive -archivePath "$ARCH" -exportPath "$WORK/export" -exportOptionsPlist "$EXPORT_PLIST"
  IPA="$(find "$WORK/export" -maxdepth 1 -name '*.ipa' -print -quit)"
  [ -n "$IPA" ] || die "没有找到导出的 .ipa"

  mkdir -p "$OUT"
  cp "$IPA" "$OUT/clever-vpn-app-ios-$RELEASE_TAG.ipa"
  log "✓ 产物：$OUT/clever-vpn-app-ios-$RELEASE_TAG.ipa"
else
  xcodebuild \
    -project "$APP_DIR/CleverVpnApple.xcodeproj" \
    -scheme CleverVpn \
    -configuration Release \
    -destination 'generic/platform=iOS' \
    -archivePath "$ARCH" \
    CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= \
    archive
  log "· 编译通过（unsigned archive）；配置 APPLE_DIST_CERT_* 与两份 iOS profile 后才会出 .ipa"
fi
