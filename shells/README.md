# shells/ —— 四端薄壳 + 共享层

壳只做四件事：窗口/托盘、WebView 承载、bridge 注入、打包。隧道、线路、协议、分流都在闭源 kit 里。

```
shells/
  versions.json      kit 版本矩阵（平台维护；每个壳的 ci 脚本读自己那一项）
  mock/bridge.js     模拟壳：Studio 预览 + web-smoke 共用（不随安装包发布）
  apple/             一个工程四个 target（iOS/MAS 通用 App + NE 应用扩展 + macOS 直发 + 系统扩展）
    core/Core/       共享 SwiftPM 包（bridge 分发器 / 类型 / manifest，macOS + iOS）
    shared/          macOS 与 iOS 共用的 Swift（bridge shim / scheme handler / kit 适配）
    ci/build.sh      macos | macos-store | ios
  windows/           WinUI 3 + WebView2            ci/build.ps1
  android/           Kotlin + WebView + VpnService  ci/build.sh
```

- **契约**：`docs/BRIDGE.md`（`bridge@6` 22 个方法，含 `activation`、`testLine`、`storeProducts` / `storePurchase` / `storeFinish` / `storePending`）。壳不定义接口，只实现接口。
- **桥的版本**只有一个：`scripts/lib/web-check.mjs` 的 `BRIDGE_VERSION`（模拟壳的方法表由
  `test/mock-shell.test.mjs` 对账）。
- **构建入口**：`shells/<platform>/ci/build.*`，输入是仓库根的 `dist/`（`web/` + `manifest.json`
  + `icon.png`；有平台源图覆盖时还有 `icons/`）。本地先跑 `node scripts/build.mjs`。
- **kit 版本**：改 `shells/versions.json`，不需要动 workflow。
