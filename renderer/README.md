# renderer

`clever-vpn-app` 的共享 settings/品牌渲染器，**真源**。

- `index.mjs`：零依赖、纯 ESM、无 Node API；app 构建与 studio 预览共用。
- `index.d.ts`：给 studio 同步副本的类型声明。
- app 构建：`scripts/build.mjs` import 本地 `renderer/index.mjs`。
- studio：`npm run render:sync` 同步到 `src/render/app-render.mjs`；`render:check` 盯漂移。
- 设计/构建分支只 overlay `app/**`，根目录 renderer 来自 `main`，studio 设计改不到。

P0 收口品牌 `_brand.js`；P1 已扩 `settings.theme`（preset + accent/background/surface/text），`_brand.js` 同时注入 `window.SETTINGS`；`settings.copy` 等受控文案字段另立契约。
