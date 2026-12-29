# App 测试、验收与发布规范

Last updated: 2026-12-04

本文是 `clever-vpn-app` 的测试/验收/发布操作规范。跨仓契约（`app.lock.json`、发布参数、tag）
仍以内部契约（不随本仓发布）为准；本文只描述本仓怎么执行。

## 0. 三条通道

| 通道 | 谁用 | 签名 | 产物 | 能验证什么 |
|---|---|---|---|---|
| 基库构建验证 | 上游维护者 / PR | 无 | Actions artifacts 或本地文件 | 编译、打包、web、脚本、配置 |
| 测试 fork 功能验收 | 维护者 / 测试租户 | 测试证书 | DMG / IPA / APK / MSI | 安装、启动、登录、连接、系统扩展 |
| 租户 fork 发布 | 真实租户 | 租户生产证书 | `vX.Y.Z` tag + Release | 正式分发 |

三条通道**不能互相替代**：

- 基库的 unsigned Apple 包只能证明“能编译/打包”，**不能证明能安装、能连接**；
- macOS 的 Network Extension / 系统扩展、iOS 的安装都需要有效签名和 profile；
- 功能验收必须走签名通道（测试 fork 或本地签名构建）。

## 1. 基库构建验证

触发：

- PR / main：`template-validate`（validate / web-contract / web-smoke / path-whitelist）；
- 租户 build 分支：`app-validate`（validate / web-contract / path-whitelist；视觉/功能冒烟由租户自测）；
- 本地或手动 shell dispatch：出临时 artifacts，**不建 tag、不建 Release**。

本地：

```bash
npm ci
node scripts/build.mjs
node scripts/build.mjs --check
node scripts/check-web.mjs
node --test "test/*.test.mjs"
npx playwright test
```

### 检查报告

四个检查都会写统一的 `check-report.json`（格式见内部 `app-check-report` 契约），
job **失败时**，`app-validate` 才以 `check-report-<job>` 上传小 artifact；成功不产生。studio 发布失败时
优先读它展示具体 `文件:行`，报告缺失/坏掉时才回退 workflow 日志尾。本地可以手动生成：

```bash
node scripts/build.mjs --check --report /tmp/check-report.json
node scripts/check-web.mjs --report /tmp/check-report.json
node scripts/smoke-report.mjs playwright-report.json /tmp/check-report.json
```

Apple 本地构建（unsigned）：

```bash
node scripts/build.mjs
bash shells/apple/ci/build.sh macos
bash shells/apple/ci/build.sh macos-store
bash shells/apple/ci/build.sh ios
```

- 没有证书时：macOS 出 unsigned DMG，macOS MAS / iOS 只做 unsigned archive；
- 这些产物只用于构建验证，**不用于功能验收**；
- 注意：Windows shell 的 manual dispatch 目前仍保留 `v0.0.0-dev` 预发布 job，属于待退役的过渡行为；不要把它当作正式规范；
- 需要登录/连接测试时，使用测试 fork 或本地签名构建。

## 2. 测试 fork 功能验收

目标：用与真实租户相同的 build commit / app.lock / workflow 结构，但使用**测试证书**和测试包名。

准备：

1. 从基库 fork 一个测试仓，打开 Actions；
2. 配置测试 Apple Developer 账号的证书/profile/ASC API Key（见 §4）；
3. 测试 bundle id 使用独立值（不要用真实租户的包名）；
4. 在测试 fork 中构造 `studio/app` + `studio/build/*` + 完整 `app.lock.json`
   （可由后续的 `tenant-rehearsal` 脚本自动完成）；
5. 跑 `app-validate`，再跑 `app-release`（dry-run 或正式 `vX.Y.Z`）；
6. 测试 fork 同样使用**手动签名**（固定测试证书/profile），不使用自动签名。

验收内容：

- macOS：签名 + 公证的 DMG 可安装，系统扩展可加载，能登录/连接；
- iOS：`app-release` 的 `channel=store` 导出并上传 TestFlight；测试 fork 已验证真机安装/登录/连接；开发/Ad Hoc 导出是后续模式；
- Android：debug APK 可安装，能登录/连接；
- Windows：MSI/MSIX 可安装，UAC 服务安装、登录、连接。

> 测试 fork 的 tag/Release 只属于测试仓，不能回写到基库，也不能作为正式发布。

## 3. 租户 fork 发布

- 只走 `studio/build/*` 分支；
- `app.lock.json` 必须由 Studio 写成完整机器面（`template.sha`、bundle_id、crm）；
- `app-validate` 四道检查通过后，`app-release` 创建 `vX.Y.Z` tag + Release；
- 基库不创建 `vX.Y.Z`，只创建 `template-vX.Y.Z`；
- 签名材料属于租户 fork，不进基库。

## 4. Apple 签名与功能验收

租户如何在 Apple Developer 账户里创建 App ID、证书、Profile、ASC API Key，见
[`APPLE-SIGNING.md`](APPLE-SIGNING.md)。**证书只创建一次，所有版本复用；不要每次发布新建证书。**

| 渠道 | 需要的材料 | 用途 |
|---|---|---|
| macOS 直发 | `APPLE_CERT_P12_BASE64` / `APPLE_CERT_PASSWORD`、`APPLE_PROFILE_APP_BASE64`、`APPLE_PROFILE_SYSEXT_BASE64`、`APPLE_TEAM_ID` | Developer ID 签名 |
| macOS 公证 | `APPLE_ASC_KEY_ID` / `APPLE_ASC_ISSUER_ID` / `APPLE_ASC_KEY_P8_BASE64` | notarytool |
| iOS | `APPLE_DIST_CERT_P12_BASE64` / `APPLE_DIST_CERT_PASSWORD`、`APPLE_IOS_PROFILE_APP_BASE64`、`APPLE_IOS_PROFILE_EXT_BASE64`、`APPLE_TEAM_ID` | 签名/导出 IPA |
| Mac App Store | `APPLE_DIST_CERT_*`、`APPLE_MAS_PROFILE_APP_BASE64`、`APPLE_MAS_PROFILE_EXT_BASE64` | 导出 `.pkg` |

关键事实：

- 当前 `notarytool` 使用 **App Store Connect API Key**，不需要 Apple ID 密码或 App 专用密码；
- 真正需要保管的密码是 **p12 导出密码**；
- 证书、profile、bundle id、team id 必须互相对应；测试包名必须与测试 profile 对应；
- iOS 的开发/Ad Hoc 导出与商店导出是两种不同 profile，不能混用；
- `build-ios.sh` 只实现 `app-store-connect` 导出；开发/Ad Hoc 模式是后续工作；
- `app-release` 的 `channel=store` 负责上传 iOS `.ipa` / macOS `.pkg`；`dry_run=true` 时不创建 GitHub Release。ASC App 记录和审核仍需人工。
- 未签名的 macOS 包不能完整加载系统扩展，未签名的 iOS archive 不能安装。

凭据存放：

| 场景 | 位置 |
|---|---|
| 基库 | 默认无；只允许维护者的测试账号，放在受保护的环境 |
| 测试 fork | fork 的 GitHub Secrets |
| 租户 fork | 租户 fork 的 GitHub Secrets，由 Studio 写入 |
| 本地 Mac | login Keychain + 本地 `.env`（gitignore） |

不要把任何证书、密码、profile、ASC 私钥提交进仓库。

## 5. 本地真实 CRM 调试

基库的 `app.lock.json` 是 seed（CRM 为空）。当前需要真实登录/购买时，只能用**不提交的本地修改**或测试 fork：

- 如果临时改 `app.lock.json`，测试完必须还原，不能提交；
- 正式的本地 lock 覆盖（`APP_LOCK` / `app.lock.local.json`）是后续规划，尚未实现；
- 本地包名必须与本地签名证书/profile 对应；
- 任何情况下都不能把真实 CRM 配置写进基库的 `app.lock.json`。

## 6. 目录归属

`shells/` 下平台内容按平台归档：

```
shells/
  apple/
    core/Core/       共享 SwiftPM 包（bridge 分发器 / 类型 / manifest）
    shared/          Apple 公共 Swift（bridge shim / scheme handler / kit 适配）
    ...              Xcode 工程与 ci
  windows/
  android/
  mock/              Studio 预览 + web-smoke 共用（非 Apple）
  versions.json      kit 版本矩阵
```

`core`、`shared` 只服务 macOS/iOS，不再放在 `shells/` 根目录。

## 7. 当前流程与后续

已实现：

- `template-validate`、`template-release`；
- `app-validate`、`app-release`；
- 各 `_shell-*` 手动构建（Windows 的 `v0.0.0-dev` 预发布待退役；其它只出 artifacts）。

后续（见对应 Issue/worklog）：

- `template-build`：基库统一的 build-only 构建入口；
- `tenant-rehearsal`：测试 fork 的 Studio 仿真 + 功能验收；
- `APP_LOCK` / `app.lock.local.json`：本地真实 CRM 调试；
- iOS 开发/Ad Hoc 导出模式；
- Studio 写入租户签名 Secrets。

## 8. 验收 DoD

- 基库：`build.mjs --check`、`npm test`、`check-web`、Apple unsigned 构建全部通过；
- 测试 fork：签名产物可安装，登录/连接通过；
- 租户：tag 指向 build commit，Release assets 来自本次构建；
- 仓库中没有证书/密码/local lock；
- 文档与实际 workflow 一致；新增/改名 workflow 时同步本文。

## 9. 本次本地验证记录

验证环境：macOS，Xcode 26.6，Swift 6.3.3；`xcodegen` 使用临时二进制。

- `node scripts/build.mjs`：通过；
- `npm test`：通过（0 failed）；
- `swift test --disable-sandbox --package-path shells/apple/core/Core`：13 tests，0 failed；
- `bash shells/apple/ci/build.sh macos`：unsigned DMG 构建成功；
- `actionlint .github/workflows/*.yml`：未通过，报既有 `_shell-windows.yml` 的 SC2046（本次未改 workflow，另行清理）。

注意：这次只是 unsigned 构建验证，不能替代 Apple 功能验收。
