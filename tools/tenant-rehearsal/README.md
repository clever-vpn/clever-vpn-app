# tenant-rehearsal

在**测试 fork** 上演练 `app-validate` / `app-release` 的调试工具。

> 这是开发/验收工具，不是正式构建入口。
> 正式脚本仍在 `scripts/`，workflow 在 `.github/workflows/`；本目录不参与 app 构建。

## 为什么不在 `scripts/`

`scripts/` 是正式构建/CI 契约，任何改动都会影响所有租户。
`tools/tenant-rehearsal/` 只被人工执行，失败不影响 CI，也不进入 `dist/`。

## 前置条件

1. `gh` 已登录到测试 fork 所属账号；
2. 目标是 `clever-vpn/clever-vpn-app` 的 fork，**不能是基库**；
3. 测试 fork 已打开 Actions；
4. 测试 fork 已配置：

Variables：

```text
APPLE_TEAM_ID
APPLE_ASC_KEY_ID
APPLE_ASC_ISSUER_ID
```

Secrets：

```text
APPLE_CERT_P12_BASE64
APPLE_CERT_PASSWORD
APPLE_PROFILE_APP_BASE64
APPLE_PROFILE_SYSEXT_BASE64
APPLE_ASC_KEY_P8_BASE64
```

5. 测试 Apple App ID/profile 与 `--bundle-base` 对应：
   - App：`<bundle-base>.ex.standalone`
   - 系统扩展：`<bundle-base>.ex.system`
   - App Group：`<TEAMID>.group.<bundle-base>.ex`

## 用法

dry-run（默认，macOS）：

```bash
node tools/tenant-rehearsal/rehearse-tenant.mjs \
  --repo wubolin/clever-vpn-app
```

指定测试 Bundle/CRM：

```bash
node tools/tenant-rehearsal/rehearse-tenant.mjs \
  --repo wubolin/clever-vpn-app \
  --bundle-base com.wubolin.clevervpn.test \
  --crm-base https://bolinwu.clever-panel.win \
  --crm-id 594e4145-995a-4d7b-b992-0f8926b4f438 \
  --platform apple \
  --dry-run
```

正式测试 release：

```bash
node tools/tenant-rehearsal/rehearse-tenant.mjs \
  --repo wubolin/clever-vpn-app \
  --bundle-base com.wubolin.clevervpn.test \
  --crm-base https://bolinwu.clever-panel.win \
  --crm-id 594e4145-995a-4d7b-b992-0f8926b4f438 \
  --tag v0.0.1 \
  --release --allow-release
```

## 两种模式

### `--mode studio`（默认）

尽量模拟 app-studio：

1. `studio/app` orphan 设计分支，只含 `app/**` + `app.lock.json`；
2. build tree = `main` 树 + 设计 overlay；
3. build commit parents = `[main, designCommit]`；
4. 在 `studio/build/rehearsal-*` 上跑 `app-validate` / `app-release`。

### `--mode simple`

直接在 `main` 上建 build 分支，只改 `app.lock.json`：

- 更快；
- 用于只验证 app-release 链路；
- 不验证 Studio 的 app/** overlay。

## 安全检查

- 拒绝基库 `clever-vpn/clever-vpn-app`；
- 要求目标仓库是基库 fork；
- 默认 `--dry-run`；
- 正式 release 必须同时传 `--release --allow-release`；
- tag 必须 `vX.Y.Z`；
- 不会写 Secrets/Variables。

## 产物与校验

脚本会：

- 下载 Actions artifacts；
- 检查 dry-run 没有 tag/Release；
- 正式 release 检查 tag 是否指向 build commit、Release assets 是否存在；
- 打印 `dist/manifest.json` 的 version/bundle/crm。

## 清理

默认保留远端 rehearsal 分支，便于排查。

成功后删除分支：

```bash
--cleanup
```

不会自动删除 tag/Release；需要时手工处理。

## 注意

- 脚本只验证 app-release / app-validate 链路；
- 不替代 Studio 的 `content_sha`、`release_key`、幂等和 Secrets 自动写入；
- macOS runner 排队被 GitHub 取消时，属于 runner 容量问题，不是脚本失败；
- 正式租户发布仍应走 app-studio。
