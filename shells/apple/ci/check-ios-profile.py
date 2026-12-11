#!/usr/bin/env python3
"""archive 之前先校验两份 iOS profile 与 app.lock.json 的 bundle_id 是否一致。

为什么要有这层：包名（app.lock.json → dist/manifest.json → APP_ID）和 profile
是两份独立配置。包名一换，App Group 也跟着变成 group.<新包名>，Xcode 会在
archive 阶段连报三行英文（App ID / App Group / entitlements），看着像"偶发失败"。
这里提前对着 bundle_id 校一遍，直接说清 profile 是哪个包、期望是哪个包。

用法（build-ios.sh 调用；输入是 `security cms -D -i` 解出来的 plist）：
  check-ios-profile.py --app-profile app.plist --ext-profile ext.plist \
      --bundle-id win.cleverpanel.bolinwu --team-id MK7X98FMYX

退出码：0 = 一致；1 = 不一致；2 = 用法/读文件错误。
"""

import argparse
import plistlib
import sys


def load_profile(path):
    with open(path, "rb") as f:
        return plistlib.load(f)


def entitlements(profile):
    return profile.get("Entitlements") or {}


def profile_name(profile):
    return profile.get("Name") or "(未命名 profile)"


def app_groups(profile):
    return entitlements(profile).get("com.apple.security.application-groups") or []


def check_one(label, profile, want_id, want_group, team_id, errors):
    got_id = entitlements(profile).get("application-identifier")
    if got_id != want_id:
        if got_id and got_id.endswith(".*"):
            errors.append(
                f'{label}「{profile_name(profile)}」是通配 profile（{got_id}）：'
                "主 App 与网络扩展都需要精确 App ID，不能用通配"
            )
        else:
            errors.append(
                f"{label}「{profile_name(profile)}」的 application-identifier = {got_id}，期望 {want_id}"
            )

    groups = app_groups(profile)
    if want_group not in groups:
        errors.append(
            f"{label}「{profile_name(profile)}」不含 App Group {want_group}"
            f"（profile 里是 {groups if groups else '空'}）"
        )

    teams = profile.get("TeamIdentifier") or []
    if team_id not in teams:
        errors.append(f"{label}「{profile_name(profile)}」的 TeamIdentifier = {teams}，期望包含 {team_id}")


def main():
    parser = argparse.ArgumentParser(description="校验 iOS profile 与 bundle_id 是否一致")
    parser.add_argument("--app-profile", required=True, help="主 App 的 profile（已解码的 plist）")
    parser.add_argument("--ext-profile", required=True, help="网络扩展的 profile（已解码的 plist）")
    parser.add_argument("--bundle-id", required=True, help="app.lock.json 的 bundle_id.ios")
    parser.add_argument("--team-id", required=True, help="Apple Team ID")
    args = parser.parse_args()

    try:
        app_profile = load_profile(args.app_profile)
        ext_profile = load_profile(args.ext_profile)
    except (OSError, plistlib.InvalidFileException) as err:
        print(f"✗ 读不了 profile：{err}", file=sys.stderr)
        return 2

    bundle = args.bundle_id
    want_group = f"group.{bundle}"
    errors = []
    check_one("主 App profile", app_profile, f"{args.team_id}.{bundle}", want_group, args.team_id, errors)
    check_one(
        "扩展 profile",
        ext_profile,
        f"{args.team_id}.{bundle}.network-extension",
        want_group,
        args.team_id,
        errors,
    )

    if errors:
        print(f"✗ 描述文件与包名不一致（包名来自 app.lock.json → bundle_id.ios = {bundle}）：", file=sys.stderr)
        for err in errors:
            print(f"  · {err}", file=sys.stderr)
        # 以描述文件为准：直接给出它认的包名，省得人再猜。
        profile_id = str(entitlements(app_profile).get("application-identifier") or "")
        suggested = profile_id.split(".", 1)[1] if profile_id.count(".") >= 2 else ""
        print("", file=sys.stderr)
        print("  描述文件是签名真相（以它为准）。去「发布设置 → 基础信息」确认包名：", file=sys.stderr)
        if suggested:
            print(f"    · 把包名改成描述文件里的 {suggested}", file=sys.stderr)
        print("    · 或者上传一份与当前包名匹配的描述文件，然后重新发布", file=sys.stderr)
        return 1

    print(f"✓ iOS profile 与包名一致（{bundle}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
