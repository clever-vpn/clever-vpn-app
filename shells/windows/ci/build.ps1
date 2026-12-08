<#
  Windows 壳的构建入口（app-release.yml / _shell-windows.yml 调用；本地也可直接跑）。

  输入：
    - 仓库根的 dist/（web/ + manifest.json + icon.png）—— 先跑 node scripts/build.mjs
    - 环境变量 RELEASE_TAG（含 v 前缀）
    - 可选：WINDOWS_DOWNLOAD_BASE_URL（Setup.exe 里写死的 MSI 下载地址；缺省用 GitHub Release）
    - 可选签名材料：WINDOWS_PFX_BASE64 / WINDOWS_PFX_PASSWORD（没有就出未签名包）
  输出（ci/out/）：
    - clever-vpn-app-windows-<tag>-x64.msi / -x86.msi / -arm64.msi
    - clever-vpn-app-windows-setup-<tag>.exe（按架构下载并安装对应 MSI）
#>
param(
  [string]$Configuration = 'Release',
  [switch]$MsixOnly,
  [string]$MsixArch = 'x64'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$CiDir = $PSScriptRoot
$WindowsDir = Split-Path -Parent $CiDir
$RepoRoot = Split-Path -Parent (Split-Path -Parent $WindowsDir)
$DistDir = Join-Path $RepoRoot 'dist'
$AppProject = Join-Path $WindowsDir 'src/CleverVpn.App/CleverVpn.App.csproj'
$InstallerProject = Join-Path $WindowsDir 'installer/MsiInstaller.wixproj'
$SetupProject = Join-Path $WindowsDir 'setup/SetupInstaller.wixproj'
$OutDir = Join-Path $CiDir 'out'

$Archs = @(
  [pscustomobject]@{ Platform = 'x64';   Rid = 'win-x64';   FileArch = 'x64' },
  [pscustomobject]@{ Platform = 'x86';   Rid = 'win-x86';   FileArch = 'x86' },
  [pscustomobject]@{ Platform = 'ARM64'; Rid = 'win-arm64'; FileArch = 'arm64' }
)
if ($MsixOnly -and $MsixArch -ne 'all') {
  $Archs = @($Archs | Where-Object { $_.Platform -eq $MsixArch })
  if ($Archs.Count -eq 0) { throw "未知架构：$MsixArch（可选 x64/x86/ARM64/all）" }
}

$ManifestPath = Join-Path $DistDir 'manifest.json'
if (-not (Test-Path $ManifestPath)) {
  throw "缺少 $ManifestPath —— 先跑 node scripts/build.mjs（dist/ 是壳的唯一输入）"
}
if (-not (Test-Path (Join-Path $DistDir 'icon.png'))) {
  throw "缺少 dist/icon.png —— 先跑 node scripts/build.mjs"
}

$manifest = Get-Content $ManifestPath -Raw | ConvertFrom-Json
$appName = if ($manifest.name) { [string]$manifest.name } else { 'Clever VPN' }
$version = if ($manifest.version) { [string]$manifest.version -replace '^v', '' } else { '0.0.0' }
$version = ($version -split '-')[0]
if ($version -notmatch '^\d+\.\d+\.\d+$') { $version = '0.0.0' }
$tag = if ($env:RELEASE_TAG) { [string]$env:RELEASE_TAG } else { "v$version" }
# 商店要求每次上传的包版本都更大：第 4 段用全局 run/attempt；同版本补发也能拿到更高的包版本。
$buildNumber = if ($env:GITHUB_RUN_NUMBER) { [int]$env:GITHUB_RUN_NUMBER } else { 0 }
$buildAttempt = if ($env:GITHUB_RUN_ATTEMPT) { [int]$env:GITHUB_RUN_ATTEMPT } else { 1 }
$buildPart = 1 + (($buildNumber * 10 + $buildAttempt) % 65534)
$setupVersion = "$version.$buildPart"

# kit 版本：只从 shells/versions.json 读（node 已由 workflow 装好；没有 node 时退回 PowerShell 解析）
$versionsPath = Join-Path $RepoRoot 'shells/versions.json'
$kitVersion = $null
if (Get-Command node -ErrorAction SilentlyContinue) {
  $kitVersion = (& node (Join-Path $RepoRoot 'scripts/kit-version.mjs') --platform windows).Trim()
  if ($LASTEXITCODE -ne 0) { throw "读取 kit 版本失败（node scripts/kit-version.mjs --platform windows）" }
} else {
  $versions = Get-Content $versionsPath -Raw | ConvertFrom-Json
  $kitVersion = [string]$versions.windows
}
if ([string]::IsNullOrWhiteSpace($kitVersion)) { throw 'shells/versions.json 里没有 windows 版本' }

Write-Host "→ 版本 $tag · kit $kitVersion · 应用名 $appName"

# 1) 图标：dist/icon.png → app.ico（csproj 的 ApplicationIcon + WiX 的 Icon 都用它）
#    有平台源图覆盖（dist/icons/windows/icon.png）就优先用它
$ico = Join-Path $WindowsDir 'src/CleverVpn.App/app.ico'
$iconSrc = Join-Path $DistDir 'icons/windows/icon.png'
if (-not (Test-Path $iconSrc)) { $iconSrc = Join-Path $DistDir 'icon.png' }
& pwsh -NoProfile -File (Join-Path $CiDir 'make-icon.ps1') -Source $iconSrc -Dest $ico

# 2) 单元测试（纯 Core，不碰 WinUI）
if (-not $MsixOnly) {
& dotnet test (Join-Path $WindowsDir 'tests/CleverVpn.Core.Tests/CleverVpn.Core.Tests.csproj') -c $Configuration --nologo
if ($LASTEXITCODE -ne 0) { throw '单元测试失败' }
}

# 3) 下载地址：Setup.exe 在安装时从这里取对应架构的 MSI
$downloadBase = $env:WINDOWS_DOWNLOAD_BASE_URL
if ([string]::IsNullOrWhiteSpace($downloadBase)) {
  if ($env:GITHUB_REPOSITORY) {
    $downloadBase = "https://github.com/$env:GITHUB_REPOSITORY/releases/download/$tag"
  } else {
    $downloadBase = 'https://download.clever-vpn.net/windows'
    Write-Host "⚠ 没有 WINDOWS_DOWNLOAD_BASE_URL / GITHUB_REPOSITORY：Setup.exe 的下载地址用默认 $downloadBase"
  }
}
Write-Host "→ Setup 下载地址：$downloadBase"
$licenseUrl = $env:WINDOWS_LICENSE_URL
if ([string]::IsNullOrWhiteSpace($licenseUrl)) { $licenseUrl = 'https://www.clever-vpn.net/license' }
Write-Host "→ Setup 许可证地址：$licenseUrl"

# 4) 签名材料（一次解出，逐文件签）
$signtool = $null
$pfxPath = $null
if ($env:WINDOWS_PFX_BASE64) {
  $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $signtool) { throw '找不到 signtool.exe（需要 Windows SDK）' }
  $tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
  $pfxPath = Join-Path $tempRoot 'windows-signing.pfx'
  [System.IO.File]::WriteAllBytes($pfxPath, [Convert]::FromBase64String($env:WINDOWS_PFX_BASE64))
}

function Sign-File([string]$Path) {
  if (-not $pfxPath) { return }
  & $signtool.FullName sign /fd SHA256 /td SHA256 /tr http://timestamp.digicert.com /f $pfxPath /p "$env:WINDOWS_PFX_PASSWORD" $Path
  if ($LASTEXITCODE -ne 0) { throw "签名失败：$Path" }
}

function XmlEscape([string]$value) {
  return $value.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;').Replace('"', '&quot;')
}

# 5) WinUI 的 PRI 生成任务（ExpandPriContent）由 EnableMsixTooling 解析；如果机器上有 VS，
#    顺手把它的 AppxPackage 目录显式指过去（dotnet SDK 8.0.4xx 起不再自带这个任务）。
$vsRoots = @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ -and (Test-Path $_) }
$appxCandidates = @(foreach ($root in $vsRoots) {
  $vs = Join-Path $root 'Microsoft Visual Studio'
  if (Test-Path $vs) {
    Get-ChildItem $vs -Recurse -Filter 'Microsoft.Build.Packaging.Pri.Tasks.dll' -ErrorAction SilentlyContinue
  }
})
# 优先稳定版 VS2022；VS18 Insiders 的 AppxPackage 任务与 WindowsAppSDK 1.7 不兼容。
$appxTasks = $appxCandidates | Where-Object { $_.FullName -match '\\2022\\' } | Select-Object -First 1
if (-not $appxTasks) { $appxTasks = $appxCandidates | Select-Object -First 1 }

$extra = @()
if ($appxTasks) {
  Write-Host "→ PRI 任务：$($appxTasks.DirectoryName)"
  $extra += "-p:AppxMSBuildToolsPath=$($appxTasks.DirectoryName)"
} else {
  Write-Host "⚠ 没找到 VS 的 PRI 任务，交给 EnableMsixTooling 自己解析"
}

New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$msiBin = Join-Path $WindowsDir 'installer/bin'
$publishRoot = Join-Path $WindowsDir 'src/CleverVpn.App/bin/publish'

# 6) 每个架构：publish → 签名 exe → MSI
if (-not $MsixOnly) {
foreach ($arch in $Archs) {
  Write-Host "→ [$($arch.Platform)] publish"
  $publishDir = Join-Path $publishRoot $arch.FileArch
  if (Test-Path $publishDir) { Remove-Item $publishDir -Recurse -Force }

  $publishArgs = @(
    'publish', $AppProject,
    '-c', $Configuration,
    '-r', $arch.Rid,
    '--self-contained', 'true',
    "-p:Platform=$($arch.Platform)",
    '-p:WindowsPackageType=None',
    "-p:KitVersion=$kitVersion",
    "-p:Version=$version",
    "-p:FileVersion=$version.0",
    "-p:AssemblyVersion=$version.0",
    '-o', $publishDir,
    '--nologo'
  ) + $extra
  & dotnet @publishArgs
  if ($LASTEXITCODE -ne 0) { throw "dotnet publish 失败（$($arch.Platform)）" }

  Sign-File (Join-Path $publishDir 'CleverVpn.exe')

  Write-Host "→ [$($arch.Platform)] MSI"
  if (Test-Path $msiBin) { Remove-Item $msiBin -Recurse -Force }

  $props = @"
<Project>
  <PropertyGroup>
    <AppName>$(XmlEscape $appName)</AppName>
    <MsiVersion>$setupVersion</MsiVersion>
    <PublishDir>$(XmlEscape $publishDir)</PublishDir>
  </PropertyGroup>
</Project>
"@
  Set-Content -Path (Join-Path $WindowsDir 'installer/generated.props') -Value $props -Encoding UTF8

  & dotnet build $InstallerProject -c $Configuration -p:Platform=$($arch.Platform) --nologo
  if ($LASTEXITCODE -ne 0) { throw "MSI 构建失败（$($arch.Platform)）" }

  $msi = Get-ChildItem $msiBin -Recurse -Filter '*.msi' | Select-Object -First 1
  if (-not $msi) { throw "MSI 构建成功但没找到产物（$($arch.Platform)）" }

  $asset = Join-Path $OutDir "clever-vpn-app-windows-$tag-$($arch.FileArch).msi"
  Copy-Item $msi.FullName $asset -Force
  Sign-File $asset
  Write-Host "✓ $asset"
}

# 7) Setup.exe：把三个 MSI 的下载地址写进 Burn bundle
Write-Host '→ Setup.exe（按架构下载并安装对应 MSI）'
$setupProps = @"
<Project>
  <PropertyGroup>
    <SetupAppName>$(XmlEscape $appName)</SetupAppName>
    <SetupVersion>$setupVersion</SetupVersion>
    <LicenseUrl>$(XmlEscape $licenseUrl)</LicenseUrl>
    <DownloadBaseUrl>$(XmlEscape $downloadBase)</DownloadBaseUrl>
    <MsiSourceRoot>$(XmlEscape $OutDir)</MsiSourceRoot>
    <TagName>$(XmlEscape $tag)</TagName>
  </PropertyGroup>
</Project>
"@
Set-Content -Path (Join-Path $WindowsDir 'setup/generated.props') -Value $setupProps -Encoding UTF8

& dotnet build $SetupProject -c $Configuration --nologo
if ($LASTEXITCODE -ne 0) { throw 'Setup.exe 构建失败' }

$setupExe = Get-ChildItem (Join-Path $WindowsDir 'setup/bin') -Recurse -Filter '*.exe' | Select-Object -First 1
if (-not $setupExe) { throw 'Setup 构建成功但没找到 .exe' }

$setupAsset = Join-Path $OutDir "clever-vpn-app-windows-setup-$tag.exe"
Copy-Item $setupExe.FullName $setupAsset -Force
Sign-File $setupAsset

if ($pfxPath) { Remove-Item $pfxPath -Force }
}

# 8) MSIX 商店包（可选：需要 Partner Center 的 Identity/Publisher）
$storeName = $env:WINDOWS_STORE_IDENTITY_NAME
$storePublisher = $env:WINDOWS_STORE_PUBLISHER
if ([string]::IsNullOrWhiteSpace($storeName) -or [string]::IsNullOrWhiteSpace($storePublisher)) {
  Write-Host '⚠ 没有 WINDOWS_STORE_IDENTITY_NAME / WINDOWS_STORE_PUBLISHER：跳过 MSIX（商店包）'
} else {
  $storeDisplay = $env:WINDOWS_STORE_PUBLISHER_DISPLAY_NAME
  if ([string]::IsNullOrWhiteSpace($storeDisplay)) { $storeDisplay = $appName }

  Write-Host "→ [$storeName] 生成 Package.appxmanifest + 图标资产"
  $template = Join-Path $WindowsDir 'src/CleverVpn.App/Package.appxmanifest.template'
  $manifestOut = Join-Path $WindowsDir 'src/CleverVpn.App/Package.appxmanifest'
  $text = Get-Content $template -Raw
  $text = $text.Replace('__STORE_IDENTITY_NAME__', $storeName)
  $text = $text.Replace('__STORE_PUBLISHER__', $storePublisher)
  $text = $text.Replace('__STORE_PUBLISHER_DISPLAY_NAME__', $storeDisplay)
  $text = $text.Replace('__APP_DISPLAY_NAME__', $appName)
  $text = $text.Replace('__APPX_VERSION__', $setupVersion)
  Set-Content -Path $manifestOut -Value $text -Encoding UTF8

  & pwsh -NoProfile -File (Join-Path $CiDir 'make-msix-assets.ps1') `
    -Source $iconSrc -Dest (Join-Path $WindowsDir 'src/CleverVpn.App/Assets')

  $msixWork = Join-Path $WindowsDir 'build/msix'
  if (Test-Path $msixWork) { Remove-Item $msixWork -Recurse -Force }
  New-Item -ItemType Directory -Path $msixWork -Force | Out-Null

  foreach ($arch in $Archs) {
    Write-Host "→ [$($arch.Platform)] MSIX"
    & dotnet build $AppProject -c $Configuration `
      -p:Platform=$($arch.Platform) `
      -p:WindowsPackageType=MSIX `
      -p:WindowsAppSDKSelfContained=true `
      -p:GenerateAppxPackageOnBuild=true `
      -p:AppxBundle=Never `
      -p:AppxPackageSigningEnabled=false `
      "-p:AppxPackageVersion=$setupVersion" `
      "-p:AppxPackageDir=$msixWork\$($arch.FileArch)\" `
      "-p:KitVersion=$kitVersion" `
      "-p:Version=$setupVersion" `
      "-p:FileVersion=$setupVersion" `
      "-p:AssemblyVersion=$setupVersion" `
      --nologo @extra
    if ($LASTEXITCODE -ne 0) { throw "MSIX 构建失败（$($arch.Platform)）" }
  }

  # 框架依赖构建会把 WindowsAppRuntime 依赖包也放在 Dependencies\ 下；
  # bundle 只放我们的 app 包，依赖由 manifest 的 PackageDependency 声明、Store/运行时安装。
  $msixFiles = @(Get-ChildItem $msixWork -Recurse -Filter '*.msix' |
    Where-Object { $_.FullName -notlike '*\Dependencies\*' })
  if ($msixFiles.Count -lt 1) { throw 'MSIX 构建成功但没找到 .msix' }

  $makeappx = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $makeappx) { throw '找不到 makeappx.exe（需要 Windows SDK）' }

  $map = Join-Path $msixWork 'bundle.map'
  $lines = @('[Files]')
  foreach ($f in $msixFiles) { $lines += "`"$($f.FullName)`" `"$($f.Name)`"" }
  Set-Content -Path $map -Value $lines -Encoding UTF8

  $bundlePath = Join-Path $msixWork "CleverVpn_$tag.msixbundle"
  # /bv：bundle 版本用 tag 版本（makeappx 默认会生成 2026.1203.622.0 这种日期版本）
  & $makeappx.FullName bundle /f $map /p $bundlePath /bv $setupVersion
  if ($LASTEXITCODE -ne 0) { throw 'makeappx bundle 失败' }

  $bundleAsset = Join-Path $OutDir "clever-vpn-app-windows-$tag.msixbundle"
  Copy-Item $bundlePath $bundleAsset -Force
  Write-Host "✓ $bundleAsset"
}

Write-Host "✓ 产物（$OutDir）："
Get-ChildItem $OutDir | Format-Table Name, Length
