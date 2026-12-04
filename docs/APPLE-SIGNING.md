# Apple App 签名与发布材料准备指南（租户）

Last updated: 2026-12-04

本文面向**租户 / fork 维护者**：如何在 Apple Developer 账户里一次性准备好 Clever VPN 的签名、
profile 和 App Store Connect 材料，并安全地提供给构建流程。

> **最重要的一条：证书只创建一次，之后所有版本、所有 App 复用同一张。**
> 不要每发布一次就新建一张证书。Apple 对证书数量有硬上限，用满后会直接无法继续发布。
> 这不是 Clever VPN 的限制，是 Apple 账号的限制。

## 0. 先分清四样东西

| 东西 | 是什么 | 是否按版本创建 |
|---|---|---|
| **Certificate** | 团队级签名证书（Apple Distribution / Developer ID） | **不**；创建一次，复用 |
| **App ID / Bundle ID** | 一个 App 的唯一标识 | 不；一个 App 一个 |
| **Provisioning Profile** | 把 App ID、证书、设备/能力绑在一起 | 不；能力/证书不变就复用 |
| **App Store Connect API Key** | notarization / 上传用的 API 凭据 | 不；一个团队一把，长期复用 |

证书是**团队级**的，不是 App 级、不是版本级。同一张 Apple Distribution 证书可以签这个团队下的
所有 App；同一个 Developer ID Application 证书也可以签所有 macOS 直发 App。

## 1. 证书类型和数量上限

以下数字来自 Apple 官方帮助/开发者支持；最终以你账号的 Certificates 页面显示为准：

| 证书类型 | Apple Developer Program | Enterprise | 用途 |
|---|---:|---:|---|
| Apple Development | 2 | 2 | 本地开发/真机调试 |
| **Apple Distribution** | **3** | **2** | iOS App Store / TestFlight / Mac App Store |
| Developer ID Application | 5 | 5 | macOS 直发（DMG） |
| Developer ID Installer | 5 | 5 | macOS `.pkg` 安装器（如需要） |
| Mac Installer Distribution | 以 portal 为准 | 以 portal 为准 | Mac App Store `.pkg` |

参考：[Apple 官方 app signing 帮助](https://help.apple.com/xcode/mac/current/#/dev3a05256b8)、
[Developer ID 证书说明](https://developer.apple.com/forums/thread/657993)。

实践建议：

- 一个团队只保留：
  - **1 张 Apple Distribution**（最多 3 张，留余量）；
  - **1 张 Developer ID Application**（最多 5 张，留余量）；
- 不要“每个版本一张”“每个租户一张”“每个 App 一张”；
- 证书快到期时再创建下一张，旧证书在新证书验证通过后再处理；
- 不要把 3 个 Apple Distribution 名额用满；否则下次轮换/新增会失败。

## 2. 发布渠道与材料矩阵

| 渠道 | 证书 | Profile | 其他 |
|---|---|---|---|
| macOS 直发 DMG | Developer ID Application | 主 App + System Extension 两份 Developer ID profile | ASC API Key（公证） |
| macOS App Store `.pkg` | Apple Distribution + Mac Installer Distribution | 主 App + NE 扩展两份 MAS profile | App Store Connect App 记录 |
| iOS App Store / TestFlight | Apple Distribution | 主 App + NE 扩展两份 iOS profile | App Store Connect App 记录 |
| iOS 真机开发/Ad Hoc | Apple Development 或 Development 证书 | Development / Ad Hoc profile + 设备 UDID | 当前脚本只支持 app-store 导出，Ad Hoc 是后续能力 |

macOS 直发和 App Store 是**两套不同的证书/profile**，不能混用：

- Developer ID Application → 直发 DMG；
- Apple Distribution → App Store / TestFlight / MAS。

## 3. Bundle ID 规划

先确定测试/生产包名，再创建 App ID。示例（测试用）：

```text
主 App（iOS/MAS）：com.example.clevervpn.test
macOS 直发：      com.example.clevervpn.test.ex
macOS 系统扩展：  com.example.clevervpn.test.ex.system
iOS NE 扩展：     com.example.clevervpn.test.network-extension
```

规则：

- 直发版和商店版用**不同** Bundle ID，才能同机并存（`app.lock.json` 的 `macos_ex`）；
- iOS/MAS 的 NE 应用扩展是 `<app>.network-extension`；
- macOS 直发的系统扩展是 `<macos_ex>.system`；
- 测试和生产使用不同 Bundle ID，但**可以复用同一张证书**；
- App ID 一旦用于 App Store 上架，不要再改 Bundle ID。

## 4. 租户准备步骤

### 4.1 账号与角色

需要 Apple Developer Program 账号（个人/组织均可）：

- 创建证书：Account Holder 或 Admin；
- 创建 App ID / profile：Admin 或 App Manager（以 portal 权限为准）；
- App Store Connect：Admin/App Manager（上传、TestFlight、App 记录）。

记录：

```text
Team ID（Membership details）: ____________________
账号类型（Individual/Organization/Enterprise）: ____
```

### 4.2 创建 App ID（只做一次）

Apple Developer → Certificates, Identifiers & Profiles → Identifiers → **+**：

1. 选 **App IDs** → **App**；
2. 填 Description 和 Explicit Bundle ID；
3. 勾选真正需要 App ID 开关的能力：
   - **Network Extensions**（iOS/macOS NE）；
   - **System Extension**（macOS 直发）；
   - **App Groups**；
4. 保存。

> **In-App Purchase**：Apple 对显式 App ID **默认启用**，通常不需要也不能单独勾选；portal 里显示为已启用是正常的。
> 内购商品本身在 App Store Connect 配置，不在 App ID 页面。
>
> **Keychain Sharing**：App ID 页面**没有这个开关**。每个 App ID 自动拥有 Keychain Access；
> Xcode 的 Keychain Sharing 只是把 group 写进 `keychain-access-groups` entitlement，
> 不会修改 App ID。本项目的 entitlements 已经包含该键；portal 里找不到是正常的。

为每个 Bundle ID 重复一次（主 App、直发 App、NE 扩展、系统扩展）。**不要每个版本重建 App ID。**

### 4.2.1 主 App、系统扩展、NE 扩展的 App ID

**每个 Bundle ID 都要单独创建 App ID，不能用主 App ID 代替扩展。**
扩展 Bundle ID 必须以主 App 的 Bundle ID 为前缀。

macOS 直发（DMG）：

| 组件 | Bundle ID 示例 | App ID 能力 | 独立 profile |
|---|---|---|---|
| 主 App | `com.example.clevervpn.test.ex` | **System Extension**、App Groups | 一份 Developer ID profile |
| 系统扩展 | `com.example.clevervpn.test.ex.system` | **Network Extensions**、App Groups | 一份 Developer ID profile |

- 主 App 的 `com.apple.developer.system-extension.install` 来自 **System Extension** capability；
- 系统扩展的 `packet-tunnel-provider-systemextension` 来自 **Network Extensions** capability；
- Keychain 不需要 portal 开关；App ID 自动有 Keychain Access；
- 两个 App ID 使用**同一个 App Group**（`<TEAMID>.group.<macos_ex>`）。

iOS / Mac App Store（NE 应用扩展）：

| 组件 | Bundle ID 示例 | App ID 能力 | 独立 profile |
|---|---|---|---|
| 主 App | `com.example.clevervpn.test` | App Groups、IAP（默认） | 一份 iOS/MAS profile |
| NE 应用扩展 | `com.example.clevervpn.test.network-extension` | **Network Extensions**、App Groups | 一份 iOS/MAS profile |

系统扩展只用于 macOS 直发；iOS/MAS 用的是 NE 应用扩展，不要创建 system extension。

### 4.3 创建证书（只做一次）

> 如果团队里已经有有效的 Apple Distribution / Developer ID Application 证书，
> **直接导出它的 `.p12` 复用，不要新建。**

没有有效证书时：

1. 在 Mac 的 **Keychain Access** → Certificate Assistant → **Request a Certificate From a
   Certificate Authority**，生成 CSR；
2. Apple Developer → Certificates → **+**；
3. 选择类型：
   - macOS 直发：**Developer ID Application**；
   - iOS/MAS：**Apple Distribution**；
   - macOS `.pkg`：另需 **Mac Installer Distribution**（可放在同一个 `.p12` 里）；
4. 上传 CSR，下载 `.cer`，双击安装到 Keychain；
5. 确认证书**带私钥**（Keychain 里展开能看到私钥）；
6. 右键导出 `.p12`，设置一个强密码；
7. **备份 `.p12` 和密码**到团队密码库；不要只留在一台 Mac 上。

证书创建后：

- 所有后续版本都用它；
- 只有到期、私钥丢失/泄露、或需要轮换时才创建下一张；
- 不要为了“新版本”创建新证书。

### 4.4 创建 Provisioning Profile（每个 Bundle ID 一份，复用）

Apple Developer → Profiles → **+**：

| 渠道 | Profile 类型 | 绑定 |
|---|---|---|
| macOS 直发主 App | Developer ID | `bundle_id.macos_ex` + Developer ID 证书 |
| macOS 直发系统扩展 | Developer ID | `<macos_ex>.system` + 同一证书 |
| macOS MAS 主 App | Mac App Store | `bundle_id.macos` + Apple Distribution |
| macOS MAS 扩展 | Mac App Store | `<macos>.network-extension` + Apple Distribution |
| iOS 主 App | iOS App Store | `bundle_id.ios` + Apple Distribution |
| iOS 扩展 | iOS App Store | `<ios>.network-extension` + Apple Distribution |
| iOS 真机调试 | iOS Development / Ad Hoc | 对应 App ID + 证书 + 设备 UDID |

- 能力必须和 App ID 勾选的一致；
- 下载 `.provisionprofile`（macOS）或 `.mobileprovision`（iOS）；
- **不要每次发布重新生成 profile**；证书/能力/设备不变就一直用；
- 证书轮换或能力变化后，才重新生成 profile。

### 4.5 创建 App Store Connect API Key（只做一次）

App Store Connect → Users and Access → Integrations → **App Store Connect API**：

1. 生成一个 Key；
2. 角色选择：
   - **必须是 Team API Key**；Individual Key 不能用于 notarytool；
   - 推荐：**App Manager** 一把，覆盖 notarization + 上传/TestFlight；
   - 最小权限：notarization 用 **Developer**，上传/TestFlight 用 **App Manager**，两把分开；
   - **不需要 Admin**；Admin 权限过大；
   - 当前 CI 只做 notarization 时，Developer 角色已足够；考虑后续 iOS/TestFlight，建议直接用 App Manager；
3. 记录 **Key ID** 和 **Issuer ID**；
4. 下载 `.p8`（**只能下载一次**），放入密码库；
5. 不要每发布一次新建 Key；一把 Key 可以长期用于 notarization/上传。

### 4.6 记录交付值

```text
Team ID:
Apple Distribution 证书序列号/到期日:
Developer ID Application 证书序列号/到期日:
Bundle IDs:
  macOS:
  macOS 直发:
  iOS:
  NE 扩展:
  System Extension:
Profiles:
  macOS 主 App:
  macOS 系统扩展:
  iOS 主 App:
  iOS 扩展:
ASC Key ID:
ASC Issuer ID:
```

### 4.5.1 角色怎么选

| 用途 | 最低角色 | 说明 |
|---|---|---|
| notarization（notarytool） | **Developer** | 必须是 Team Key；Individual Key 不支持 |
| 上传 / TestFlight | **App Manager** | 能上传、管理 TestFlight；Admin 不是必需 |
| 两者都做 | **App Manager** | 推荐一把 Key，减少轮换 |

- `App Manager` 权限覆盖上传和 TestFlight，也满足 notarization；
- `Developer` 可以 notarize，但不能完整管理 TestFlight；
- `Admin` 只在你确实需要管理用户/密钥时使用，不用于日常构建；
- API Key 不占证书名额，不要每次发布新建；一把 Key 长期复用。

## 5. 对应到 GitHub Secrets

把材料交给构建流程时，使用以下名字（不要改）：

### macOS 直发

```text
APPLE_TEAM_ID
APPLE_CERT_P12_BASE64
APPLE_CERT_PASSWORD
APPLE_PROFILE_APP_BASE64
APPLE_PROFILE_SYSEXT_BASE64
APPLE_ASC_KEY_ID
APPLE_ASC_ISSUER_ID
APPLE_ASC_KEY_P8_BASE64
```

### iOS / Mac App Store

```text
APPLE_DIST_CERT_P12_BASE64
APPLE_DIST_CERT_PASSWORD
APPLE_IOS_PROFILE_APP_BASE64
APPLE_IOS_PROFILE_EXT_BASE64
APPLE_MAS_PROFILE_APP_BASE64
APPLE_MAS_PROFILE_EXT_BASE64
```

`APPLE_TEAM_ID`、ASC Key ID/Issuer 两个渠道共用。

编码方式（macOS）：

```bash
base64 -i certificate.p12 | tr -d '\n' > certificate.p12.b64
base64 -i app.provisionprofile | tr -d '\n' > app.provisionprofile.b64
base64 -i AuthKey_XXXX.p8 | tr -d '\n' > AuthKey.p8.b64
```

- `.p12` 密码单独作为 `APPLE_*_PASSWORD`；
- 私钥/密码不要提交到仓库，不要放进 issue/聊天记录；
- 用 Studio 的签名材料入口或 fork 的 Secrets 写入。

## 6. CI 如何使用这些材料

当前 Apple 构建脚本只做：

1. 把 `*.p12` 导入临时 Keychain；
2. 把 profile 安装到临时目录；
3. 用固定证书/profile 签名、导出、公证。

CI **不会**：

- 调用 Apple API 创建新证书；
- 调用 `xcodebuild -allowProvisioningUpdates` 自动创建证书/profile；
- 按版本/租户生成新证书。

所以只要 Secrets 里的证书不变，每次发布都复用同一张证书，不会消耗 Apple 的证书名额。

## 7. 复用、轮换与限额恢复

### 正常发布

- 不创建证书、不创建 profile、不创建 API Key；
- 只打 tag、构建、上传。

### 证书到期

1. 提前创建下一张证书（只一张）；
2. 导出 `.p12`，更新 Secrets；
3. 用新证书重建/更新 profile（旧 profile 绑旧证书）；
4. 验证新包；
5. 再处理旧证书；不要在未验证前吊销旧证书。

### 已经到达证书上限

1. 先打开 Apple Developer → Certificates，列出所有证书；
2. 导出仍然有效的证书 `.p12` 复用，不要新建；
3. 只吊销**确认没被任何 profile/线上包使用**的重复/过期证书；
4. 吊销证书会让依赖它的 profile 失效；先准备替代证书/profile，再吊销；
5. 不要为了“清理”而删掉正在使用的证书。

### 证书泄露/私钥丢失

- 立即在 Apple Developer 吊销该证书；
- 创建替代证书（如果名额允许）；
- 重新生成所有依赖它的 profile；
- 重新发布受影响的 App；
- 记录事件并轮换 API Key（如怀疑泄露）。

## 8. 本地验证

```bash
# 证书是否在 keychain、是否带私钥
security find-identity -v -p codesigning

# profile 内容/绑定
security cms -D -i app.provisionprofile | plutil -p -

# 签名/公证检查
codesign -dvvv /path/to/App.app
spctl -a -vv /path/to/App.app
xcrun notarytool history --key AuthKey_XXXX.p8 --key-id <KEY_ID> --issuer <ISSUER_ID>

# p12 是否能被导入
security import certificate.p12 -k /tmp/test.keychain -P '<password>' -T /usr/bin/codesign
```

## 9. 发布流程中的位置

- 基库 `template-build`：只做 unsigned 构建验证，不需要这些材料；
- 测试 fork：用**测试证书**做功能验收；
- 租户 fork：用本文材料做正式 `app-release`。

测试证书和生产证书可以是同一张（推荐复用），但测试 Bundle ID 要与生产分开；不要为了测试再建一张证书。

## 10. 常见错误

| 错误 | 原因 | 处理 |
|---|---|---|
| `Maximum number of certificates generated` | 同类证书创建太多 | 复用已有证书；先清理确认无用的重复/过期证书 |
| `No signing certificate found` | `.p12` 没带私钥 | 从创建 CSR 的 Mac 重新导出，必须包含私钥 |
| `Provisioning profile doesn't match` | Bundle ID/证书/能力不一致 | 检查 App ID、profile、证书三者 |
| App ID 页面找不到 Keychain Sharing | 它本来就不是 App ID 开关 | 不需要找；Keychain groups 在 entitlements 里，App ID 自动有 Keychain Access |
| In-App Purchase 显示已启用/不可点 | 显式 App ID 默认启用 IAP | 正常；内购商品去 App Store Connect 配 |
| `Certificate not trusted` | 缺 Apple WWDR/中间证书 | 安装 Apple 中间证书后重试 |
| 新版本突然不能签名 | 旧证书被吊销/过期 | 先恢复/替换证书，再重建 profile |
| CI 自动创建证书 | 用了自动签名/`-allowProvisioningUpdates` | 改用固定 p12 + profile；CI 禁止自动签名 |

## 11. 租户自检清单

- [ ] Team ID 已记录；
- [ ] 所有 Bundle ID/App ID 已创建（主 App、系统扩展/NE 扩展各自独立 App ID）；Network Extensions / System Extension / App Groups 已启用；
- [ ] 没有在 App ID 页面找 Keychain Sharing（它不在那里；entitlements 已带）；
- [ ] In-App Purchase 默认启用属正常，内购商品已在 App Store Connect 配好；
- [ ] Apple Distribution 证书只有 1 张（最多 3）；
- [ ] Developer ID Application 证书只有 1 张（最多 5）；
- [ ] `.p12` 带私钥，密码已备份；
- [ ] 每个 Bundle ID 的 profile 已创建并下载；
- [ ] ASC API Key 已创建，`.p8` 已备份；
- [ ] 所有材料已按 §5 写入 Secrets；
- [ ] 没有把证书/密码提交进仓库；
- [ ] 下一次发布**不创建任何新证书**。

## 12. 统一要求：测试 fork 和 CI 一律手动签名

本仓所有需要签名的自动化构建，包括**测试 fork**、租户 `app-release`、以及任何 CI 出包，
统一使用**手动签名**。不使用“自动签名/自动创建证书”作为 CI 方案。

### 硬性要求

1. CI 必须使用固定的 `.p12` + 固定的 provisioning profile，来自 Secrets 或受控的签名材料目录；
2. 构建时设置 `CODE_SIGN_STYLE=Manual`，显式指定 `DEVELOPMENT_TEAM`、证书和 profile；
3. 禁止在 CI 使用：
   - `-allowProvisioningUpdates`
   - `-allowProvisioningDeviceRegistration`
   - Xcode “Automatically manage signing”
4. CI 不得调用 Apple API 创建证书或 profile；
5. 测试 fork 必须使用测试 Bundle ID + 测试证书/profile，但仍然是**手动签名**；
6. 证书/Profile/API Key 只创建一次并复用；发布多少次都不新建证书。

### 为什么不用自动签名

- 自动签名会修改 Apple Developer 账户，可能在 CI 没有证书时**自动创建新证书**；
- 并发/重试/多分支会重复创建，Apple Distribution 只有 3 个名额，很快用满；
- 构建结果依赖账户当前状态，不可复现；
- 与“证书只创建一次、所有版本复用”的规则冲突。

### 本地 Xcode

本地 Xcode 可以使用自动签名做日常调试，但：

- 不能把本地自动签名产物当作 CI/测试 fork 的签名结果；
- 不得为了调试新建 Apple Distribution/Developer ID 证书；
- 调试用开发证书也要尽量复用；
- 如果把本地工程配置带进 CI，必须在 CI 命令里强制覆盖为手动签名。

### 手动签名的最低检查

```bash
# 证书存在且带私钥
security find-identity -v -p codesigning

# 构建命令必须显式手动签名（示例）
xcodebuild ... \
  CODE_SIGN_STYLE=Manual \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" \
  CODE_SIGN_IDENTITY="Developer ID Application" \
  PROVISIONING_PROFILE_SPECIFIER="<profile name>"

# 不要出现
# -allowProvisioningUpdates
# -allowProvisioningDeviceRegistration
```

**结论：自动签名只允许本地开发使用；测试 fork 和正式发布一律手动签名。**
