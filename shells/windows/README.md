# shells/windows

WinUI 3 + WebView2 薄壳。窗口里只有一个 WebView2，承载 `dist/web`；20 个 bridge 方法由
`CleverVpn.Core` 的 dispatcher 校验，能力来自闭源 kit（`CleverVpn.App/Kit/KitBackend.cs`）。

```
src/CleverVpn.Core/     纯逻辑（bridge dispatcher + 错误映射 + manifest 读取；macOS/Linux 也能编译/跑测试）
src/CleverVpn.App/      WinUI 3 应用（窗口、WebView2、kit 接线、服务模式）
tests/CleverVpn.Core.Tests/  xUnit（不依赖 WinUI / kit）
src/CleverVpn.App/Package.appxmanifest.template   MSIX 清单模板（Partner Center 身份由 ci 填充）
installer/              WiX 6 MSI（x64 / x86 / ARM64 各一个）
setup/                  WiX Burn bootstrapper（Setup.exe：按架构下载并安装对应 MSI）
ci/build.ps1            构建入口：dist → 单测 → 3×publish → 3×MSI → Setup.exe → ci/out/
ci/make-icon.ps1        dist/icon.png → app.ico
ci/make-msix-assets.ps1 dist/icon.png → MSIX 清单引用的 PNG
```

本地（Windows）：

```powershell
node scripts/build.mjs                              # 先生成 dist/
pwsh -File shells/windows/ci/build.ps1              # 未签名 MSI → shells/windows/ci/out/
```

- kit 版本：`shells/versions.json` 的 `windows`（ci 读，项目文件不写死）。
- 产物（`shells/windows/ci/out/`）：
  - `clever-vpn-app-windows-<tag>-x64.msi` / `-x86.msi` / `-arm64.msi`
  - `clever-vpn-app-windows-setup-<tag>.exe`（Burn；按 `VersionNT64` / `VersionNTARM64` 选 MSI）
  安装目录固定 `%ProgramFiles%\CleverVpn`，exe 固定 `CleverVpn.exe`（kit 把它注册成 `CleverVpnBrokerService`）。
- Setup.exe 的 MSI 下载地址来自 `WINDOWS_DOWNLOAD_BASE_URL`；没设就用 GitHub Release 资产地址。
  Setup 的许可证链接来自 `WINDOWS_LICENSE_URL`（缺省 `https://www.clever-vpn.net/license`）。
- 商店包：配了 `WINDOWS_STORE_IDENTITY_NAME` / `WINDOWS_STORE_PUBLISHER`（仓库变量）才构建；
  产物 `clever-vpn-app-windows-<tag>.msixbundle`（x64/x86/arm64 三个 MSIX 打包，不签名、由 Store 重签）。
  没配就跳过 MSIX，只出直发产物。
- 签名：`WINDOWS_PFX_BASE64` / `WINDOWS_PFX_PASSWORD`；没有就出未签名包（只用于功能验收）。
- CI：`.github/workflows/_shell-windows.yml`（`app-release.yml` 调用，也可单独 dispatch）。
