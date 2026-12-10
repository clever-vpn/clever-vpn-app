# 租户改造指南

> **用 App Studio 的租户不需要读本文。** Studio 会替你做这里的所有事（fork、提交、PR、
> 合并、构建、同步上游），你只在设计器里操作。
> 本文面向**自己维护仓库**的人（开源用户 / 没有接 studio 的部署）。

目标：**只改 `app/`，不碰原生代码。**

> 🤖 **用 agent 自动实施**：本仓库内置 skill `.github/skills/white-label-app/SKILL.md`。
> 在 fork 里直接对 Copilot 说「按 white-label-app skill 改品牌」，它会按步骤改
> `app/settings.json` / `app/assets/` / `app/web/` 并跑 `node scripts/build.mjs --check` 验收。
>
> **保证边界**：我们只保证缺省配置（只改 `app/` 下本文允许的文件）下的构建与
> 发布正确；改 `shells/`、`scripts/` 就要自己维护。
> **发布只走 GitHub Actions（`app-release`，build 分支）**，不要在本地 build 后手工上传当正式发布。
> 测试/验收分层见 [`TESTING.md`](TESTING.md)；Apple 签名材料准备见 [`APPLE-SIGNING.md`](APPLE-SIGNING.md)。

## 零、只有在你自己维护仓库时：把门禁打开

> **GitHub 的 fork 不继承任何分支保护设置。** 你拿到的仓库，`main` 默认是完全
> 无保护的：CI 红了照样能合并，甚至能直接 `git push origin main`。
> （自动检查由 Studio 打开；**分支保护只能你自己设** —— GitHub 不允许我们改仓库设置。）

1. 仓库页 → **Settings** → **Rules** → **Rulesets** → **New branch ruleset**
2. Name 填 `protect-main`，Enforcement 选 **Active**，Target 选 **Include default branch**
3. 勾下面两项后 **Create**：
   - **Require status checks to pass** → 添加 `validate`、`web-contract`、`web-smoke`、`path-whitelist`（这些 job 名仍用于 build 分支）
   - **Block force pushes**

说明：

- 检查名要**先跑过一次**才会出现在搜索框里；搜不到就先提一个 PR 让它跑一遍。
- 建议同时勾 **Require a pull request before merging**，`Required approvals` 填 `0`：
  它能拦住"直接 push 到 main"，又不会卡住你自己。
- 以后若改了 job 名称，记得同步这里的 required 列表，否则 PR 会一直卡在
  `Expected — Waiting for status to be reported`。

### 0.1 public 还是 private？这次有实质差别

| fork 可见性 | 分支保护 | Actions 分钟数 | 建议 |
|---|---|---|---|
| **public** | ✅ 免费可用 | **不限** | 推荐，零成本就能有门禁 |
| private + Pro/Team | ✅ 可用 | 计入自己的配额 | 想保守时选 |
| private + 免费账户 | ❌ **不可用** | 2000 分钟/月 | 慎选：门禁降级为"提示" |

### 0.2 绑定到 Studio（可选，但推荐）

不想手改 `app/web/` 的，把仓库绑定到设计器：

1. CRM 后台 → **应用** → 〔连接仓库〕→ 授权 GitHub App。
   **不用先自己 Fork**：Studio 会先找有没有本模板的 fork，有就复用，没有就替你建一个
   （建在你刚授权的账号下），并替你打开自动检查。
2. 回 CRM → **应用** → 〔打开设计器〕→ 进入 `/edit/<draft>`
3. 在设计器里改完 → **发布**：Studio 写 `studio/app`，发布时生成 `studio/build/<content_sha>` 并打 `v*` tag；
   租户不需要开 PR、合并或点 GitHub。

约束（Studio 的围栏，也是 `path-whitelist` job 判的）：

| 分支前缀 | 可以改 |
|---|---|
| `studio/app` | `app/web/**`、`app/assets/**`、`app/settings.json`、`app.lock.json`（Studio 唯一写入） |
| `studio/build/*` | 相对 `main` 只允许 `app/**` + `app.lock.json` |
| 任何 studio 分支 | ❌ `shells/`、`scripts/`、`.github/`、`docs/` |

> Studio 会确保仓库存在（复用你的 fork，或建一个新的），发布在 build 分支四道检查全绿后打 `v*` tag；
> 它**不会删除或转移**你的仓库，也不会碰 `shells/`、`scripts/`。仓库始终是你的。
> **人机校验（Turnstile）与 App 无关**：模板永远不加载第三方脚本。

## 一、三步上线

```bash
# 1. 改配置（10 分钟）
vi app/settings.json

# 2. 换图标（可选换界面标记）
cp ~/my-icon.png app/assets/icon.png          # 1024×1024、无透明、≤ 1MB
cp ~/my-mark.svg app/assets/logo.svg          # 单色矢量，可选

# 3. 改界面（可选）
vi app/web/welcome.html
```

改完提交 → CI 四道门禁全绿 → 合并 → 出包。**不需要安装 Xcode / Visual Studio / Android Studio。**

> 一句话记住：**一个目录、一个配置、两张图、十页界面 —— 其余都是机器的事。**

## 二、你只需要改 `app/settings.json`

`icon` / `logo` **不在 settings 里**：图标固定 `app/assets/icon.png`，界面标记固定 `app/assets/logo.svg` 或 `logo.png`（二选一）。

```json
{
  "name": "星辰加速",
  "short_name": "星辰",
  "tagline": "一键连接，全球畅行。",
  "color": "#3b82f6",
  "theme": { "preset": "system", "colors": { "accent": "#0ea5e9", "background": "", "surface": "", "text": "" } },
  "links": {
    "terms": "https://example.com/terms",
    "privacy": "https://example.com/privacy",
    "support": "https://t.me/your_support",
    "website": "https://example.com"
  },
  "window": { "width": 420, "height": 800 }
}
```

> 模板里的 `app/settings.json` 默认填的是**平台公开页**（`www.clever-vpn.org` 的条款 / 隐私 / 联系 / 官网）；发布前必须改成你自己的。构建在 `RELEASE=1` 时如果发现 links 仍是模板默认值，会给出警告。

| 字段 | 必填 | 说明 |
|---|:--:|---|
| `name` | ✓ | 应用显示名（App 名称 / 窗口标题 / 欢迎页主标题）|
| `short_name` | ✓ | 桌面快捷方式、任务栏 |
| `tagline` | ✗ | 欢迎页副标题；空 ⇒ 不留空洞 |
| `color` | ✓ | 主色 `#rrggbb`；界面只通过 CSS 变量消费 |
| `theme` | ✗ | 主题模式（`system/light/dark`）+ 强调色/中性色；缺省 `system` + 空色 |
| `window` | ✗ | 桌面初始窗口 `{width,height}`（360–1280 × 600–1000）；缺省 420×800；手机满屏忽略 |
| `links.terms` / `.privacy` | ✗ | 条款 / 隐私；**上架任何商店都要求隐私政策** |
| `links.support` | ✗ | 客服入口（本地可得，登录不进去时也能用）；空 ⇒ 欢迎页 `?` 与账户「帮助与客服」都不出现 |
| `links.website` | ✗ | 官网；欢迎页页脚显示域名，账户「官网」可打开 |

> 字段语义以 `clever-vpn-docs` 的 `contracts/shared/app-json.md` 为准；本表只是操作索引。
> **白名单**：`settings.json` 不接受上表之外的任何字段，写错会直接构建失败。

### 不在 `settings.json` 里的东西

| 参数 | 在哪 | 谁来改 |
|---|---|---|
| `bundle_id.{android,ios,macos,macos_ex,windows}` | `app.lock.json` | 机器生成（Studio 首次发布时，**bundle_id 必须你确认**）；上架后不可改。`macos_ex` 是 macOS 直发版的包名，缺省 = `macos + ".ex"`（与商店版分开才能同机并存） |
| 闭源核心版本 | 平台维护（不在你改的文件里） | **你不要动** |
| cf-api 地址 | kit 内嵌 | —— |
| bridge 版本 | `scripts/lib/web-check.mjs`（闸门） | 平台维护，不要动 |

### 2.1 图标与界面标记

| | `app/assets/icon.png`（应用图标，固定） | `app/assets/logo.svg` 或 `logo.png`（界面标记，固定，二选一） |
|---|---|---|
| 用在哪 | 桌面 / 启动器 / 商店 | 欢迎页、登录页、顶栏 |
| 规格 | 1024×1024、PNG、**无透明通道**、≤ 1MB | SVG ≤ 256KB（推荐单色矢量）；PNG 必须正方形、≤ 256KB |
| 为什么 | App Store 拒绝带 alpha 的图标；Play 自适应图标前景会被裁 | 单色才能跟着主题染色；暗色下自动反白 |
| 各平台尺寸 | **CI 自动生成**，你只需要这一张 | 不需要多尺寸 |

仓库自带的 `app/assets/icon.png` 是占位图：本地构建只警告，**正式出包会失败**。
**icon / logo 的位置是固定约定，不写进 `settings.json`**（Contract 3 起）：图标就放 `app/assets/icon.png`；
logo 放 `app/assets/logo.svg` 或 `logo.png`（两个都在 ⇒ 构建失败；换格式时删掉旧的那个）。
没有 logo 文件就回落到图标（只准备一张 PNG 也能跑）；彩色 PNG 也可以当 logo，但暗色下不会被反白。

**各平台源图（可选）**：默认全部由 `icon` 派生。需要"每个平台不同图形"时，只放要覆盖的那几个；
**放进去就生效，删掉就回到派生**，不改 `settings.json`：

| 槽位 | 路径（相对 `app/`） | 规格 |
|---|---|---|
| Android 自适应 | `assets/platform/android/{foreground,background,monochrome}.png` | 432²、PNG（前景/单色可带 alpha；主体放中央 66.7%） |
| iOS | `assets/platform/ios/{icon,icon-dark,icon-tinted}.png` | 1024²、PNG、无 alpha（dark/tinted 缺省由系统推导） |
| macOS | `assets/platform/macos/icon.png` | 1024²、PNG、无 alpha |
| Windows | `assets/platform/windows/icon.png` | 1024²、PNG、无 alpha |

白名单之外的文件会让 `validate` 失败（`app.platform-assets`）；**整套 `AppIcon.appiconset` 不收**
（Xcode 14+ 从单张 1024 自动生成全部尺寸）。

## 三、`app/web/` 里可以改什么

| 可以改 ✓ | 不要改 ✗ |
|---|---|
| 页面结构、文案、图片、图标 | `bridge` 的方法名与参数结构 |
| 新增页面、动画、组件 | 直接调用原生 API（没有这个能力）|
| 请求你自己的后端的**已定义端点** | 自己发明端点/字段（`clients` 契约只加不改）|
| 8 个 CSS 变量（`app.css` 顶部）| 变量区外硬编码颜色（换品牌会失效）|

### 3.1 提交前先自己跑一遍（CI 会拦）

```bash
node scripts/build.mjs --check     # settings.json / 图标 / logo / app.lock.json
node scripts/check-web.mjs         # 14 条静态约束，逐条打印
node --test "test/*.test.mjs"      # 闸门与构建脚本自检
npx playwright test                # 页面点击流 + 三档视口 × 深浅主题截图 + 缓存/刷新/日志
```

build 分支的 `validate` / `web-contract` / `web-smoke` / `path-whitelist` 必须全绿。规则来自
`clever-vpn-docs` 的 `contracts/shared/app-studio-app.md` §4：

| 检查 ID | 规则 |
|---|---|
| `app.config` | `settings.json` 字段白名单、必填、`color #rrggbb`、`theme` 格式 |
| `app.icon` | 图标 1024² PNG、无 alpha、≤1MB |
| `app.logo` | logo 存在、PNG/SVG、≤256KB；PNG 正方形 |
| `app.platform-assets` | 平台源图（可选）：路径白名单、PNG、尺寸 / alpha 按槽位规格 |
| `web.limits` | 单文件 ≤1MB、总量 ≤8MB、≤200 文件、深度 ≤3、无 `.DS_Store` |
| `web.index` | `web/index.html` 存在 |
| `web.paths` | 相对路径、无 `..`、后缀在白名单 |
| `assets.no-external` | 不得引用任何外部 URL（CDN / 字体 / 图片 / import） |
| `bridge.methods` | 只调用 `bridge@5` 的 20 个方法（含 `storeProducts`/`storePurchase`/`storeFinish`/`storePending`）；不得直接碰原生注入点 |
| `bridge.state-on-load` | 加载后必须调一次 `state()`（事件不会重放） |
| `bridge.error-copy` | 5 个错误码都有用户可见文案 |
| `bridge.frozen-neutral` | `FROZEN` 必须中性（不得出现违规/封禁） |
| `brand.from-window-brand` | 品牌值只从 `window.BRAND` 读 |
| `brand.vars` | `app.css` 定义 8 个品牌变量，变量区外无 `#rrggbb` |
| `a11y.basic` | 每页有 `lang`、`viewport`、`img alt` |

> 静态检查只拦「一眼能看出的错」。点击流、console、三档视口截图由 `web-smoke` 判定；
> 失败时去 Actions 下载 `web-smoke-report`（截图在 `test-results/`）。

## 四、本地开发（不需要真壳）

```bash
node scripts/build.mjs          # 生成 app/web/_brand.js（不入库，必须先生成）
cd app/web && python3 -m http.server 8000
# 打开 http://localhost:8000/welcome.html
```

- 浏览器里没有壳 ⇒ `sdk/web/shell-guard.js`（构建注入）fail-closed：页面显示“缺少系统组件”，**不能连接**。正式 App 必须有壳。
- 想看「过期 / 冻结 / 慢网 / 断网 / 空线路」这些边缘态，注入仓库里的模拟壳
  `shells/mock/bridge.js`（Studio 预览与 `web-smoke` 用的就是它）。
- 登录/购买需要真 CRM：`app.lock.json.crm` 由 Studio 写；直接 fork 时按 `app-json` 契约维护
  `node scripts/build.mjs`（`window.BRAND` 是构建期常量，改完必须重建）。
- 测试用模拟壳 + 假 CRM（`test/harness.mjs`）；`scripts/*.mjs` 仍然零依赖。

## 五、不要做的事

| ✗ | 原因 |
|---|---|
| 在 UI 里判断"能不能连" | 授权在服务端；UI 判断只会出错 |
| 把显示缓存当作连接/授权依据 | 缓存只用于显示；连接看 `state()`，激活/报价/下单/支付轮询/领取/兑换/登录走原始接口 |
| 按时间清空或自动刷新 CRM 缓存 | 它是 app 本地展示缓存；只在业务失效或用户刷新时同步，时间只提示“可能不是最新” |
| 修改 `bridge` 契约 | 会破坏其它租户的模板兼容性 |
| 在 `app/web/` 引用外部 CDN 脚本 | `web-contract` 会拦下（离线必须可用） |
| 把 `code`（激活码）展示/写日志/拼进 URL | `clients` §5：它不是秘密，但永远不该被看见 |
| 自己拼套餐规格 / 算价 / 算可买性 | 卡片只渲染 `/plans` 给的 `specs/cta/buyable/reason` |

## 六、构建产物

```
dist/
├── web/            UI（含注入的 _brand.js 与 _brand-logo.<ext>）
├── icon.png        唯一的图标输入（各壳的 ci 从它生成平台图标）
└── manifest.json   品牌 / 版本 / CRM 地址 / bundle_id / 构建时间（壳读 base 与包名）
```

平台安装包由 `shells/` 的构建产出（Windows `msi`、macOS `dmg`、Android `apk`/`aab`、iOS `ipa`），
**由 GitHub Actions 生成并在 Release 里提供下载**：Actions → `app-release` → Run workflow，
`platform` 选 `android` / `apple` / `windows` / `ios`（`all` = 所有已实现的平台）。
显式选一个还没落地的平台会**直接失败并告诉你缺什么**（不会建出没有资产的 release）。

iOS **只有商店渠道**：产物是 `.ipa`，只能走 App Store Connect / TestFlight；没有 `APPLE_IOS_*`
签名材料时构建只做 unsigned archive 验证编译，不出 IPA，`all` 也会跳过它。

Windows 的产物是 **3 个架构的 MSI**（x64 / x86 / ARM64）+ 一个 `Setup.exe`；`Setup.exe` 会按机器架构
下载并安装对应的 MSI。自动更新/自己托管 CDN 时，把 3 个 MSI 传到同一目录并把
`WINDOWS_DOWNLOAD_BASE_URL` 设成那个目录。上架 Microsoft Store 还需要 Partner Center 的
Identity Name / Publisher（配成 `WINDOWS_STORE_*` 变量），才会额外产出 `.msixbundle`。

Android 的产物是**两个 ABI 的 APK**（arm64-v8a / armeabi-v7a）+ 一个 `.aab`。Play 上传是**可选**的：
配了 `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON_BASE64` 就自动传到 Play（默认 `internal` 轨道）；
没配就下载 Release 里的 `.aab`，在 Play Console **手工上传**。前提是先配 `ANDROID_KEYSTORE_*` 完成签名。
细节见 [`RELEASE.md`](RELEASE.md)。

## 六点五、商店内购：商店价只用于商店支付

App Store / Google Play 分发的版本，数字商品必须走各自内购。App 会按**安装来源**识别：

- iOS / TestFlight → Apple；macOS MAS（有 App Store receipt）→ Apple；macOS 直发 → Web；
- Android 从 Google Play 安装（installer = `com.android.vending`）→ Google Play；侧载/直装 → Web；
- Windows / 浏览器 → Web。

商店模式下：

- **不显示 Plan 价**（CRM 的 `price_minor` / `display_price_minor` 仍只服务网页收银台），
  显示 StoreKit / Play Billing 返回的本地化商店价（`displayPrice` / `formattedPrice`），原样展示、不换算。
- 商店商品由租户在 App Store Connect / Play Console 创建，把商品 ID 填到 CRM 套餐的
  `store_product_id.apple` / `.google`；哪个平台没填，该套餐在该商店就不可买。
- 商店内购没有网页促销/划线价；支付页是最终价格。
- 商店版本**不出现网页收银台/支付链接**；识别失败时显示不可购买并重试，不回退 Web。
- 支付流程：客户端完成 StoreKit/Play 支付 → 把收据交 CRM → CRM 回源 Apple/Google 验证
  （商品、账号、金额以商店为准）→ 同一个发货函数下发权益；Apple 客户端 finish，Google CRM consume。
- 本模板按 CRM 的一次性商品模型：不做自动续订、Restore、商店侧升降级。

升级模版（左上角菜单 → 模版版本）会同步**未被你改过**的标准页面；`plans.html` 里有商店支付分支，升级后预览/试运行切 Apple/Google 才会显示商店价和商店按钮。若你改过 `plans.html`，升级会提示需手动处理，不会覆盖。

Studio 的预览/试运行可以在工具栏切换 Web / Apple / Google：预览全 mock；试运行只有 Web 走真 CRM，
商店通道只做界面预览（浏览器没有 StoreKit/Play，真实商店支付请用 TestFlight / Play 内测验证）。

## 七、发布前清单（上架商店那一次）

- [ ] `links.privacy` 已填，且不是平台默认（Apple / Google 都要求）
- [ ] `links.terms` 已填，且不是平台默认（有自动续订内购时必须）
- [ ] `links.support` 已填，且不是平台默认（审核会点"需要帮助"）
- [ ] `links.website` 已换成你的品牌站（或明确留空）
- [ ] `app/assets/icon.png` 是最终图标（无 alpha、1024²）
- [ ] `app.lock.json` 的 `bundle_id` 是**你拥有的域名**，四端一致；`macos_ex`（直发）默认 `macos + ".ex"`
- [ ] `app.lock.json.crm` 指向你的 CRM，且 `GET /meta` 能返回同一个 `crm_id`
- [ ] App Store / Play 商品已创建并可用，CRM 套餐的 `store_product_id` 与商品 ID 一致；商店价已核对
- [ ] 商店渠道的构建里没有网页收银台/外链（App 会自动隐藏，仍建议真机点一遍）
- [ ] 跑一遍 `node scripts/build.mjs --check`（`RELEASE_TAG=v1.0.0 node scripts/build.mjs --check` 会按出包口径卡）
