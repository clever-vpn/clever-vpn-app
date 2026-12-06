# Windows 签名：现状与证书建议

Last updated: 2026-12-06

> 结论先说：**没有签名也能发**（MSI / `Setup.exe` 照常产出、可安装；首次运行会被 SmartScreen
> 拦一下）。签名是「信任增强」，不是发布前提。要做签名，首选 **Azure Artifact Signing**
> （原 Trusted Signing）；其次 **OV/EV + 云端 HSM**。**不要用自签名**做正式分发。

## 0. 当前实现

`app-release` → `_shell-windows.yml` → `shells/windows/ci/build.ps1`：

| 条件 | 行为 |
|---|---|
| 配了 `WINDOWS_PFX_BASE64` / `WINDOWS_PFX_PASSWORD` | 用 signtool 签 MSI 与 `Setup.exe` |
| 没配 | 出未签名 MSI 与 `Setup.exe`（构建/功能验收/可发布，但用户会看到「未知发布者」） |
| 配了 `WINDOWS_STORE_IDENTITY_NAME` / `WINDOWS_STORE_PUBLISHER` | 额外产出 `.msixbundle`（商店包**不签名**，由 Partner Center 重签） |

所以 `clever-vpn-app-studio` 的可用性判定里，Windows 直发**始终可用**；PFX 只是可选项。

## 1. 为什么不能继续「下载一个 PFX 塞进 secret」

自 **2023-06-01** 起，公开信任的 OV/EV 代码签名证书私钥必须存放在
**FIPS 140-2 Level 2（或更高）/ Common Criteria EAL4+** 的硬件里（USB token 或云 HSM），
CA 不再签发可导出的 `.pfx`。也就是说：

- 老的、可导出的证书可能还能用一阵，但新证书拿不到 PFX；
- 把 PFX 放进仓库 secret 的做法只适用于**老证书**或**自签名**，不能作为长期方案。

## 2. 推荐：Azure Artifact Signing（原 Trusted Signing）

| 维度 | 情况 |
|---|---|
| 形态 | 微软托管的云签名服务；证书**不出服务**，签名时由服务完成 |
| 合规 | FIPS 140-3 Level 3 |
| 集成 | SignTool / PowerShell / **GitHub Actions** / SDK；无需把证书放进仓库 |
| 价格 | 约 $10/月（Basic，含签名额度；以 [定价页](https://azure.microsoft.com/pricing/details/artifact-signing/) 为准） |
| 前置 | 付费 Azure 订阅（不支持 free/trial/sponsored）；身份验证（1–20 个工作日，不可加急）；主体所在国家/地区在支持列表内 |
| 限制 | **不发 EV**；CN/O 固定为验证过的法定名称（白标时发布者显示为平台主体，不能自定义成租户品牌）；没有「自定义 CN」 |
| SmartScreen | 声誉按文件哈希自动积累；EV 不是必须 |

适合我们的原因：一份平台证书、所有租户共用同一发布者身份（白标场景可接受），
CI 里不需要把任何私钥写进仓库；与「平台替租户出包」的模型一致。

官方资料：[Artifact Signing FAQ](https://learn.microsoft.com/en-us/azure/artifact-signing/faq)。

## 3. 备选：OV/EV + 云端 HSM

| 服务 | 说明 |
|---|---|
| DigiCert KeyLocker | 云 HSM 签名，CI 用其工具/API |
| SSL.com eSigner | 云签名，提供 CI 工具 |
| Sectigo / 其它 CA | 多数也改为 token/云 HSM |

- EV 对 SmartScreen 声誉更友好（历史上更快摘掉警告），但同样不能导出 PFX。
- 成本通常高于 Artifact Signing，且各家 CI 接入方式不同。
- 如果租户坚持要用自己的发布者身份，可让租户自己购买云 HSM 服务；**本期不做**逐租户签名接入。

## 4. 不推荐：自签名

- 自签名只适合内部测试：用户看到「未知发布者」，SmartScreen 不会因为签名而放行。
- 不要用自签名包做正式分发。

## 5. 接入草图（后续单元，不在本次发布改动里）

1. 平台主体完成 Azure 身份验证，创建 Artifact Signing account + certificate profile；
2. GitHub Actions 用 OIDC（`azure/login` + federated credential）换短期凭证，
   调 `azure/artifact-signing-action`（或 SignTool + dlib）签 MSI / `Setup.exe`；
3. `_shell-windows.yml` 增加 `signing` 模式：
   - `pfx`（现状，兼容老证书/自签）
   - `artifact-signing`（平台推荐）
   - `none`（未签名，仍是合法直发）
4. 平台把 Azure 凭证作为 **repo/environment secret** 或 OIDC 配置写入租户仓库；
   签名密钥仍然不进仓库文件/变量。
5. `clever-vpn-app-studio` 的「发布设置」只显示「Windows 签名：未签名 / 平台签名 / 自有 PFX」，
   不要求租户理解 Azure。

在接入之前，**Windows 直发保持「未签名可发」**；商店包由 Partner Center 重签，不依赖这里。
