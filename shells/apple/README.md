# shells/apple —— 一个工程，四个 target

和原先的 Apple app 一样：**一份源码、一个工程**，按平台与分发方式拆 target。
不是"两个壳工程"，也不是"一个 target 出所有包"——Apple 的扩展模型决定了后者做不到。

```
CleverVpn/            universal app 源码（SwiftUI + WKWebView，`#if os(iOS)` 只在边缘）
CleverVpn/Resources/  构建期拷入的 web/ + manifest.json + AppIcon.icns（不入库）
CleverVpn/Assets.xcassets/  iOS AppIcon（单尺寸 1024，构建期生成；不入库）
CleverVpnExtension/   universal NE 应用扩展（iOS + macOS MAS）
CleverVpnEx/          macOS 直发 App（Developer ID；含 ExtensionInstaller）
CleverVpnExSystem/    macOS 系统扩展（直发版内嵌）
core/Core/           共享 SwiftPM 包（bridge 分发器 / 类型 / manifest，macOS + iOS）
shared/              macOS 与 iOS 共用的 Swift（bridge shim / scheme handler / kit 适配）
ci/build.sh           统一入口：`macos`（DMG）| `macos-store`（pkg）| `ios`（IPA）
ci/build-macos.sh     archive（CleverVpnEx）→ DMG → 公证
ci/build-macos-store.sh  archive（CleverVpn 的 macOS 切片）→ 导出 .pkg（ASC）
ci/build-ios.sh       archive（CleverVpn）→ 导出 .ipa
ci/make-icon-macos.sh / ci/make-icon-ios.sh
ci/project.sh         project.yml 的占位符替换 + xcodegen
project.yml           XcodeGen 定义（ci 先替换 __…__ 再生成 .xcodeproj）
```

| target | 平台 | 分发 | 扩展形态 | bundle id |
|---|---|---|---|---|
| `CleverVpn` | iOS + macOS | App Store / MAS | 内嵌 `CleverVpnExtension`（NE 应用扩展） | `bundle_id.ios` / `bundle_id.macos` |
| `CleverVpnExtension` | iOS + macOS | 随 App | NE 应用扩展 | `<app>.network-extension` |
| `CleverVpnEx` | macOS | Developer ID 直发 | 内嵌 `CleverVpnEx.system` | `bundle_id.macos_ex`（缺省 `<macos>.ex`） |
| `CleverVpnExSystem` | macOS | 随 App | **系统扩展** | `<macos_ex>.system` |

- **为什么直接版必须单独 target**：macOS 直发只能装 system extension，而 MAS/iOS 只能用
  NE 应用扩展；两者不能是同一个 target（原项目也是这么拆的）。
- **直发版由 `DIRECT` 编译条件区分**：只有 `CleverVpnEx` 定义它，所以只有它编译
  `ExtensionInstaller` 与 `installExtensionIfNeeded()`。
- **两个平台的 bundle id / App Group / profile 不同**：工程里用 `[sdk=iphoneos*]` /
  `[sdk=macosx*]` 条件给值（iOS：`group.<id>`；macOS：`<TEAMID>.group.<id>`）。
- 直发版与商店版用**不同 bundle id**（`bundle_id.macos_ex`，缺省 `<macos>.ex`），所以可以同机并存；App Group 也按 `macos_ex` 派生。

本地（macOS，需 Xcode + `brew install xcodegen`）：

```bash
node scripts/build.mjs
bash shells/apple/ci/build.sh macos         # 没配证书 ⇒ 未签名 DMG（只做构建验证，不能做功能验收）
bash shells/apple/ci/build.sh macos-store   # 没配证书 ⇒ 只做 unsigned archive，不出 pkg
bash shells/apple/ci/build.sh ios           # 没配证书 ⇒ 只做 unsigned archive，不出 IPA
```

- 首次运行直发版：系统设置 → 通用 → 登录项与扩展 → 网络扩展，启用 `Next VPN Network Extension`；
- kit 版本：`shells/versions.json` 的 `apple`（iOS 与 macOS 共用同一个 Apple kit）。
- 签名 secrets 见 `docs/RELEASE.md` §4；材料准备与证书复用见 [`docs/APPLE-SIGNING.md`](../../docs/APPLE-SIGNING.md)；测试/验收分层见 [`docs/TESTING.md`](../../docs/TESTING.md)。
- CI：`.github/workflows/_shell-macos.yml` / `_shell-ios.yml`（`app-release.yml` 调用，也可单独 dispatch）。
