# Design-kit 发布

Last updated: 2027-01-02

> 跨产品契约见 `clever-vpn-docs` 的 `design-kit`（本仓只放指针和实现说明）。
> design-kit 是**设计时资源**；App Studio 只消费公开 URL，不保存副本，实现 AI 不读取它。

## 谁发布

- 唯一发布者是 `template-release`（上游 `template-v*`），不是租户 `app-release` 的 `v*`。
- 当前已发布的 `template-v1.0.*` 不含 design-kit；首批目录由包含 design-kit v3 的新模板版本产生。旧版本不能回退最新 kit，只能升级或显式回填经过验证的兼容 kit。
- 工作流顺序：创建 `template-v*` tag → 构建 design-kit → 上传 R2/index → 创建 GitHub Release。
- 除派生的 `design-kit.zip` 可在发布后补发外，每个版本目录不可变；同版本已存在时只允许哈希一致地跳过，内容不同必须失败。
- 内容覆盖套餐支付渠道：Web 与 App Store/Google Play 由 `capabilities.store` 分流；商店只展示商店套餐/商店价并走 `storePurchase`/`iapOrder`，商店模式不回退网页收银台。
- 公开文件：`README.md`、`states.json`、`flows.json`、`reference.json`、`fixtures.json`、`mock-runtime.js`、`manifest.json`，以及派生的 `design-kit.zip`；内部 probe/demo/脚本不发布。
- `manifest.json` 带 `platformRef / platformSha / bridge / version`、文件哈希和阅读角色。
- 每次发布还更新 `<base>/index.json`，供 App Studio 校验草稿的平台版本。

## design-kit.zip（派生下载包）

- 每个已发布版本可在 `<platformRef>/design-kit.zip` 提供下载包：根目录为 `manifest.json` 与 `manifest.files` 的相对路径；内容字节与 R2 原档一致，不新增设计语义。
- `template-release` 在上传 R2 后调用 `scripts/publish-design-kit-archive.mjs` 生成发布；补发用 `.github/workflows/design-kit-archive.yml`（可带一个 platform_ref，留空 = index 里所有版本）。
- 可对已发布版本补发：只新增该派生对象，不改 manifest 和其他 files 字节；已存在时只有字节一致才跳过，否则失败。
- 生成脚本从公开 R2 读 manifest/files 并核对 bytes/sha256；zip 固定 mtime，同一份输入输出字节相同。
- `design-kit.zip` 不是 `manifest.files` 的一员；设计 AI 有网时仍读 manifest 与六个文件。

## 公共地址与 R2

- bucket：`DESIGN_KIT_R2_BUCKET`（示例 `clever-vpn-design-kit`）。
- 公共 base：`DESIGN_KIT_PUBLIC_BASE_URL`（例如 `https://design-kit.clever-vpn.org`）。
- 对象路径：`<platformRef>/...`；`index.json`；不提供 latest 或无版本入口。
- bucket 需要公开读、自定义域名和 CORS（设计工具跨域 GET/HEAD）；写入只走 workflow。
- R2 基础设施一次性配置（bucket、custom domain、CORS、bucket-scoped token）不在发布 workflow 内创建。

## 凭证（Bitwarden SM）

与 app-studio 的发布模式一致，**Bitwarden Secrets Manager 是唯一密钥来源**：

| GitHub Actions | 值 |
|---|---|
| secret `BW_SM_ACCESS_TOKEN` | Bitwarden SM machine access token |
| variable `BW_SECRET_ID_DESIGN_KIT_R2_API_TOKEN` | Bitwarden 条目 UUID（值是一把 **只限 design-kit bucket** 的 R2 API token） |
| variable `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account id（非敏感） |
| variable `DESIGN_KIT_R2_BUCKET` | bucket 名（非敏感） |
| variable `DESIGN_KIT_PUBLIC_BASE_URL` | 公共 base（非敏感） |

- `template-release.yml` 先校验 UUID，再用 `bitwarden/sm-action@v3.0.0` 把 R2 token 载入为 `CLOUDFLARE_API_TOKEN`；只有发布 smoke/build 通过后才上传。
- 不要把 R2 token 写入 GitHub Secrets、源码、R2 对象、manifest、日志或 App Studio。
- 不要复用 App Studio 的 Cloudflare token；design-kit token 只授予这个 bucket。
- 轮换在 Bitwarden 修改条目；GitHub 的 UUID 引用不变。
- 租户 `app-release` 的签名材料是租户/fork 自有 secrets，不属于平台 design-kit 凭证；本次不迁移。

> **临时迁移例外（2027-01-01）**：按用户决定，app 仓当前的 `BW_SECRET_ID_DESIGN_KIT_R2_API_TOKEN` 指向现有的平台 deploy token，而不是新创建的 bucket-scoped token。它可以写 design-kit bucket，但权限范围大于本需求；后续创建独立 token 后，只需在 Bitwarden 新增条目并替换该变量 UUID，工作流和版本化路径不变。

## 消费方

- app-studio 读取公开 `<base>/index.json`，按草稿 `platform_ref` 选版本，把 `<base>/<ref>/manifest.json` 写进设计提示词。
- 没有匹配版本时返回明确错误，不回退 latest；旧平台升级或显式回填兼容 kit 后才能使用。
- app-studio 不持有 R2 凭证，不复制 design-kit；其实现 AI 不读取 design-kit。
- 设计工具读不到 URL 时，app-studio 把 `<base>/<ref>/design-kit.zip` 这个公开链接给用户当附件；zip 由 app 发布，app-studio 不在自己这边打包。

## 本地

```bash
cd Next-VPN/clever-vpn-app
DESIGN_KIT_PLATFORM_REF=template-v1.0.18 \
DESIGN_KIT_PLATFORM_SHA=$(git rev-parse HEAD) \
npm run build:design-kit:all
npm run test:design-kit
# 发布前检查（不访问 R2；manifest 已带上面的平台版本）
DESIGN_KIT_PLATFORM_REF=template-v1.0.18 \
DESIGN_KIT_PLATFORM_SHA=$(git rev-parse HEAD) \
DESIGN_KIT_PUBLIC_BASE_URL=https://design-kit.clever-vpn.org \
DESIGN_KIT_R2_BUCKET=clever-vpn-design-kit \
node scripts/publish-design-kit.mjs --dry-run
```

真实发布由 `.github/workflows/template-release.yml` 完成；本地不使用 `wrangler deploy`。
