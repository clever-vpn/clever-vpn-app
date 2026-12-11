# Apple 签名与发布材料准备

按顺序执行。完成后把 §7 的 Secrets 写入 fork。

## 0. 必须遵守

1. 同一团队同类证书只保留一张，所有版本复用。
2. 每个 Bundle ID 单独创建 App ID 和 profile。
3. 测试 fork、CI、正式发布全部使用**手动签名**；禁止自动签名。
4. 不要每次发布新建证书、profile 或 API Key。

## 1. 记录 Team ID

Apple Developer → Membership details → Team ID：

```text
TEAM_ID=________________
```

## 2. 创建 App ID

Apple Developer → Certificates, Identifiers & Profiles → Identifiers → **+** → App IDs → App。

### 2.1 macOS 直发

| 组件 | Bundle ID | App ID 能力 | Profile |
|---|---|---|---|
| 主 App | `<macos_ex>.standalone` | **System Extension**、**Network Extensions**、App Groups | 1 份 Developer ID |
| 系统扩展 | `<macos_ex>.system` | **Network Extensions**、App Groups | 1 份 Developer ID |

- 主 App 和系统扩展分别创建 App ID。
- 主 App entitlement 是 `packet-tunnel-provider-systemextension`，主 App profile 必须包含 Network Extensions。
- 系统扩展 Bundle ID 必须以主 App Bundle ID 为前缀。
- 两个 App ID 使用同一个 App Group：`<TEAMID>.group.<macos_ex>`。
- App Group / BasePackageIdentifier 用 `<macos_ex>`，不带 `.standalone`。

### 2.2 iOS / Mac App Store

| 组件 | Bundle ID | App ID 能力 | Profile |
|---|---|---|---|
| 主 App | `<ios>` / `<macos>` | App Groups | 1 份 iOS/MAS |
| NE 应用扩展 | `<ios>.network-extension` / `<macos>.network-extension` | **Network Extensions**、App Groups | 1 份 iOS/MAS |

- iOS/MAS 使用 NE 应用扩展，不创建 `.system`。
- 主 App 和扩展分别创建 App ID。

### 2.3 无需操作的能力

- **In-App Purchase**：显式 App ID 默认启用，不需要操作。
- **Keychain Sharing**：App ID 页面没有此开关；entitlements 已包含，不需要操作。

## 2.4 App 内购买项目

商店支付用 **一次性商品**（与 CRM 的一次性模型一致，不做自动续订/Restore）：

1. App Store Connect → 你的 App → App 内购买项目 → **+** → 创建一次性/非续期商品；
2. 商品 ID 建议反向域名（如 `vpn.period.100g.month`），创建后**不能改名**；
3. 设置价格，确认状态可购买（Ready to Submit 后随版本提交）；
4. 把这个 ID 原样填到 CRM 套餐的 `store_product_id.apple`；
5. 同一套餐的 Google Play 商品在 Play Console → Monetize → In-app products 创建，ID 填 `.google`。

- App 内购买能力对显式 App ID 默认启用，不需要在 App ID 页面额外勾选。
- 商店价由 App Store Connect 决定；App 只展示 StoreKit 返回的本地化价格，不拿 CRM Plan 价替换。
- 网页收银台在 App Store 版本不可出现；审核会检查数字商品是否走 IAP。

## 3. 创建证书（每类只创建一张）

已有有效证书时，直接导出复用，不创建新证书。

1. Keychain Access → Certificate Assistant → Request a Certificate From a Certificate Authority，生成 CSR。
2. Apple Developer → Certificates → **+**，选择：
   - macOS 直发：**Developer ID Application**
   - iOS / Mac App Store：**Apple Distribution**
   - 需要 `.pkg`：同一 `.p12` 里同时包含 **Mac Installer Distribution**
3. 上传 CSR，下载 `.cer`，双击安装。
4. 确认证书带私钥。
5. 右键导出 `.p12`，设置密码。
6. 备份 `.p12` 和密码。

证书上限：

| 类型 | 上限 |
|---|---:|
| Apple Development | 2 |
| Apple Distribution | 3 |
| Developer ID Application | 5 |
| Developer ID Installer | 5 |

不要用满名额；同类证书保留一张即可。

## 4. 创建 Provisioning Profile

Apple Developer → Profiles → **+**，按表创建并下载：

| 渠道 | Profile 类型 | 绑定 |
|---|---|---|
| macOS 直发主 App | Developer ID | `<macos_ex>.standalone` + Developer ID 证书 |
| macOS 直发系统扩展 | Developer ID | `<macos_ex>.system` + 同一证书 |
| macOS MAS 主 App | Mac App Store | `<macos>` + Apple Distribution |
| macOS MAS 扩展 | Mac App Store | `<macos>.network-extension` + Apple Distribution |
| iOS 主 App | iOS App Store | `<ios>` + Apple Distribution |
| iOS 扩展 | iOS App Store | `<ios>.network-extension` + Apple Distribution |

- 能力与 App ID 保持一致。
- 下载 `.provisionprofile` / `.mobileprovision`。
- 证书、能力、设备不变时，不重新生成 profile。

### 4.1 包名 ↔ profile 自检（验证阶段 + archive 前）

包名（`app.lock.json` → `bundle_id.ios`，来自发布设置）和 profile（repo secret）是
**两份独立配置**，没有联动：包名一换，`App Group` 也跟着变成 `group.<新包名>`，而
Xcode 要到 `archive` 阶段才连报三行英文（App ID / App Group / entitlements），看着像“偶发失败”。

**口径：以描述文件为准。** 不一致就是错，不做自动改包名：

1. **验证阶段**（`app-validate` 的 `validate` job，必过检查）——`ci/check-ios-profile-secrets.sh`
   把 `APPLE_IOS_PROFILE_APP_BASE64` / `APPLE_IOS_PROFILE_EXT_BASE64` 用 openssl 解出 CMS，
   再调 `ci/check-ios-profile.py` 对比 `bundle_id.ios`。不一致直接让「验证」失败：
   提示改成描述文件里的包名（或换一份匹配的描述文件），不必等到构建。
   没有 Apple profile secret 的仓库（基库/纯 Android）自动跳过。
2. **archive 之前**（`build-ios.sh`）——同一份 `check-ios-profile.py` 再兜一次底。

不一致时的输出（示意）：

```text
✗ 描述文件与包名不一致（包名来自 app.lock.json → bundle_id.ios = win.cleverpanel.bolinwu）：
  · 主 App profile「clever-vpn-app ios wubolin test」的 application-identifier = MK7X98FMYX.com.wubolin.clevervpn.test，期望 MK7X98FMYX.win.cleverpanel.bolinwu
  · 主 App profile「…」不含 App Group group.win.cleverpanel.bolinwu

  描述文件是签名真相（以它为准）。去「发布设置 → 基础信息」确认包名：
    · 把包名改成描述文件里的 com.wubolin.clevervpn.test
    · 或者上传一份与当前包名匹配的描述文件，然后重新发布
```

> 自检只解读 profile，不联网、不改工程；构建侧在 `SIGNED=0`（无签名材料）时跳过。

## 5. 创建 App Store Connect API Key

App Store Connect → Users and Access → Integrations → App Store Connect API。

1. 创建 **Team API Key**。
2. 角色选择 **App Manager**。
3. 记录 **Key ID**、**Issuer ID**。
4. 下载 `.p8`，备份。

```text
ASC_KEY_ID=________________
ASC_ISSUER_ID=________________
```

## 6. 本地验证

```bash
security find-identity -v -p codesigning
security cms -D -i app.provisionprofile | plutil -p -
codesign -dvvv /path/to/App.app
spctl -a -vv /path/to/App.app
```

## 7. 写入 Secrets

### macOS 直发

Variables：

```text
APPLE_TEAM_ID
APPLE_ASC_KEY_ID
APPLE_ASC_ISSUER_ID
```

Secrets：

```text
APPLE_CERT_P12_BASE64
APPLE_CERT_PASSWORD
APPLE_PROFILE_APP_BASE64
APPLE_PROFILE_SYSEXT_BASE64
APPLE_ASC_KEY_P8_BASE64
```

### iOS / Mac App Store

Variables：

```text
APPLE_TEAM_ID
APPLE_ASC_KEY_ID
APPLE_ASC_ISSUER_ID
```

Secrets：

```text
APPLE_DIST_CERT_P12_BASE64
APPLE_DIST_CERT_PASSWORD
APPLE_IOS_PROFILE_APP_BASE64
APPLE_IOS_PROFILE_EXT_BASE64
APPLE_MAS_PROFILE_APP_BASE64
APPLE_MAS_PROFILE_EXT_BASE64
APPLE_ASC_KEY_P8_BASE64
```

### 编码

```bash
base64 -i certificate.p12 | tr -d '\n' > certificate.p12.b64
base64 -i app.provisionprofile | tr -d '\n' > app.provisionprofile.b64
base64 -i AuthKey_XXXX.p8 | tr -d '\n' > AuthKey.p8.b64
```

- `.p12` 密码单独写入 `APPLE_*_PASSWORD`。
- 证书、密码、profile、`.p8` 不提交进仓库。

## 8. 发布

1. 用固定证书和 profile 构建。
2. 构建命令设置 `CODE_SIGN_STYLE=Manual`。
3. 禁止使用 `-allowProvisioningUpdates`、`-allowProvisioningDeviceRegistration`。
4. 每次发布只打 tag、构建、上传；不创建新证书、profile、API Key。

## 9. TestFlight 上传

iOS 和 macOS 的 TestFlight 上传走 `app-release` 的 `channel=store`：

- iOS：`altool --upload-app -f <ipa> -t ios` 上传 `.ipa`；
- macOS：`altool --upload-app -f <pkg> -t macos` 上传 MAS `.pkg`；
- 认证使用 App Store Connect API Key（App Manager），与公证共用；
- 需要先在 App Store Connect 为对应 bundle id 建 App 记录；
- `tag` 是短版本号，build number 用 run number + attempt 生成，同一版本不能重复上传；
- 上传成功只代表进入 TestFlight 处理，**提交审核仍需人工**。

前置材料：

| 平台 | 签名材料 |
|---|---|
| iOS | `APPLE_DIST_CERT_*` + iOS app / `.network-extension` profiles |
| macOS MAS | `APPLE_DIST_CERT_*` + MAS app / `.network-extension` profiles |
| 上传 | `APPLE_ASC_KEY_ID` / `APPLE_ASC_ISSUER_ID`（Variables）+ `APPLE_ASC_KEY_P8_BASE64`（Secret） |

iOS/MAS 的主 App ID 除了 App Groups/Keychain 外，还要启用 **Network Extensions（Packet Tunnel）**；
App Store 会校验主 App bundle 的 `com.apple.developer.networking.networkextension`。

常见失败（已踩过）：

| 现象 | 根因/修法 |
|---|---|
| `Provisioning profile ... does not match the bundle ID` / `doesn't support the ... App Group` | 包名与 profile 不一致，不是偶发：先看 `check-ios-profile.py` 的自检输出——要么给新包名建 App ID + App Group 并重做 profile，要么把 `bundle_id.ios`（含 studio 草稿）改回 profile 的包名 |
| `iOS 18.5 SDK` 被拒绝 | Apple runner 必须用 Xcode 26；workflow 用 `macos-26` |
| `Missing Entitlement ... networkextension` | 主 App ID 也要开 Network Extensions（Packet Tunnel），并重新生成主 App profile |
| exportArchive 说 profile 不含 Installer 证书 | ExportOptions 显式写 `signingCertificate` / `installerSigningCertificate` |
| `altool` 不识别 `--api-key` | 用 `--apiKey` / `--apiIssuer` |
| `altool --upload-package` 缺 metadata | 用 `--upload-app -f <pkg> -t macos` / `-t ios` |
| `Missing asset catalog` | 构建时生成 `Assets.xcassets/AppIcon`，确保包内有 `Assets.car` |
| 启动 dyld 找不到 `CleverVpnKit` | 主 App 用 `@executable_path/../Frameworks`；macOS appex 用 `@executable_path/../../../../Frameworks` |
| 上传成功但 App Store 不显示 build | 先在 App Store Connect 建对应 App 记录；用 `altool --build-status --delivery-id ...` 查处理错误 |

## 10. 禁止事项

- 不使用 Admin API Key。
- 不使用 Individual API Key。
- 不使用自动签名。
- 不按版本、按分支、按租户新建证书。
- 不在 App ID 页面查找 Keychain Sharing。
