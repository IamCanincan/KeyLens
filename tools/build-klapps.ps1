# 编译「应用名 + 图标」旁路工具：native/klapps/src -> module/bin/klapps.dex
#
# 为什么不用 build.sh 里的 WSL 工具链：dex 需要 javac + d8（Android SDK build-tools），
# 这两样只在 Windows 侧有。产物很小（几 KB），随仓库一起提交，CI 与打包都不依赖 JDK。
#
#   powershell -File tools\build-klapps.ps1
#
# 需要：JDK 17+、Android SDK build-tools（d8）与任一个 platforms/android-*.jar。
param([string]$AndroidSdk = '')

$ErrorActionPreference = 'Stop'
if (-not $AndroidSdk) {
  if ($env:ANDROID_HOME) { $AndroidSdk = $env:ANDROID_HOME }
  elseif ($env:ANDROID_SDK_ROOT) { $AndroidSdk = $env:ANDROID_SDK_ROOT }
  else { $AndroidSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
}

$repo = Split-Path -Parent $PSScriptRoot
$src = Join-Path $repo 'native\klapps\src'
$out = Join-Path $repo 'build\klapps'
$dex = Join-Path $repo 'native\klapps\klapps.dex'

$platform = Get-ChildItem (Join-Path $AndroidSdk 'platforms') -Directory -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending | Select-Object -First 1
if (-not $platform) { throw "缺 Android SDK platforms：$AndroidSdk\platforms" }
$androidJar = Join-Path $platform.FullName 'android.jar'

$buildTools = Get-ChildItem (Join-Path $AndroidSdk 'build-tools') -Directory -ErrorAction SilentlyContinue |
  Sort-Object Name -Descending | Select-Object -First 1
if (-not $buildTools) { throw "缺 build-tools（d8）：$AndroidSdk\build-tools" }
$d8 = Join-Path $buildTools.FullName 'd8.bat'

Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
New-Item (Join-Path $out 'classes') -ItemType Directory -Force | Out-Null

$java = @(Get-ChildItem $src -Recurse -Filter *.java | ForEach-Object { $_.FullName })
& javac -source 8 -target 8 -Xlint:-options -bootclasspath $androidJar -d (Join-Path $out 'classes') $java
if ($LASTEXITCODE -ne 0) { throw 'javac 失败' }

$classes = @(Get-ChildItem (Join-Path $out 'classes') -Recurse -Filter *.class | ForEach-Object { $_.FullName })
& $d8 --min-api 30 --lib $androidJar --output $out $classes
if ($LASTEXITCODE -ne 0) { throw 'd8 失败' }

Copy-Item (Join-Path $out 'classes.dex') $dex -Force
$size = (Get-Item $dex).Length
Write-Host ("klapps.dex: {0} bytes (android.jar={1})" -f $size, $androidJar)
