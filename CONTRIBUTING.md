# 协作规则

## 环境

- Node.js 22（见 `.nvmrc`）；构建脚本零依赖，冒烟测试用 Playwright（`npm ci` 安装）。
- 不需要本地装壳工具链，各端构建都在 GitHub Actions 上跑。

## 分支与合并

- **禁止直接推 `main`**：GitHub 上 `main` 要求 PR + 状态检查；本地钩子也会在 `pre-push` 拦下。
- 一个改动 = 一个分支 + 一个 PR。
- 分支命名：`feat/xxx`、`fix/xxx`、`docs/xxx`、`chore/xxx`。

先启用本地钩子：

```bash
git config core.hooksPath .githooks
```

## 提交信息

Conventional Commits，**中文描述**，合并后带 PR 号：

```
feat(web): 节点列表按延迟排序
fix(bridge): state() 在隧道未启动时返回 disconnected
chore(kit): 升级 android-kit 到 2.1.4
```

类型：`feat` `fix` `chore` `docs` `refactor` `test` `perf`。

## 目录所有权

| 目录 | 谁能改 |
|---|---|
| `app/`（`settings.json`、`assets/`、`web/`） | 租户 / 任何贡献者 |
| `docs/` | 任何贡献者 |
| `shells/`、`scripts/`、`sdk/`、`.github/`、`app.lock.json` | 需维护者审核（见 `CODEOWNERS`）|

## 校验门禁

PR 跑 `template-validate` 工作流，`main` 上这四个检查是必需的：

- `validate`：`node scripts/build.mjs --check` —— `app/settings.json` 必填字段齐全、白名单内、
  格式合法（`color #rrggbb`、`theme`）；`app.lock.json` 结构合法（`template` + `studio` + 四端
  `bundle_id` + `crm`；`crm.*` 在 `app.lock.json`，不在 `settings.json`）；`app/assets/icon.png`
  为 1024×1024、无 alpha、≤ 1 MB；`app/web/index.html` 存在；`app/web/` 不引用外部 http(s) 脚本/样式
- `web-contract`：`node scripts/check-web.mjs` —— 静态契约（字段白名单、bridge 方法白名单、
  相对路径、a11y 等）
- `web-smoke`：Playwright 冒烟（页面 × 视口 × 主题、点击流、错误码、品牌替换、无 console error）
- `path-whitelist`：按 ref 判允许路径（`studio/app` 设计、`studio/build/*` 构建），越界即失败；
  非 studio 分支只提示不拦截

本地等价命令：`npm ci && node scripts/build.mjs --check && node scripts/check-web.mjs && npm test && npx playwright test`。

## 发布

发布统一走 Actions → **app-release**（`workflow_dispatch`）：

- `platform` ⇒ `all` / `android` / `apple` / `windows` / `ios`；`all` 构建所有已实现的平台，
  显式选未实现的平台会直接失败（不建空 release）；`web` 不是平台，`dist/web` 是各壳的共同输入
- `channel` ⇒ `direct`（Developer ID DMG）/ `store`（MAS pkg + TestFlight）/ `all`
- `tag` 留空 ⇒ 自动取最新租户 tag 的 `patch + 1`（如 `v1.2.3` → `v1.2.4`）；指定 `tag` ⇒ 用你给的版本
- `dry_run` ⇒ 不建 tag/Release（store 渠道仍会上传 TestFlight）
- 统一 `v` 前缀；`template-vX.Y.Z` 是上游模板基线（`template-release`），不参与租户版本 bump

各端构建入口与所需 Secrets 见 [`docs/RELEASE.md`](docs/RELEASE.md)。

## 版本对齐

- 外层版本（tag）统一管理 UI + 三端壳。
- 闭源核心版本由平台维护，集中在 `shells/versions.json`（各壳的 ci 脚本读自己那一项）。
- 桥的版本只有一个：`scripts/lib/web-check.mjs` 的 `BRIDGE_VERSION`，与 `docs/BRIDGE.md` 由测试钉死。

## 安全

安全漏洞**不要开公开 issue**，按 [`SECURITY.md`](SECURITY.md) 私下报告。
