# 安全策略

## 报告漏洞

**请不要在公开 issue 里报告安全漏洞。**

- 首选：GitHub 本仓库的 [Private vulnerability reporting](https://github.com/clever-vpn/clever-vpn-app/security/advisories/new)
  （仓库页 → Security → Report a vulnerability）
- 或邮件：support@clever-vpn.org

请尽量写清：影响版本 / 平台（Windows、macOS、iOS、Android）/ 复现步骤 / 影响说明。我们会在确认后
与报告者协调披露时间。

## 范围

- App 外壳与 Web UI：`shells/`、`app/`、`sdk/`、`scripts/`
- bridge 权限与隔离、`crmRequest` 转发、日志与本地存储
- 更新与发布链：tag、Release 产物、签名材料处理

以下不属于本仓库的范围：

- 平台侧服务与 API（线路 / 许可 / 计费）——请通过 [平台](https://www.clever-vpn.org) 的渠道报告；
- 闭源 `kit` 核心（如发现问题仍欢迎按上面的方式告诉我们，由平台处理）。

## 支持版本

只对最新发布的 tag 与 `main` 提供安全修复；旧版本不单独回补。

## 响应

7 天内确认收到；确认有效后修复并发布，披露前会与报告者沟通。
