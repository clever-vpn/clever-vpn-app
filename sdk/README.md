# App SDK 类型

- `app-api.d.ts`：`window.Api` 原始 CRM 真值/命令接口。
- `app-data.d.ts`：`window.AppData` 展示数据标准接口（页面只依赖它）。
- `bridge.d.ts`：`window.bridge` 的 bridge@3 契约。

这些文件不进入 `app/web/` 产物，也不同步到租户草稿；由 app-studio 的 `sdk:sync`
复制到其 AI 知识包。实现文件 `app/web/api.js`、`app/web/data.js`、
`app/web/bridge.js` 在 studio 只读。
