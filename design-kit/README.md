# Design Kit：设计工具用 mock runtime

这是给设计工具（DSH design studio / Stitch 等）使用的**设计态运行时**。设计页面可以完全自由地决定页面、路由、布局和资源，只需调用与生产相同的接口：

- `window.Api`、`window.AppData`、`window.bridge`
- `query ?mock=<state>` 切换完整语义状态
- `window.__DESIGN_KIT_STATE` 返回当前状态名

## 使用

在设计页面中先加载 `design-kit/mock-runtime.js`，再用页面自己的脚本调用接口。

```html
<script src="design-kit/mock-runtime.js"></script>
<script>
  if (!Api.hasToken()) {
    // 设计自己的登录/欢迎页面路由，例如 location.replace('login.html')
  }
  AppData.subscription.get().then((result) => {
    // 设计页面自己决定渲染方式
  });
</script>
```

生产环境不会加载这个 mock runtime：App Studio 换成真实 `bridge` / `Api` / `AppData`，设计页面的接口调用保持不变。

## 状态

完整状态见 [states.json](states.json)。通过 `?mock=` 选择：

- `anonymous`、`active`、`no-subscription`、`provisioning`、`expired`、`exhausted`、`frozen`
- `session-invalid`、`network-down`、`lines-empty`
- `connecting`、`connected`、`connect-error`

`active` 等状态会设置本地登录 token；`session-invalid` 保留 token 但让 CRM 返回 401。连接状态页面可在加载后自动连接（`connecting` / `connected` / `connect-error`），设计工具也可以自行调用 `bridge.connect()`。

设计页要自己覆盖需要的页面和路由（包括登录、欢迎、错误、返回等）；App Studio 不会用基础 App 页面补位。

入口默认是 `index.html`；如果入口不叫 `index.html`，在设计项目根放 `design-entry.json`（`{"entry":"<页面路径>"}`）。平台最终只生成一个入口跳转页，不改设计页面名。

最终页面必须通过 `Api` / `AppData` / `bridge` 的真实状态决定展示和跳转；`?mock` 和 `window.__DESIGN_KIT_STATE` 只用于设计预览。

这是设计时的 mock，不包含真实网络、真实壳或真实租户数据；App Studio 的最终生成必须接真实 runtime，并移除 mock-runtime.js。
