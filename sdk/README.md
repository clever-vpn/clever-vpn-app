# App SDK

- `web/api.js`：`window.Api` 原始 CRM 真值/命令 + 内部展示缓存。
- `web/data.js`：`window.AppData` 展示数据标准接口（页面只依赖它）。
- `web/shell-guard.js`：无壳时的 fail-closed 守卫（不模拟连接）。
- `app-api.d.ts`：`window.Api` 类型。
- `app-data.d.ts`：`window.AppData` 类型。
- `bridge.d.ts`：`window.bridge` 的 bridge@4 类型。

`web/` 是平台实现，构建时注入 `dist/web`；不进入 `app/web`、租户设计分支或 `content_sha`。
类型由 app-studio 的 `sdk:sync` 复制到其 AI 知识包。
