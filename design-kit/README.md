# Design Kit v3：设计工具资源包

这是 `clever-vpn-app` 在 **`template-v*` 平台发布**时生成的设计态资源包，给 DSH design studio / Stitch 等外部设计 AI 使用。它**不是 App 运行时**，也不是 App Studio 的内部交付物。

版本化地址：`<DESIGN_KIT_BASE_URL>/<platform-ref>/manifest.json`。设计 AI 应先按草稿平台版本读取 `manifest.json`，不要读无版本的 latest。manifest 带 `platformRef / platformSha / bridge / version` 和每个文件的 SHA-256。

## 阅读顺序

1. `manifest.json`：确认平台版本、读取清单和哈希。
2. `README.md`：理解使用边界和覆盖要求。
3. `states.json`：会话/订阅/激活/连接/权益的语义、17 个命名 profile、必须覆盖的 UI 状态。
4. `flows.json`：登录、连接、线路、订阅、购买、账户、礼包、设置等动作的调用/成功/失败/下一步。
5. `reference.json`：bridge/Api/AppData 方法、字段字典、可选性、服务端文案和错误码。
6. `fixtures.json`：按需读取的共享数据样例、profile 引用和边界 examples。
7. `mock-runtime.js`：**只加载，不阅读源码**；仅用于页面预览。

字段级语义以 `reference.json` 为准；fixtures 只解释“这个样例是什么、什么时候用”。最小设计阅读集是 README + states + flows + reference；网络/文件读取不可用时，向用户索取该版本的 design-kit 资源包附件。

## 设计边界

- 页面、路由、布局、视觉、资源、页面文件名由设计决定；本包不规定页面名/数量/路由，不要求沿用基础 App 的页面。
- 设计必须覆盖登录、订阅、连接、线路、错误、空态、离线、会话失效等状态；平台不会用基础 App 页面补位。
- 平台约束：WebView 静态 HTML/CSS/JS，离线可用，不引用外部 CDN/在线字体/在线图片/在线脚本；单文件 ≤ 1 MB、总量 ≤ 8 MB、≤ 200 文件、目录深度 ≤ 3。
- 订阅 API 形状是 `status` + `reason`：`active`、`none`、`provisioning` 或 `inactive` + `reason=expired|frozen`；不存在 `status=expired`。加速流量用完仍是 `status=active` + `accelerated_exhausted=true`（只擋加速線，普通線仍可用）。
- 订阅非 active 只阻止 Web `connect`，**不撤销壳激活**；会话丢失（启动无 token、401、显式退出、token 换身份）才清 token/缓存、断开并撤销激活。
- CRM 不可达时按最后已知订阅缓存判断；有缓存 active 就保持 active，只有没有缓存且无法刷新时才是 unknown。已有连接不因订阅变化主动断开。
- 激活码只用于 `bridge.activation().key` 与新鲜 `/subscription` code 比较；相同跳过 `activate`，不同或未激活才激活。code 不得展示、记录、落盘或进 URL。server license 是最终校验。
- 最终页面必须使用 `Api` / `AppData` / `bridge` 的真实状态；`?mock` 和 `window.__DESIGN_KIT_STATE` 只用于设计预览。最终 App 不引用 `mock-runtime.js`。

## 支付渠道：Web / App Store / Google Play

- 渠道由 `bridge.capabilities().store` 决定，不由页面或用户选择：`null` → Web；`apple` / `google` → 商店。壳存在但 `capabilities()` 失败时显示错误/重试，**绝不回退 Web**。
- **Web 模式**：展示 CRM Web 套餐；价格用 `display_price_minor` / `price_minor`，支付方式用 `payment_methods`；`Api.quote` → `Api.createOrder` → `Api.order` 轮询。不使用商店商品或商店购买。
- **商店模式**：套餐元数据仍来自 `AppData.plans`，但只把有 `store_product_id[store]` 且 `bridge.storeProducts` 返回商品的套餐作为可购买项；价格只用商店 `displayPrice`，不显示 CRM 价格/促销/`payment_methods` 或网页支付链接。没有对应商品的套餐隐藏或禁用并标明未上架。
- **商店购买**：`AppData.me.get` 取得 `me.user.uuid` 作为 `accountToken` → `bridge.storePurchase` → 取消是正常结果 → `Api.iapOrder` → `paid` 或轮询 `Api.order`；Apple 只在 CRM 确认 `paid` 后 `storeFinish`，Google 由 CRM consume（`storeFinish` no-op）。进入商店套餐页用 `bridge.storePending` 补交未完成交易。
- `fixtures.environments` 提供 `web` / `apple` / `google` 三种渠道样例，`catalog.storeProducts.*` 提供商店价；`flows.groups.payment` 与 `reference.paymentChannels` 是规则来源。

## 运行时与状态预览

```html
<script src="mock-runtime.js"></script>
<script>
  // 设计页面自己的路由和渲染；这里只调用与生产相同的接口。
  AppData.subscription.get().then((result) => {
    // result.data / result.error / result.meta
  });
</script>
```

- `mock-runtime.js` 暴露与生产相同的 `Api`、`AppData`、`bridge`；`window.__DESIGN_KIT_PROFILES` 和 `?mock=<state>` 用于预览。
- 入口默认 `index.html`；入口不同则在设计项目根放 `design-entry.json`（`{ "entry": "<页面路径>" }`）。平台最终只生成入口跳转页，不改设计页面名。
- 最终 App 会移除 mock runtime 和基础 App 页面；设计需自己覆盖所有需要的页面。

## 文件

| 文件 | 用途 |
|---|---|
| `manifest.json` | 平台版本、阅读角色、文件清单/哈希 |
| `states.json` | 17 个命名 profile 与 UI 覆盖要求（`design-mock@3`） |
| `flows.json` | 能力/动作/事件流（`design-flows@1`） |
| `reference.json` | bridge@6 / Api / AppData 方法与字段字典（`design-reference@1`） |
| `fixtures.json` | 共享 catalog + profile 引用 + environments（web/apple/google）+ examples（`design-fixtures@1`） |
| `mock-runtime.js` | 设计态运行时；只加载，不阅读源码 |

`mock-data.json` 与按 profile 复制的全量快照已移除；不要再引用。fixtures 的 `catalog` 只出现一次共享数据，`profiles` 用 `ref` 引用；`source=fresh|cache|unavailable` 表示本次读取、缓存或读取失败且无数据；`error` 是资源 `get()` 失败的错误码，消息和状态见 `reference.json`。`profilesAreExamples=true` 表示 17 个 profile 是覆盖集，不是全部 UI 状态；`requiredUiStates` 列出 loading/refreshing/submitting/empty/error/offline/session-lost/payment-channel/store-unavailable/store-cancelled 等必须设计的交互态。

`states.json` 的 `preview`、`fixtures.json` 的样例值和 `bridge.state` 的计时/累计字段只用于设计预览；不要写死到最终页面。
