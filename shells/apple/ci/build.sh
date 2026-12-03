#!/usr/bin/env bash
# Apple 壳的统一构建入口。
#
#   build.sh macos         macOS 直发：archive（CleverVpnEx）→ DMG → 公证
#   build.sh macos-store   macOS App Store：archive（CleverVpn）→ .pkg（ASC）
#   build.sh ios           iOS 商店：archive（CleverVpn）→ .ipa（App Store Connect）
#
# 两个模式共用 shells/apple/project.yml（一个工程、四个 target），
# 只是用的 scheme / destination / 签名材料不同。
set -euo pipefail

MODE="${1:-}"
CI_DIR="$(cd "$(dirname "$0")" && pwd)"
case "$MODE" in
  macos) exec "$CI_DIR/build-macos.sh" ;;
  macos-store) exec "$CI_DIR/build-macos-store.sh" ;;
  ios) exec "$CI_DIR/build-ios.sh" ;;
  *)
    echo "用法：build.sh <macos|macos-store|ios>" >&2
    exit 2
    ;;
esac
