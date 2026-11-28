# Install dist/module onto the device directly (no ksud needed). Requires adb root.
# Usage: pwsh -File tools/install-device.ps1 [-Src dist/module]
param([string]$Src = "dist\module")
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $root $Src))) { throw "missing $Src/module.prop" }
$src = (Resolve-Path (Join-Path $root $Src)).Path

adb root 2>&1 | Out-Null
adb wait-for-device
if ($LASTEXITCODE -ne 0) { throw "adb not ready" }
adb shell "rm -rf /data/local/tmp/kl5" 2>&1 | Out-Null
adb push $src /data/local/tmp/kl5 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "adb push failed" }

$script = @'
set -e
rm -rf /data/adb/modules/keylens
cp -a /data/local/tmp/kl5 /data/adb/modules/keylens
chown -R root:root /data/adb/modules/keylens
chmod 755 /data/adb/modules/keylens/*.sh /data/adb/modules/keylens/bin/*
chmod 644 /data/adb/modules/keylens/lib/*.so /data/adb/modules/keylens/zygisk/*.so /data/adb/modules/keylens/identity.prop /data/adb/modules/keylens/sepolicy.rule /data/adb/modules/keylens/webroot/index.html /data/adb/modules/keylens/module.prop
rm -f /data/adb/modules/keylens/disable /data/adb/modules/keylens/update
head -3 /data/adb/modules/keylens/module.prop
'@
$out = $script | adb shell sh 2>&1
$code = $LASTEXITCODE
$out | Select-Object -Last 5
if ($code -ne 0) { throw "install failed rc=$code" }
Write-Host "install: done, reboot to apply"
