# Install dist/module onto the device directly (no ksud needed). Requires adb root.
# Usage: pwsh -File tools/install-device.ps1 [-Src dist/module] [-NoReboot]
param([string]$Src = "dist\module", [switch]$NoReboot)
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

if ($NoReboot) {
    Write-Host "install: done (no reboot); 旧的 libkeylens.so 仍在 keystore2 里，重启才会换"
    exit 0
}

# 不重启的话，模块目录换了但 keystore2 里还映射着旧库 —— 必须重启才生效。
$bootBefore = (adb shell "cat /proc/sys/kernel/random/boot_id" 2>$null | Out-String).Trim()
Write-Host "install: rebooting"
adb reboot 2>&1 | Out-Null
# adb reboot 是异步的：先等设备真的掉线，再等它重新上线并换过 boot_id，否则会拿上一轮的
# boot_completed 直接放行（踩过一次：以为重启了，其实 lib_state 还是 stale）。
$gone = $false
for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 1
    adb get-state 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { $gone = $true; break }
}
$ok = $false
for ($i = 0; $i -lt 120; $i++) {
    Start-Sleep -Seconds 2
    adb wait-for-device 2>&1 | Out-Null
    $b = (adb shell getprop sys.boot_completed 2>$null)
    if ("$b".Trim() -ne "1") { continue }
    $bootNow = (adb shell "cat /proc/sys/kernel/random/boot_id" 2>$null | Out-String).Trim()
    if ($bootNow -and $bootNow -ne $bootBefore) { $ok = $true; break }
}
if (-not $ok) { throw "device did not reboot cleanly in 240s (gone=$gone)" }
adb root 2>&1 | Out-Null
Start-Sleep -Seconds 3
$st = adb shell "/data/adb/modules/keylens/bin/keylens-core status" 2>&1
$st | Select-Object -Last 1
if ("$st" -match '"lib_state":"stale"') { throw "boot completed but lib_state=stale（旧库没换掉）" }
Write-Host "install: done and booted"
