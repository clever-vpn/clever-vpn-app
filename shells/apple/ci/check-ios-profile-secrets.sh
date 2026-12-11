#!/usr/bin/env bash
# 校验 repo secret 里的两份 iOS 描述文件与 app.lock.json 的 bundle_id.ios 是否一致。
#
# 为什么放在「验证」阶段（app-validate 的 validate job）：
#   包名来自发布设置（写进 app.lock.json），描述文件是仓库 secret，两者没有联动。
#   包名一换，App Group 也跟着变成 group.<新包名>，而 Xcode 要到 archive 阶段才连报
#   三行英文（App ID / App Group / entitlements）。**以描述文件为准**：这里先拦住，
#   让人回发布设置确认包名，而不是等到构建失败。
#
# 输入（环境变量；由 app-validate.yml 的 validate job 注入）：
#   APPLE_IOS_PROFILE_APP_BASE64 / APPLE_IOS_PROFILE_EXT_BASE64 / APPLE_TEAM_ID
# 退出码：0 一致；1 不一致；2 材料/环境缺失（调用方应先用 if 判断材料是否存在）
set -euo pipefail
export LC_ALL=C

HERE="$(cd "$(dirname "$0")" && pwd)"

die() { echo "✗ $*" >&2; exit 1; }

[ -n "${APPLE_IOS_PROFILE_APP_BASE64:-}" ] || die "没有 APPLE_IOS_PROFILE_APP_BASE64（调用方要先判断）"
[ -n "${APPLE_IOS_PROFILE_EXT_BASE64:-}" ] || die "没有 APPLE_IOS_PROFILE_EXT_BASE64（主 App / 扩展两份都要）"
[ -n "${APPLE_TEAM_ID:-}" ] || die "没有 APPLE_TEAM_ID（仓库变量），无法校验描述文件归属"
command -v openssl >/dev/null 2>&1 || die "需要 openssl（解码 .mobileprovision）"
command -v python3 >/dev/null 2>&1 || die "需要 python3（读描述文件 plist）"
command -v node >/dev/null 2>&1 || die "需要 node（读 app.lock.json）"

BUNDLE="$(node -e "
  const lock = require('./app.lock.json');
  process.stdout.write(String((lock.bundle_id || {}).ios || ''));
")"
[ -n "$BUNDLE" ] || die "app.lock.json 缺 bundle_id.ios"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# .mobileprovision 是 CMS SignedData，内容是一份 plist。用 -noverify 跳过 Apple 的证书链，
# 仍然校验签名本身；OpenSSL 3 用 cms，老版本退回 smime。
decode() {
  local b64="$1" tag="$2" der="$TMP/$2.mobileprovision" plist="$TMP/$2.plist"
  printf '%s' "$b64" | openssl base64 -d -A > "$der" 2>/dev/null || die "解不开 $tag 的 base64"
  if openssl cms -verify -noverify -binary -inform DER -in "$der" -out "$plist" >/dev/null 2>&1; then
    return 0
  fi
  if openssl smime -verify -noverify -binary -inform DER -in "$der" -out "$plist" >/dev/null 2>&1; then
    return 0
  fi
  die "$tag 不是有效的 .mobileprovision（CMS 解码失败）"
}

decode "$APPLE_IOS_PROFILE_APP_BASE64" app
decode "$APPLE_IOS_PROFILE_EXT_BASE64" ext

python3 "$HERE/check-ios-profile.py" \
  --app-profile "$TMP/app.plist" \
  --ext-profile "$TMP/ext.plist" \
  --bundle-id "$BUNDLE" \
  --team-id "$APPLE_TEAM_ID"
