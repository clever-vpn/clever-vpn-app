#!/usr/bin/env bash
# iOS 壳构建：dist → xcodegen → archive →（有签名材料才）导出 .ipa。
#
# 输入：仓库根的 dist/（web/ + manifest.json + icon.png；有覆盖时还有 icons/）。
# 环境变量：
#   RELEASE_TAG（含 v 前缀）
#   签名（可选）：APPLE_DIST_CERT_P12_BASE64 / APPLE_DIST_CERT_PASSWORD / APPLE_TEAM_ID /
#                APPLE_IOS_PROFILE_APP_BASE64 / APPLE_IOS_PROFILE_EXT_BASE64
#   没有签名材料 ⇒ 只做 unsigned archive（验证编译），不产出 .ipa。
# 产物：shells/ios/ci/out/clever-vpn-app-ios-<tag>.ipa（仅签名时）
set -euo pipefail

CI_DIR="$(cd "$(dirname "$0")" && pwd)"
IOS_DIR="$(cd "$CI_DIR/.." && pwd)"
ROOT="$(cd "$IOS_DIR/../.." && pwd)"
DIST="$ROOT/dist"
OUT="$CI_DIR/out"
WORK="$IOS_DIR/build"

log() { echo "→ $*"; }
die() { echo "✗ $*" >&2; exit 1; }

[ -f "$DIST/manifest.json" ] || die "缺少 dist/manifest.json —— 先跑 node scripts/build.mjs"
[ -f "$DIST/icon.png" ] || die "缺少 dist/icon.png —— 先跑 node scripts/build.mjs"
[ -d "$DIST/web" ] || die "缺少 dist/web —— 先跑 node scripts/build.mjs"

META="$(node -e '
  const fs = require("fs");
  const m = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  process.stdout.write([m.name || "", m.version || "v0.0.0", ((m.bundle_id || {}).ios) || ""].join("\n"));
' "$DIST/manifest.json")"
APP_NAME="$(printf '%s' "$META" | sed -n '1p')"
VERSION="$(printf '%s' "$META" | sed -n '2p' | sed 's/^v//' | sed 's/-.*$//')"
case "$VERSION" in '' | *[!0-9.]*) VERSION=0.0.0 ;; esac
APP_ID="$(printf '%s' "$META" | sed -n '3p')"
[ -n "$APP_ID" ] || die "dist/manifest.json 里没有 bundle_id.ios"

KIT_VERSION="$(node "$ROOT/scripts/kit-version.mjs" --platform apple)"
RELEASE_TAG="${RELEASE_TAG:-v$VERSION}"
log "版本 ${RELEASE_TAG} · kit ${KIT_VERSION} · ${APP_NAME} (${APP_ID})"

# ── 资源：web / manifest / 图标 ────────────────────────────
RES="$IOS_DIR/CleverVpn/Resources"
rm -rf "$RES/web"
mkdir -p "$RES"
cp -R "$DIST/web" "$RES/web"
cp "$DIST/manifest.json" "$RES/manifest.json"
"$CI_DIR/make-icon.sh" "$DIST/icon.png" "$IOS_DIR/CleverVpn/Assets.xcassets" "$DIST"

# ── 签名材料（没有就只验证编译）────────────────────────────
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
  APP_PROFILE="$(security cms -D -i "$PROFILE_DIR/app.mobileprovision" | plutil -extract Name raw -o - -)"
  EXT_PROFILE="$(security cms -D -i "$PROFILE_DIR/ext.mobileprovision" | plutil -extract Name raw -o - -)"
  SIGNED=1
  log "签名材料就绪（profile：${APP_PROFILE} / ${EXT_PROFILE}）"
else
  log "⚠ 没有 APPLE_DIST_CERT_P12_BASE64：只做 unsigned archive（验证编译），不出 .ipa"
fi

# 包名与 App Group：iOS 的 app group 是 group.<bundle>；keychain 用 <TEAMID>.group.<bundle>
APP_GROUP_ID="group.$APP_ID"
KEYCHAIN_GROUP_ID="${APPLE_TEAM_ID:-}.group.$APP_ID"

# ── 工程 ─────────────────────────────────────────────────
command -v xcodegen >/dev/null 2>&1 || die "缺少 xcodegen：macOS runner 上 brew install xcodegen"

PROJECT_SRC="$IOS_DIR/project.yml" PROJECT_OUT="$IOS_DIR/project.generated.yml" \
KIT_VERSION="$KIT_VERSION" APP_BUNDLE_ID="$APP_ID" APP_GROUP_ID="$APP_GROUP_ID" \
KEYCHAIN_GROUP_ID="$KEYCHAIN_GROUP_ID" APPLE_TEAM_ID="${APPLE_TEAM_ID:-}" \
APP_VERSION="$VERSION" APP_BUILD="${GITHUB_RUN_NUMBER:-1}" APP_DISPLAY_NAME="$APP_NAME" \
APP_PROFILE="$APP_PROFILE" EXT_PROFILE="$EXT_PROFILE" \
python3 - <<'PY'
import os
src = open(os.environ["PROJECT_SRC"], encoding="utf-8").read()
mapping = {
    "__KIT_VERSION__": os.environ.get("KIT_VERSION", ""),
    "__APP_BUNDLE_ID__": os.environ.get("APP_BUNDLE_ID", ""),
    "__APP_GROUP_ID__": os.environ.get("APP_GROUP_ID", ""),
    "__KEYCHAIN_GROUP_ID__": os.environ.get("KEYCHAIN_GROUP_ID", ""),
    "__APPLE_TEAM_ID__": os.environ.get("APPLE_TEAM_ID", ""),
    "__APP_VERSION__": os.environ.get("APP_VERSION", ""),
    "__APP_BUILD__": os.environ.get("APP_BUILD", ""),
    "__APP_DISPLAY_NAME__": os.environ.get("APP_DISPLAY_NAME", ""),
    "__APP_PROFILE__": os.environ.get("APP_PROFILE", ""),
    "__EXT_PROFILE__": os.environ.get("EXT_PROFILE", ""),
}
for key, value in mapping.items():
    src = src.replace(key, value.replace('"', '\\"').replace("\n", " "))
open(os.environ["PROJECT_OUT"], "w", encoding="utf-8").write(src)
PY

log "生成 Xcode 工程"
(cd "$IOS_DIR" && xcodegen generate --spec project.generated.yml)

log "SwiftPM 单测（Core）"
swift test --package-path "$ROOT/shells/core/Core"

# ── archive ──────────────────────────────────────────────
ARCH="$WORK/CleverVpnIos.xcarchive"
rm -rf "$WORK"
mkdir -p "$WORK"
ARCHIVE=(xcodebuild
  -project "$IOS_DIR/CleverVpnIos.xcodeproj"
  -scheme CleverVpn
  -configuration Release
  -destination 'generic/platform=iOS'
  -archivePath "$ARCH"
  archive)

if [ "$SIGNED" = 1 ]; then
  "${ARCHIVE[@]}" CODE_SIGN_STYLE=Manual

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
  "${ARCHIVE[@]}" CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=
  log "· 编译通过（unsigned archive）；配置 APPLE_IOS_* 后才会出 .ipa"
fi
