<#
  把 dist/icon.png 转成 MSIX 清单引用的那几张 PNG（无 scale 后缀，尺寸即像素）。

  用法：pwsh -File shells/windows/ci/make-msix-assets.ps1 -Source <png> -Dest <Assets 目录>
#>
param(
  [Parameter(Mandatory = $true)][string]$Source,
  [Parameter(Mandatory = $true)][string]$Dest
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not (Test-Path $Source)) { throw "找不到图标源文件：$Source" }

# 文件名 → 宽 × 高（与 Package.appxmanifest.template 里的引用一一对应）
$sizes = [ordered]@{
  'StoreLogo.png'          = @(50, 50)
  'Square44x44Logo.png'    = @(44, 44)
  'Square150x150Logo.png'  = @(150, 150)
  'Wide310x150Logo.png'    = @(310, 150)
  'SmallTile.png'          = @(71, 71)
  'LargeTile.png'          = @(310, 310)
  'SplashScreen.png'       = @(620, 300)
}

New-Item -ItemType Directory -Path $Dest -Force | Out-Null
$src = [System.Drawing.Image]::FromFile((Resolve-Path $Source))
try {
  if ($src.Width -ne $src.Height) { throw "图标必须是正方形（当前 $($src.Width)×$($src.Height)）" }
  foreach ($name in $sizes.Keys) {
    $w = [int]$sizes[$name][0]
    $h = [int]$sizes[$name][1]
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $g.Clear([System.Drawing.Color]::Transparent)
      $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      # 非正方形（宽磁贴 / 启动图）按较短的边等比缩放并居中，避免变形
      $side = [Math]::Min($w, $h)
      $x = [int](($w - $side) / 2)
      $y = [int](($h - $side) / 2)
      $g.DrawImage($src, $x, $y, $side, $side)
    } finally { $g.Dispose() }
    $bmp.Save((Join-Path $Dest $name), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
  }
} finally { $src.Dispose() }

Write-Host "✓ MSIX 资产 → $Dest"
