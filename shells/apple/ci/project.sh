#!/usr/bin/env bash
# 把 shells/apple/project.yml 的 __…__ 占位符替换成构建参数，生成 project.generated.yml。
#
# 调用方通过环境变量给值（缺的按空串处理）：
#   KIT_VERSION / APPLE_TEAM_ID / APP_VERSION / APP_BUILD / APP_DISPLAY_NAME
#   APP_BUNDLE_ID_{IOS,MACOS} / APP_GROUP_ID_{IOS,MACOS} / KEYCHAIN_GROUP_ID_{IOS,MACOS}
#   APP_PROFILE_{IOS,EXT_IOS,MAS,MAS_EXT,DIRECT,SYSEXT}
generate_project() {
  local app_dir="$1"
  python3 - "$app_dir/project.yml" "$app_dir/project.generated.yml" <<'PY'
import os
import sys

src = open(sys.argv[1], encoding="utf-8").read()
keys = [
    "__KIT_VERSION__",
    "__APPLE_TEAM_ID__",
    "__APP_VERSION__",
    "__APP_BUILD__",
    "__APP_DISPLAY_NAME__",
    "__APP_BUNDLE_ID_IOS__",
    "__APP_BUNDLE_ID_MACOS__",
    "__APP_BUNDLE_ID_MACOS_EX__",
    "__APP_GROUP_ID_MACOS_EX__",
    "__KEYCHAIN_GROUP_ID_MACOS_EX__",
    "__APP_GROUP_ID_IOS__",
    "__APP_GROUP_ID_MACOS__",
    "__KEYCHAIN_GROUP_ID_IOS__",
    "__KEYCHAIN_GROUP_ID_MACOS__",
    "__APP_PROFILE_IOS__",
    "__APP_PROFILE_EXT_IOS__",
    "__APP_PROFILE_MAS__",
    "__APP_PROFILE_MAS_EXT__",
    "__APP_PROFILE_DIRECT__",
    "__APP_PROFILE_SYSEXT__",
]
for key in keys:
    value = os.environ.get(key[2:-2], "")
    src = src.replace(key, value.replace('"', '\\"').replace("\n", " "))
open(sys.argv[2], "w", encoding="utf-8").write(src)
PY
  (cd "$app_dir" && xcodegen generate --spec project.generated.yml)
}
