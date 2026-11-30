# 协作规则

## 分支与合并

- **禁止直接推 `main`**（本地钩子会在 `pre-push` 拦下）。
- 一个改动 = 一个 feature 分支 + 一个 PR。
- 分支命名：`feat/xxx`、`fix/xxx`、`chore/xxx`。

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
| `shells/`、`scripts/`、`app.lock.json` | 需维护者审核（见 `CODEOWNERS`）|

## 发布

发布统一走 Actions → **release**（`workflow_dispatch`）：

- `platform` ⇒ 选 `all` / `web` / `android` / `apple` / `windows`；
  `all` 构建所有已实现的平台，显式选未实现的平台会直接失败（不建空 release）
- `tag` 留空 ⇒ 自动取最新 release 的 `patch + 1`（如 `v1.2.3` → `v1.2.4`）
- 指定 `tag` ⇒ 用你给的版本
- 统一 `v` 前缀

各端构建入口与所需 Secrets 见 [`docs/RELEASE.md`](docs/RELEASE.md)。

## 校验门禁

PR 必须通过 `validate` 工作流：

- `app/settings.json` 必填字段齐全、白名单内、格式合法（`color` / `crm.base` / `crm.id`）
- `app.lock.json` 结构合法（`template` + `studio` + 四端 `bundle_id` + `crm`）
- `app/assets/icon.png` 为 1024×1024、无 alpha、≤ 1 MB
- `app/web/index.html` 存在
- `app/web/` 不得引用外部 http(s) 脚本/样式（必须自包含）

## 版本对齐

- 外层版本（tag）统一管理 UI + 三端壳。
- 闭源核心版本由平台维护，集中在 `shells/versions.json`（各壳的 ci 脚本读自己那一项）。
- 桥的版本只有一个：`scripts/lib/web-check.mjs` 的 `BRIDGE_VERSION`，与 `docs/BRIDGE.md` 由测试钉死。
