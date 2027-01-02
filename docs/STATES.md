# 会话 / 订阅 / 激活 / 连接状态模型

状态层不能揉成一个布尔值。`session`、`subscription`、`activation`、`connection` 各自有来源；`entitlement` 是派生值。本文是 `app/web`、`sdk/web`、`design-kit` 的共同口径。

## 1. 层与来源

| 名称 | 取值 | 来源 |
|---|---|---|
| `session` | `signed-out` / `signed-in` / `invalid` | `Api.hasToken()`；`invalid` 是本地有 token 但 CRM 返回 401 |
| `subscription` | `unknown` / `none` / `provisioning` / `active` / `inactive` + `reason` | CRM `/subscription`；`reason=expired|frozen`；`active` + `accelerated_exhausted=true` = 加速流量用完（只擋加速線）；AppData 缓存是最后已知值 |
| `activation` | `unactivated` / `activated`（+ 当前 code） | `bridge.state().activated` / `bridge.activation()` |
| `connection` | `disconnected` / `connecting` / `connected` / `error` + errorCode | `bridge.state()` |
| `overlays` | `crm: ok|unreachable`、`lines: available|empty` | CRM 可达性、壳线路 |

订阅 API 只有 `status`（`none` / `provisioning` / `active` / `inactive`）和 `reason`；**不存在 `status=expired`**。到期、流量用完、冻结都是 `status=inactive` + 对应 `reason`。

## 2. entitlement 派生

1. `session = signed-out | invalid` → `none`。
2. 否则 `subscription = active` → `active`。
3. 否则 `subscription = unknown` → `unknown`。
4. 其余（`none` / `provisioning` / `inactive`）→ `none`。

`overlays.crm = unreachable` 只表示这次无法刷新，**不改变 entitlement**。CRM 不可达时用最后已知订阅（AppData 缓存）：有缓存 active 仍是 active；没有已知订阅才是 unknown。只信任本次新鲜 `/subscription` 返回的 `code` 作为激活输入。

## 3. 激活与会话丢失

- 激活码是客户级凭证，`bridge.activate(key)` 的 key 来自 `/subscription.code`；不展示、不记录、不落盘、不拼 URL。
- 激活独立于订阅：订阅非 active **不** `deactivate`；Web 只在连接按钮处阻止 connect。已有连接也不因订阅变化主动断开，由 VPN server 许可校验最终决定。
- 会话丢失才撤销激活：启动无 token、401、显式退出、token 换身份。`sdk/web/api.js` 清 token/缓存，按需 `disconnect`，再 `deactivate`。
- `bridge@6` 提供 `activation()` → `{ activated, key }`。页面在连接/登录/支付后同步时，先比较 `key` 与当前订阅 `code`：相同就跳过 `activate()`，避免无谓的 cf-api 激活通信；不同或未激活才调用。

## 4. Web 连接门禁

三层，缺一不可：

1. **shell/kit**：未激活时 `connect()` 被拒绝。
2. **Web**：已知订阅非 active（本次新鲜响应或缓存）时，不调用 `bridge.connect()`；显示服务端订阅文案与续费/升级/客服出口。不要自动跳转。
3. **VPN server**：许可校验，最终拒绝。Web 的判断只是呈现层门禁。

CRM 不可达时：

- 缓存 active → entitlement active；壳已激活则可连接，否则没有 code 无法激活。
- 缓存非 active → 不连接并提示；不撤销激活。
- 无缓存 → entitlement unknown；壳已激活时按离线回退连接，否则不能激活/连接。

连接预检顺序：壳状态 → 线路 →（CRM 可达时）刷新原始订阅 → active 且有 code 时按需激活 → `connect()`。`Api.available()` 为 false 时跳过 CRM 预检。

## 5. 页面实现

- `app/web/ui.js` 的 `UI.ensureActivation(code)` 统一做 code 比较/按需激活/必要时 disconnect；基础页的登录、账户刷新、支付成功、连接预检复用它。
- `sdk/web/api.js` 只做会话丢失撤销，不因订阅状态变化撤销，也不自动激活。
- `design-kit/states.json` 的 profile 使用同一模型；`network-down` 带缓存 active，`network-down-unknown` 无缓存；`expired/frozen` 保持 activated；`exhausted` 是 `active + accelerated_exhausted`（普通線仍可連），`session-invalid` 为撤销激活的 401 过渡档。

## 6. 不做

- 不因订阅非 active 主动断开、deactivate 或强制断流；不实现服务端强制断流/许可再校验。
- 不自动 `activate`；不按本地 `expires_at` 自动撤销。
- 不把 kit 的 `UserInfo` 整体暴露给页面；只新增 `activation()`。
