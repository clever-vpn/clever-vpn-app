## 改了什么 / 为什么

## 验证

- [ ] `node scripts/build.mjs --check`
- [ ] `node scripts/check-web.mjs`
- [ ] `npm test`（涉及界面/交互时还跑了 `npx playwright test`）
- [ ] 文档与代码一致（README / docs 已同步）
- [ ] 没有提交密钥、`.dev.vars`、证书或私有地址

## 归属

- [ ] 租户面改动（只碰 `app/settings.json`、`app/assets/`、`app/web/`、`app.lock.json`）
- [ ] 上游改动（`shells/`、`scripts/`、`sdk/`、`.github/`、`docs/`、README）
- [ ] 涉及 bridge 契约变更（需同步 `docs/BRIDGE.md` 与 `scripts/lib/web-check.mjs` 的版本/白名单）
