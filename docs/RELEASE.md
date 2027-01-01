# 发布（出包）

Last updated: 2026-12-01

> 唯一路径是 **GitHub Actions → `app-release` → Run workflow**（只接受 `studio/build/*`）。
> studio 发布时用 `targets` 输入（平台×渠道），并允许**部分成功**与**补发**；见 §4.2。
> 本地 `node scripts/build.mjs` 只用于预览与排障，产出的包不算发布。
> 品牌配置见 [`TENANT-GUIDE.md`](TENANT-GUIDE.md)，壳与 UI 的接口见 [`BRIDGE.md`](BRIDGE.md)，
> 壳的目录与构建入口见 [`../shells/README.md`](../shells/README.md)；
> 测试/验收分层（基库 unsigned 只做构建、Apple 功能验收走签名测试通道）见 [`TESTING.md`](TESTING.md)。

## Release 渠道状态文件

`app-release` 的收尾 `release` job 会为**本次选中的每个渠道**写一个固定名字的状态文件：

```
channel-<platform>-<channel>.json     // 如 channel-ios-store.json
```

- 与真实产物一起上传到 Release；`--clobber` 覆盖同名文件，不产生 run/attempt 历史文件。
- 未选中的渠道不写、也不删；补发 Android 不会动 Windows 之前的文件。
- `outcome`：
  - `built`：直发包已生成；
  - `manual`：商店包已生成，待手工上传；
  - `uploaded`：自动上传成功（Apple / iOS 可以没有 `.pkg`/`.ipa` 资产）；
  - `failed`：这次没成功。
- 状态文件是 Release 的“渠道台账”：查 assets 就能知道每个平台/渠道的最新状态；真实产物仍在 assets 里。
- 每个渠道 job 只产出自己的 artifact，收尾 job 单写状态文件；没有多 job 抢同一个文件的问题。

## 0. 两种 tag

| tag | 谁创建 | 含义 |
|---|---|---|
| `template-vX.Y.Z` | 上游 `template-release` | 模板版本；fork 会继承，租户发布**忽略** |
| `vX.Y.Z` | `app-release` | 租户发布；指向 build commit，Release assets 挂这里 |

`app-release` 只接受 `studio/build/*` 分支；tag 只能指向该 build commit，已存在且指向别的 commit 时直接失败，不会移动发布 tag。

`template-v*` 发布同时会由工作流构建 design-kit 并发布到 R2；只发布平台版本，不发布租户 `v*`。内容、R2 布局和 Bitwarden 凭证见 [`DESIGN-KIT.md`](DESIGN-KIT.md)。

## 1. 输入

| 输入 | 说明 |
|---|---|
| `platform` | 手动模式：`all` / `android` / `apple` / `windows` / `ios`。见 §2 |
| `channel` | 手动模式：`direct` = 非商店；`store` = 商店侧；`all` = 两者。iOS 只有 `store`。默认 `direct` |
| `tag` | 留空 = 在最新**租户** `v*` tag 上 `patch+1`（首次 `v0.1.0`）；也可写 `1.2.3` 或 `v1.2.3`。`template-v*` 是上游模板版本，不参与 bump |
| `targets` | **studio 模式**：JSON 数组（如 `[{"platform":"android","channel":"direct"}]`）。非空时以它为准，`platform`/`channel` 被忽略；见 §4.2 |
| `dry_run` | 不建 GitHub tag/Release；store 渠道仍会上传 TestFlight（用于 TestFlight 验收） |

## 2. 平台语义

| `platform` | 构建什么 | 当前 |
|---|---|---|
| `android` | `apk`（按 ABI 拆分）+ `aab` | 取决于 `shells/android/ci/build.sh` 是否存在；Play 上传可选（见 §4） |
| `apple` | `channel=direct`：`dmg`（公证）；`channel=store`：MAS `.pkg` 并上传 TestFlight；`all`：两者 | 取决于 `shells/apple/ci/build.sh` 是否存在；store 需要 MAS 签名材料 |
| `windows` | 3 个 arch 的 `msi` + `setup.exe`（签名）+ `msixbundle`（商店，需变量） | 取决于 `shells/windows/ci/build.ps1` 是否存在 |
| `ios` | `ipa` 并上传 TestFlight | 取决于 `shells/apple/ci/build.sh` 是否存在；**必须有 `APPLE_DIST_CERT_*` + 两份 iOS profile**；`channel` 只能是 `store`/`all` |
| `all` | 所有**已实现**的平台；未实现的打 warning 跳过；`ios` 只在签名材料齐了才带上 | ✅ |
| `targets` | 只构建列出的平台×渠道；材料不全**跳过**（warning），零可用才失败；≥1 渠道成功即建 tag/Release | ✅ studio 用 |

三条口径：

1. **共享构建永远先跑，但它不是一个平台。** `dist/`（web + manifest + icon）是各原生壳的共同输入；
   它不作为可选 `platform` 暴露，也不再单独打 web zip。
2. **「已实现」只看一件事**：该平台的 `ci` 入口存在（见 §3）。显式选未实现的平台 ⇒ 直接失败，不建 release。
3. **不建空 release**：所有被选中的平台都成功后才建 `v*` tag + release；tag 指向 build commit，不可移动。

## 3. 壳的构建入口契约

工作流不写死各端工具链，只调用一个入口脚本：

| 平台 | 入口 | runner | kit 版本 | 产物目录 |
|---|---|---|---|---|
| android | `shells/android/ci/build.sh` | `ubuntu-latest` | `shells/versions.json` 的 `android` | `shells/android/ci/out/` |
| apple | `shells/apple/ci/build.sh macos` | `macos-26` | `shells/versions.json` 的 `apple` | `shells/apple/ci/out/` |
| windows | `shells/windows/ci/build.ps1` | `windows-2022`（WinUI 1.7 需要 VS2022 的 PRI/MSIX 任务；`windows-latest` 已是 VS2026） | `shells/versions.json` 的 `windows` | `shells/windows/ci/out/` |
| ios | `shells/apple/ci/build.sh ios` | `macos-26` | `shells/versions.json` 的 `apple`（同一个 Apple kit） | `shells/apple/ci/out/` |

脚本必须满足：

1. **输入已就绪**：仓库根有 `dist/`（`web/` + `manifest.json` + `icon.png`；有平台源图时还有 `icons/`）。脚本自己不要再跑 `build.mjs`。
2. **环境变量**：`RELEASE_TAG`（含 `v` 前缀；版本号本身以 `dist/manifest.json` 的 `version` 为准）、
   以及 §4 的签名材料。**kit 版本由脚本自己从 `shells/versions.json` 读**，工作流不传。
3. **非交互**：不弹提示；失败以非 0 退出。
4. **产物落 `ci/out/`**，文件名带 `RELEASE_TAG`，后缀限定在
   `apk` `aab`（android）/ `dmg`（apple）/ `msi`（windows）/ `ipa`（ios）。后缀不对的资产不会被收进 release。
5. **品牌与包名不重复计算**：品牌已注入 `dist/web/_brand.js`，包名在 `dist/manifest.json` 的
   `bundle_id` —— 脚本不要自己解析 `app/settings.json`。
6. **可复现**：同一 tag + 同一 secrets ⇒ 同样的 **web 产物**；版本号从 `RELEASE_TAG` 派生，不手填。
   原生安装包的**构建号**按 workflow run/attempt 变化（商店重传要求），不包含在“可复现”范围内。

### 3.1 版本名与构建号（商店要求）

市场版本 = `RELEASE_TAG` 去掉 `v`（如 `1.0.3`）；构建号每次 workflow run 都更大，同版本补发也能被商店接受：

| 平台 | 版本名 | 构建号 |
|---|---|---|
| Android | `versionName = 1.0.3` | `versionCode = 10,000,000 + GITHUB_RUN_NUMBER*1000 + GITHUB_RUN_ATTEMPT` |
| Apple (macOS/iOS) | `CFBundleShortVersionString = 1.0.3` | `CFBundleVersion = GITHUB_RUN_NUMBER*100 + GITHUB_RUN_ATTEMPT` |
| Windows | 3 段 `1.0.3` | 第 4 段 `1 + (GITHUB_RUN_NUMBER*10 + GITHUB_RUN_ATTEMPT) % 65534` |

`versionCode` 的 10,000,000 起步高于旧版 semver 映射（v1.0.3 = 10003），保证升级；Play 要求 code 唯一且递增。

## 4. 需要的 Secrets（按平台，未启用的平台不用配）

在仓库 Settings → Secrets and variables → Actions 添加。名字已被工作流透传，脚本直接读环境变量。

> Apple 材料怎么在 Apple Developer 账户里创建、如何编码、如何避免证书数量超限，
> 见 [`APPLE-SIGNING.md`](APPLE-SIGNING.md)。**证书/Profile/API Key 只创建一次并复用，
> 不要每发布一次新建一张证书。**

| 平台 | Secrets / Variables |
|---|---|
| android | Secrets：`ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`（**studio 绑定仓库时会自动 provision 平台缺省签名**，见 §4.3）；**可选** `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64`（自动上传 Play）；Variable：`GOOGLE_PLAY_TRACK` |
| apple | Secrets：`APPLE_CERT_P12_BASE64`、`APPLE_CERT_PASSWORD`、`APPLE_PROFILE_APP_BASE64`、`APPLE_PROFILE_SYSEXT_BASE64`、`APPLE_ASC_KEY_P8_BASE64`；Variables：`APPLE_TEAM_ID`、`APPLE_ASC_KEY_ID`、`APPLE_ASC_ISSUER_ID` |
| windows | **可选** Secrets：`WINDOWS_PFX_BASE64`、`WINDOWS_PFX_PASSWORD`（不配也能发未签名包，见 [`WINDOWS-SIGNING.md`](WINDOWS-SIGNING.md)）；Variables：`WINDOWS_DOWNLOAD_BASE_URL`、`WINDOWS_LICENSE_URL`、`WINDOWS_STORE_IDENTITY_NAME`、`WINDOWS_STORE_PUBLISHER`、`WINDOWS_STORE_PUBLISHER_DISPLAY_NAME` |
| ios | Secrets：`APPLE_DIST_CERT_P12_BASE64`、`APPLE_DIST_CERT_PASSWORD`、`APPLE_IOS_PROFILE_APP_BASE64`、`APPLE_IOS_PROFILE_EXT_BASE64`、`APPLE_ASC_KEY_P8_BASE64`；Variables：`APPLE_TEAM_ID`、`APPLE_ASC_KEY_ID`、`APPLE_ASC_ISSUER_ID` |
| apple-store | 与 ios 共用 `APPLE_DIST_CERT_*` 与 ASC 密钥；另加 Secrets `APPLE_MAS_PROFILE_APP_BASE64`、`APPLE_MAS_PROFILE_EXT_BASE64`；Variables 同上 |

- Android 的 `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64` 是**可选**的自动化开关：配了就上传到
  `GOOGLE_PLAY_TRACK`（默认 `internal`），没配就只产出 AAB，租户在 Play Console 手工上传。
  没有 keystore 时 AAB 未签名、**不能上传**（只用于构建验证）。
- Windows 的 `Setup.exe` 会按机器架构从 `WINDOWS_DOWNLOAD_BASE_URL` 取 MSI；没设这个变量时用
  `https://github.com/<owner>/<repo>/releases/download/<tag>`（发布后资产就在那里）。
  自己托管 CDN 时把 3 个 MSI 传到同一目录，再把变量设成那个目录（无尾斜杠）。
- Windows 的 `Setup.exe` 会显示许可证链接，地址来自 `WINDOWS_LICENSE_URL`（缺省
  `https://www.clever-vpn.net/license`）；白标租户可改成自己的条款页。
- Windows 不签名也能发（MSI/Setup.exe）；签名证书建议与限制见 [`WINDOWS-SIGNING.md`](WINDOWS-SIGNING.md)。
- Windows 商店包需要 `WINDOWS_STORE_IDENTITY_NAME` / `WINDOWS_STORE_PUBLISHER`（Partner Center 的
  Identity Name / Publisher），缺了只跳过 MSIX，直发不受影响；商店包不签名（Store 重签）。
- 签名材料**只**放 Secrets，不进仓库（本仓库是 public）。
- macOS **直发**的两份 provisioning profile 要对应 `bundle_id.macos_ex` 与 `<bundle_id.macos_ex>.system`
  （kit 的 `AppConfiguration.systemExtensionBundleID` 固定拼 `.system`），能力：Network Extensions、
  System Extension、App Group。
- macOS **App Store / TestFlight** 和 iOS 一样使用 NE **应用扩展**：
  app → `<bundle_id.macos|ios>`，extension → `<bundle_id.macos|ios>.network-extension`。
  主 App ID 和扩展 App ID 都要开 **Network Extensions**（Packet Tunnel）、App Group；
  iOS 另需 Keychain Sharing。App Group 是 `group.<bundle_id>`，
  keychain access group 是 `<TEAMID>.group.<bundle_id>`。App Store 校验要求主 App
  bundle 也带 `com.apple.developer.networking.networkextension`。
- 直发、iOS、Mac App Store 是三套不同的 profile 类型：Developer ID / App Store / Mac App Store；
  证书可以复用，profile 不能混用。
- iOS **没有非商店渠道**：产物只能是 `.ipa`（App Store Connect / TestFlight）；没有签名材料时脚本
  只做 unsigned archive 验证编译，不出 IPA。
- macOS 有两条渠道：直发（`mode=direct`）出 `.dmg`；App Store（`mode=store`）出 `.pkg`。
  直发版用独立包名 `bundle_id.macos_ex`（缺省 `<macos>.ex`），系统扩展是 `<macos_ex>.system`，
  App Group / keychain group 也从 `macos_ex` 派生；这样直发版与商店版可以同机并存。
  store 模式用 universal target 的 macOS 切片（沙盒 + NE 应用扩展），证书与 iOS 共用
  `APPLE_DIST_CERT_*`（p12 里最好同时含 Apple Distribution 与 Mac Installer Distribution）。
- 免费账户的 fork：公开仓库的 Actions 分钟数免费，macOS runner 按 10 倍计（`apple` 最贵）。
- GitHub Release 只产可下载安装包；App Store Connect / TestFlight 上传随 `app-release` 的 `channel=store` 执行（见 §4.1）。
- 缺签名材料时脚本应**跳过签名**出未签名包（仅用于构建验证，不能做 Apple 功能验收），而不是假装成功。

### 4.1 TestFlight（iOS / macOS）

只使用 `app-release`：

```text
platform=apple  → channel=store → mode=store → .pkg → altool --upload-package
platform=ios    → channel=store → app-store-connect .ipa → altool --upload-app
platform=all    → channel=store → 两者
```

- `dry_run=true`：构建并上传 TestFlight，但**不创建 GitHub tag/Release**，用于 TestFlight 验收；
- `dry_run=false`：构建并上传 TestFlight，同时按既有规则创建 **GitHub tag/Release**（只是产物归档，不是 App Store 发布）。

没有独立的 `testflight.yml`。

前置条件：

- 运行在 `studio/build/*` 分支；
- App Store Connect 已有对应 App 记录（iOS 用 `bundle_id.ios`，macOS 用 `bundle_id.macos`）；
- App Store 分发材料齐全：`APPLE_DIST_CERT_*`、iOS 两份 profile 或 MAS 两份 profile；
- ASC API Key 为 **App Manager**，与公证共用 `APPLE_ASC_KEY_*`；
- `tag` 决定 `CFBundleShortVersionString`，build number 用 run number + attempt 生成，必须递增。

上传成功后，构建会出现在 App Store Connect → TestFlight；**workflow 不调用 App Store 审核/发布接口，提交正式发布仍需租户在 App Store Connect 人工完成**。

### 4.2 studio 发布（`targets`、部分成功、补发）

studio 发布不直接用 `platform`/`channel`，而是发 `targets`：

```json
[{"platform":"android","channel":"direct"},{"platform":"windows","channel":"store"}]
```

- **可用性由 studio 判定**：它按 `shared/app-release-params.md` 的矩阵检查仓库 secrets/variables，
  不可用的渠道**不派发**；workflow 的 `targets` 模式只对「材料在派发后消失」做兜底跳过 + `::warning::`。
- **部分成功**：≥1 个被选中的渠道成功就建 `v*` tag + Release；失败渠道不阻塞其他渠道，
  本次 run 仍标红；studio 显示每渠道结果并给「补发」入口。
- **只挂选中的渠道**：Release 资产只收「本次选中且构建成功」的渠道；未选中的渠道
  （例如只发商店时的直发包）与失败渠道的半成品都不上传。
- **补发**：同一 `release_key` / 同一 tag 上重新 dispatch 只缺的渠道；`gh release upload --clobber`
  追加资产，tag 不动、不产生新版本。
- **build 分支**：workflow 不再删除 `studio/build/<release_key>`；由 studio 在版本补齐且产生
  下个版本后清理。

手动运行仍走 `platform`/`channel`，保持旧的 fail-fast 语义。

### 4.3 Android 缺省签名

`clever-vpn-app-studio` 在**绑定仓库时**把平台缺省签名写进该仓库的 `ANDROID_KEYSTORE_*`；
之后 `app-release` 与手动发布看到的完全一样。租户可以在第一版 Android 发布前换成自己的
keystore；一旦 Release 里已经有 Android 包，签名冻结（换签名会让已安装用户无法升级）。
平台缺省签名只存在于平台 secret，**不进仓库文件/变量**。

## 5. kit 版本

| 事项 | 做法 |
|---|---|
| 唯一来源 | `shells/versions.json`（`{android, apple, windows}`，平台维护） |
| 读取 | 各壳的 `ci/build.*` 自己读（`node scripts/kit-version.mjs --platform <p>` 或平台原生工具） |
| 升级 | 改 `shells/versions.json` → PR；不需要动 workflow |
| 校验 | `node scripts/build.mjs --check` 不读它；`test/kit-versions.test.mjs` 拦非法形状 |

## 6. Release 里有什么

```
clever-vpn-app-android-vX.Y.Z-arm64-v8a.apk
clever-vpn-app-android-vX.Y.Z-armeabi-v7a.apk
clever-vpn-app-android-vX.Y.Z.aab      Play 用（可手工上传）
clever-vpn-app-macos-vX.Y.Z.dmg
clever-vpn-app-macos-vX.Y.Z.pkg         App Store（mode=store，签名材料齐时）
clever-vpn-app-windows-vX.Y.Z-x64.msi
clever-vpn-app-windows-vX.Y.Z-x86.msi
clever-vpn-app-windows-vX.Y.Z-arm64.msi
clever-vpn-app-windows-setup-vX.Y.Z.exe   Setup.exe（按架构下载并安装对应 MSI）
clever-vpn-app-windows-vX.Y.Z.msixbundle  商店包（配了 WINDOWS_STORE_* 才有）
clever-vpn-app-ios-vX.Y.Z.ipa          iOS 签名材料齐时
```

- 只有当**所有被选中的平台都成功**才建 `v*` tag + release；tag 指向 build commit；
- `all` 里被跳过的平台属于「没做」而不是「做坏了」：run 里有 `::warning::`，release 里也**没有**对应资产。

## 7. 自检

```bash
# 配置与 UI 契约（与 CI 同一套脚本）
node scripts/build.mjs --check && node scripts/check-web.mjs
node --test "test/*.test.mjs"
npx playwright test

# 改过 .github/workflows/ 时
actionlint .github/workflows/*.yml
```

发布后核对：`v*` tag 指向 build commit、Release 里资产齐全 → 下载安装 → 页面上点「连接」真的能上外网
→ 关闭重开状态正确恢复。**CI 绿不等于能装**，真机验收是 T2（见 `design/app-studio` 契约 §4）。
