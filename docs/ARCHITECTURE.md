# 架构

## 分层

```
┌───────────── app/（开源，租户改这里）─────────────┐
│  11 页：欢迎 / 登录 / 连接 / 线路 / 套餐 / 账户   │
│        / 设置 / 分流 / 地区 / 兑换 / 日志          │
│  纯 HTML/CSS/JS，单一来源，三端共用               │
│  依赖只有三个：window.BRAND、bridge@5、CRM 契约   │
└───────────────┬──────────────────────────────────┘
                │  bridge@5（20 方法 + 2 事件，见 BRIDGE.md）
┌───────────────┴──────────────────────────────────┐
│  shells/（开源，薄）                              │
│  Windows WinUI3+WebView2 / macOS SwiftUI+WKWebView │
│  Android Kotlin+WebView+VpnService                │
│  职责：窗口、托盘、自启、WebView 承载、bridge 注入  │
└───────────────┬──────────────────────────────────┘
                │  直接函数调用 / 动态库
┌───────────────┴──────────────────────────────────┐
│  clever-vpn-*-kit（**闭源**，Go，预编译二进制）    │
│  隧道、协议、内核交互                              │
└──────────────────────────────────────────────────┘
                │
        服务端（闸门在这里）
```

模拟壳（`shells/mock/bridge.js`）不在安装包里：它是 app-studio 模拟运行用的「壳」，让租户在没有真实 App 时用真实 CRM 验证界面；CI 只复用同一份做契约校验。CRM 的 fake 在同一层（`sdk/mock/crm.mjs`）：App 冒烟与 Studio 预览共用，不进安装包。

手机壳锁竖屏（Android `screenOrientation="portrait"`、iOS 只声明 Portrait；iPad 本期不支持，`TARGETED_DEVICE_FAMILY=1`）；macOS/Windows 是普通可拉伸窗口。页面按视口自适应（`docs/UI-PRINCIPLES.md` M21），不按某个机型的尺寸写死。

## 页面为什么是多页

| 选择 | 原因 |
|---|---|
| 一屏一文件（`app/web/*.html`） | 每屏足够小，AI 与租户都能只改一屏；改坏了也只坏一屏 |
| 共享 `app.css` + 4 个 JS | 品牌、会话、壳调用、图标各有一条唯一入口 |
| 每次导航重载 | 没有客户端路由器；代价由"每屏骨架 + 首屏稳定高度"补上 |

约束：`app/web/index.html` 必须存在、`app.css` 必须定义 8 个品牌变量、页面里不得出现硬编码 `#rrggbb`。
机器判定见 `scripts/lib/web-check.mjs`。

## app 展示数据层（AppData@1）

页面只通过 `AppData` 取展示数据；`sdk/web/api.js` 的 `Api.cached` 是数据层的内部实现，页面不直接用。
标准接口见 [`clever-vpn-docs/shared/app-data.md`](../../../clever-vpn-docs/docs/contracts/shared/app-data.md)，
类型见 [`sdk/app-data.d.ts`](sdk/app-data.d.ts)。

- `AppData.<resource>.peek()`：同步读当前快照，首屏先画；`get()`：缓存优先，缺失/dirty/手动刷新才联网；
  `save()`：只回填本地快照（去 code/token）；`invalidate()`：标 dirty，下次 `get` 才拉。
- 资源：`meta`、`me`、`subscription`（无 code）、`plans`、`orders`、`gifts`。
- `meta` 是 `instance` scope；`plans` 无 token 走 `anonymous`、有 token 走 `session`；其余按当前 token。
  匿名/登录套餐不共用缓存；登录/登出/token 变化清空。
- **不按时间过期**；`age` 只用于提示“上次同步/可能不是最新”，不自动清、不自动拉。
- 订阅 `expires_at` 已过时，`get()` 在读取时重新校验一次；离线保留旧快照 + error。
- 真值/命令（`/subscription` 激活取 code、`/quote`、创建订单、`/orders/{code}` 轮询、claim、redeem、登录）
  永远走原始 `Api` 接口；缓存不是授权/连接依据。
- 写缓存前递归删除 `code` / `session_token` / `turnstile_token`。

## 平台 SDK 注入

`app/web` 只放页面与设计资源；平台实现单独放在 `sdk/web/`（`api.js`、`data.js`、`shell-guard.js`）。
页面仍按同名相对路径引用，构建时 `scripts/build.mjs` 把它们注入 `dist/web`；
本地测试由 `test/serve.mjs` 叠加，app-studio 预览从草稿 aux `sdk_web` 注入。没有壳时 `shell-guard.js` fail-closed：不模拟线路/连接，只显示重新安装提示。
因此 `studio/app` 孤儿分支与设计包都不携带这三个文件，平台升级不会卡在租户设计分支。
旧草稿里的 `app/web` 同名文件只作兼容回退。

## 系统层 CSS 注入

只有**平台契约**才进系统层：`sdk/design/system.css`（目前只有顶部安全区）。
构建时追加到 `dist/web/app.css` 末尾，`test/serve.mjs` 与 studio 预览同口径合成；
它不在 `app/` 下，`studio/app` 孤儿分支不携带，租户设计面改不到。
准入规则见 `docs/UI-PRINCIPLES.md` §4.4：默认拒绝，只收"不放进去就会坏到用户无法自救"的契约。

## 为什么 UI 用 Web 技术

| 原因 | 说明 |
|---|---|
| 租户改动量最小 | 改 HTML/CSS/JS 即可，不必学 Dart / Swift / Kotlin |
| 一套界面覆盖三端 | 换品牌 = 改 `app/settings.json` + `window.BRAND` 驱动 |
| 迭代快 | 改完重新构建即可；Studio 用 PR 交付 |
| 界面里没有可被破解的授权逻辑 | 授权在服务端，UI 只"呈现" |

## 为什么壳能做到很薄

| 能力 | 在哪 |
|---|---|
| 隧道启停、线路、协议、分流 | kit |
| 授权判定 | 服务端 |
| 界面 | app/web/ |
| 壳只剩下 | 窗口、托盘、自启、WebView 承载、bridge 注入、打包 |

## 为什么壳可替换

`app/web/` 只依赖 `bridge@5`，不依赖任何壳的特性。因此：

- 现在：手搓壳（复用既有客户端经验，成本最低）
- 以后若需支持更多桌面平台或统一升级/托盘：可整体换成 Tauri 等，**租户代码一行不改**

这是本架构最重要的性质：**壳是消耗品，契约是资产。**

## 唯一判决与单一实现

```
clever-vpn-app/scripts/lib/web-check.mjs    ← 真源（纯函数，无 fs / node:*）
clever-vpn-app/scripts/check-web.mjs        ← CI 的 CLI 包装（读盘 / --report）
clever-vpn-app-studio/src/gate/web-check.mjs ← 逐字节副本（check_draft 用）
```

Studio 与 CI 必须对同一份草稿给出**同一组 check id/status**；副本由 `npm run webcheck:sync` 同步，
sha 不一致即失败。闸门的逻辑根永远是 `web/…`（调用方剥掉 `app/` 前缀），所以 `WEB_CHECK_ID` 只随实现变化。

桥的版本只有一处：`scripts/lib/web-check.mjs` 的 `BRIDGE_VERSION` 与 `docs/BRIDGE.md` 的 `interface Bridge`
由 `test/bridge-doc.test.mjs` 钉死；模拟壳的方法表由 `test/mock-shell.test.mjs` 与 `BRIDGE_METHODS` 对账。

## 已知边界

| 项 | 说明 |
|---|---|
| macOS NetworkExtension | 系统扩展必须原生 Swift，任何跨端框架都替代不了 |
| Windows 隧道提权 | 需要服务 / Wintun 驱动，属壳与 kit 的职责 |
| Android | 用 WebView 承载同一份 `app/web`；状态栏/返回手势由壳处理，契约不变 |
| iOS 安全区 | **壳负责量、页面负责画**：壳把 `window.safeAreaInsets.top` 注入 `--safe-top`，页面顶栏据此留位（`.topbar`）。不单靠 `env(safe-area-inset-top)`——WebKit 首帧报 0，页面会先压在状态栏上再跳 |
| 商店内购 / 设备管理 / 系统代理 / 多语言 | v1 不做，契约留口（见 `clever-vpn-docs` 的 `app-studio-app` §4 与 `clients`） |
| CRM 的 CF 优选 IP | WebView 不能用"IP + 域名 SNI"拨号；由壳把 `bridge.crmRequest` 转给 kit/libbox（优选 IP → A 记录 → 域名），页面只拿 `{status, body}` |
| 人机校验（Turnstile） | **永久不做**：App 不加载第三方脚本，CRM 若启用则自行拒绝 |
