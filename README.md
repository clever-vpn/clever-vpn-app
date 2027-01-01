# Clever VPN App

> 白标 VPN 客户端模板 · [Clever VPN SaaS 平台](https://www.clever-vpn.org) 的一部分

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![template-validate](https://github.com/clever-vpn/clever-vpn-app/actions/workflows/template-validate.yml/badge.svg)](https://github.com/clever-vpn/clever-vpn-app/actions/workflows/template-validate.yml)
![Node](https://img.shields.io/badge/node-22-339933)

**English summary** — The open-source white-label VPN client template of the Clever VPN SaaS
platform. One Web UI plus thin native shells for Windows, macOS, iOS and Android; the
closed-source `kit` core ships as a package. Fork it and change only `app/settings.json`,
`app/assets/` and `app/web/` — or let the platform's **app-studio**
(<https://app-studio.clever-vpn.org>) customize it with AI.

## 和平台的关系

本仓库是 [Clever VPN SaaS 平台](https://www.clever-vpn.org) 的**开源客户端模板**。平台基于这个模板提供
**app-studio**：在浏览器里用 AI 对话定制自己的 App（界面、文案、配色、图标），闸门与本仓 CI 同源，
点一次发布 → 提交进你自己的 fork 并出 tag。

| 部分 | 谁维护 | 说明 |
|---|---|---|
| 外壳 + Web UI | 开源（本仓库） | 你 fork 后改 `app/` |
| 核心 kit（连接 / 协议） | 闭源 | 平台以包分发，版本矩阵在 `shells/versions.json` |
| 平台（账号 / 线路 / 许可 / 计费） | 平台 | [www.clever-vpn.org](https://www.clever-vpn.org) |
| app-studio（AI 定制 + 发布） | 平台产品 | [app-studio.clever-vpn.org](https://app-studio.clever-vpn.org) |

给租户（VPN 服务商）用的**可品牌化客户端**：一份 Web UI，三个平台的薄外壳，核心逻辑在闭源 `kit` 里。

- **本仓库开源**：外壳 + UI。租户 fork 后只改 `app/`（里面是 `settings.json`、`assets/`、`web/`）
- **核心闭源**：`clever-vpn-*-kit`（Go），以 Maven / SPM / NuGet 分发（版本由平台维护）

> 测试/验收/发布分层见 [`docs/TESTING.md`](docs/TESTING.md)：基库 unsigned 只做构建，Apple 功能验收走签名测试通道。

## 环境要求

- **Node.js 22**（见 `.nvmrc`），构建脚本零第三方依赖
- 端到端冒烟用 Playwright（`npm ci` 安装 `@playwright/test`，首次还需 `npx playwright install chromium`）
- 不需要安装 Xcode / Android Studio / Visual Studio —— 构建在 GitHub Actions 上完成

## 本地开发

```bash
npm ci
node scripts/build.mjs          # 校验 → 注入 window.BRAND → 生成 dist/web
node scripts/build.mjs --check  # 只校验（对应 CI 的 validate）
node scripts/check-web.mjs      # 静态契约（对应 CI 的 web-contract）
npm test                        # 闸门与构建脚本自检（node --test）
npx playwright test             # 冒烟：模拟壳 + 假 CRM，监听 127.0.0.1:8123
```

无壳直接打开 `dist/web/` 会被 `sdk/web/shell-guard.js` fail-closed 挡住；界面与交互的本地验证走上面的
Playwright（模拟壳在 `shells/mock/bridge.js`，假 CRM 在 `sdk/mock/crm.mjs`）。

## 结构

```
app/                租户面（Studio 唯一可写）——fork 后只改这里
  settings.json            这个 App 是什么：名称 / 副标题 / 主色 / 主题 / 链接 / 窗口
  assets/             图标源图（icon，1024×1024 PNG 无 alpha）与界面标记（logo，PNG/SVG）
  web/                界面：11 页 HTML + app.css + ui.js + icons.js
app.lock.json       包名 + 血缘（机器生成，手改无效）
sdk/                AppData/Api/bridge 的 TypeScript 类型 + sdk/web 平台实现（构建注入 dist/web）
  sdk/bridge.d.ts          bridge@6 类型
  sdk/web/shell-guard.js   无壳时的 fail-closed 守卫（真实壳在 shells/）
  sdk/web/data.js          AppData@1：页面展示数据标准接口（api.js 缓存内部）
  sdk/web/api.js           原始 CRM 真值/命令 + 内部展示缓存
  sdk/mock/crm.mjs         CRM App API 的 fake（App 冒烟 + app-studio 预览共用；不进安装包）
scripts/build.mjs   构建：校验 → 注入 window.BRAND → 生成 dist/
scripts/lib/web-check.mjs  闸门纯函数（CI 与 Studio 共用同一份判决，bridge 版本号在这里）
scripts/check-web.mjs      闸门 CLI
scripts/check-paths.mjs    分支前缀 ↔ 允许路径
shells/mock/bridge.js      模拟壳（app-studio 模拟运行；CI 只复用做契约校验）
shells/windows/     WinUI 3 + WebView2
shells/apple/       一个工程四个 target：iOS/MAS 通用 App + NE 应用扩展 + macOS 直发 + 系统扩展
    core/Core/       Apple 共享 SwiftPM 包
    shared/          Apple 公共 Swift 源码
shells/android/     Kotlin + WebView + VpnService
shells/versions.json  kit 版本矩阵（平台维护）
docs/               架构、bridge 契约、测试/发布规范、UI 原则、租户指南
tools/tenant-rehearsal/  测试 fork 的 app-release 演练工具（不参与构建）
```

## 租户三步

1. 改 `app/settings.json`（名称 / 副标题 / 主色 / 主题 / 链接 / 窗口）
2. 换 `app/assets/icon.png`（1024×1024、无透明通道），要单色标记就放 `app/assets/logo.svg`
3. 改 `app/web/` 里的文字与配色

> 不想手动改？平台的 app-studio 用 AI 完成同样三步；两种方式改的是同一组文件，产物都是你仓库里的提交和 tag。

> 包名**不在**你改的文件里：它在 `app.lock.json`（机器生成）；核心版本由平台维护。
> 不需要安装 Xcode / Android Studio / Visual Studio —— 构建在 GitHub Actions 上完成。

## 十一个页面

| 文件 | 屏 |
|---|---|
| `app/web/welcome.html` | 欢迎（品牌标记 / 名称 / 副标题 / 开始使用） |
| `app/web/login.html` | 邮箱验证码（发码 → 验证码 → 重发冷却 → 换邮箱） |
| `app/web/index.html` | 连接主界面（大圆钮 / 状态 / 计时 / 流量 / 当前线路） |
| `app/web/lines.html` | 线路（搜索 / 流量系数 / 选中即生效 / 手动刷新） |
| `app/web/plans.html` | 套餐（服务端视图模型驱动 / 网页收银台） |
| `app/web/account.html` | 账户（订阅 / 订单 / 礼包 / 设置 / 官网 / 帮助 / 退出） |
| `app/web/settings.html` | 设置（协议 / 分流 / 连接信息 / 日志 / 外观 / 版本） |
| `app/web/split.html` | 分流（区域 / IP / 域名 / 正则） |
| `app/web/region.html` | 地区（可搜索 + 选中即生效） |
| `app/web/redeem.html` | 兑换 / 礼包 / 奖励卡 |
| `app/web/logs.html` | 日志（设置进入；本机页面与连接事件） |

多页是刻意的：一屏一文件、每屏不会长到 AI 改不动；代价是导航会重载，所以每屏都有骨架/稳定布局。

### app 展示数据与刷新

- 页面只调 `AppData`：`peek` 先画、`get` 缓存优先、`save` 回填、`invalidate` 标失效；不碰 localStorage/缓存键。
- `api.js` 缓存的是 app 的本地展示数据（localStorage，跨页面/重启）；`plans` 匿名/登录分开，登录/登出清空。
- **不按时间过期**；时间只用来提示“上次同步/可能不是最新”。订阅 `expires_at` 已过时，读取时重新校验一次。
- 激活、报价、下单、支付轮询、领取/兑换、登录永远走原始 `Api` 接口。
- `sdk/web/api.js`/`data.js`/`shell-guard.js` 是平台实现，构建时注入 `dist/web`；studio 设计面不携带，类型在 `sdk/`。
- `sdk/mock/crm.mjs` 是平台 mock，只给 App 冒烟与 Studio 预览用；构建不拷贝、不进安装包。

## Bridge 契约（壳与 UI 的唯一接口）

```js
await bridge.activate(code)        // 激活（code 来自 /subscription，不展示）
await bridge.lines()               // 线路列表
await bridge.setLine(id)           // 选线路
await bridge.connect()             // 连接（无参数：线路由 setLine 决定）
await bridge.disconnect()
const s = await bridge.state()     // 状态快照（页面刷新后必调）
bridge.on('state', s => {})        // 状态变化事件
```

`bridge@6` 共 22 个方法 + 2 个事件（`state` / `log`）：`capabilities` / `appInfo` / `activation` / `activate` / `deactivate` /
`lines` / `setLine` / `testLine` / `connect` / `disconnect` / `state` / `settings` / `setProtocol` / `setSplit` /
可选的 `open` / `on` / CRM 的 `crmRequest` / kit 日志 `logs` / 商店内购 `storeProducts` /
`storePurchase` / `storeFinish` / `storePending`。
登录 / 注册 / 计费也走 `bridge.crmRequest`：WebView 不直接请求 CRM，由壳 → kit → libbox 完成（无壳时回退 `fetch`）。

> 详细定义见 [`docs/BRIDGE.md`](docs/BRIDGE.md)。模拟壳在 [`shells/mock/bridge.js`](shells/mock/bridge.js)。

## 门禁（`template-validate`，PR / main 自动跑）

| job | 跑什么 |
|---|---|
| `validate` | `node scripts/build.mjs --check`（settings.json / 图标 / logo / app.lock.json） |
| `web-contract` | `node scripts/check-web.mjs`（静态约束，与 Studio 的 `check_draft` 同一份实现） |
| `web-smoke` | Playwright：页面 × 视口 × 主题截图、点击流、错误码、品牌替换、缓存/刷新/日志、无 console error |
| `path-whitelist` | 按 ref 判允许路径（`studio/app` 设计、`studio/build/*` 构建），越界即失败 |

本地跑同一套：`npm ci && node scripts/build.mjs && npm test && npx playwright test`。
`main` 已设为必需这些检查才能合并；平台 app-studio 的构建分支另有 `app-validate`（只接受 `studio/build/*`）：
必需 `validate` / `web-contract` / `path-whitelist`，视觉/功能冒烟不再作为租户发布必需项（租户自测）。
`web` 不是平台：`dist/web` 是各壳的共同输入。

## 发布与 tag

发布走 Actions → `app-release`（`workflow_dispatch`）：

- `platform`：`all` / `android` / `apple` / `windows` / `ios`（`all` 构建所有已实现平台）
- `channel`：`direct`（Developer ID DMG）/ `store`（MAS pkg + TestFlight）/ `all`
- `tag`：留空 = 最新租户 tag 的 patch+1，统一 `v` 前缀
- `dry_run`：不建 tag/Release（store 渠道仍会上传 TestFlight）

两种 tag：`template-vX.Y.Z` 是上游模板基线（`template-release`），`vX.Y.Z` 是租户发布（`app-release`）。
各端构建入口与所需 Secrets 见 [`docs/RELEASE.md`](docs/RELEASE.md)。

## 参与贡献

- 先读 [`CONTRIBUTING.md`](CONTRIBUTING.md)（分支 / 提交 / 发布 / 目录所有权）。
- Issue 用模板提；**安全漏洞不要开 issue**，见 [`SECURITY.md`](SECURITY.md)。
- 用 Copilot / agent 部署租户 App 可参考内置 skill [`.github/skills/white-label-app/SKILL.md`](.github/skills/white-label-app/SKILL.md)。

## 文档

| 文档 | 内容 |
|---|---|
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 分层、为什么用 Web UI、壳如何隔离 |
| [`docs/BRIDGE.md`](docs/BRIDGE.md) | `bridge@6` 方法、状态结构、错误码、安全约束 |
| [`docs/STATES.md`](docs/STATES.md) | 会话/订阅/激活/连接状态模型与 Web 门禁 |
| [`docs/DESIGN-KIT.md`](docs/DESIGN-KIT.md) | design-kit v3 内容、R2 发布与 Bitwarden 凭证 |
| [`docs/UI-PRINCIPLES.md`](docs/UI-PRINCIPLES.md) | 界面原则（M1–M14）与产品级验收清单 |
| [`docs/TENANT-GUIDE.md`](docs/TENANT-GUIDE.md) | 租户改造清单（改哪些、别改哪些、怎么验收） |
| [`docs/UI-REFERENCE.md`](docs/UI-REFERENCE.md) | 竞品与平台实测（素材参考，不是规范） |
| [`docs/TESTING.md`](docs/TESTING.md) | 测试 / 验收通道分层 |
| [`docs/RELEASE.md`](docs/RELEASE.md) | 出包：平台选择、各端构建入口契约、需要的 Secrets |
| [`docs/APPLE-SIGNING.md`](docs/APPLE-SIGNING.md) | Apple 签名材料与验收 |
| [`docs/WINDOWS-SIGNING.md`](docs/WINDOWS-SIGNING.md) | Windows 签名与安装包 |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | 分支 / 提交 / 发布流程 |
| [`SECURITY.md`](SECURITY.md) | 漏洞报告方式与支持范围 |

## 许可

代码以 [MIT](LICENSE) 提供。**「Clever VPN」名称与标识不随代码授权**，声明见 [`NOTICE`](NOTICE)；
白标客户请使用自己的品牌。
