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
    Write-Host "install: done (no reboot); the old libkeylens.so is still inside keystore2"
    exit 0
}

# Without a reboot the module tree changes but keystore2 still maps the old lib.
# Two hard proofs a reboot happened: uptime reset, and .kl-keylens.so equals the module lib.
# boot_id may read back stale right after an adb reconnect, so it is not used here.
$upBefore = [int](((adb shell "cut -d. -f1 /proc/uptime" 2>$null) -join '').Trim())
Write-Host "install: rebooting (uptime was ${upBefore}s)"
adb reboot 2>&1 | Out-Null
$upNow = $upBefore
$ok = $false
for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 3
    $b = (adb shell getprop sys.boot_completed 2>$null) -join ''
    if ($b.Trim() -ne "1") { continue }
    $u = (adb shell "cut -d. -f1 /proc/uptime" 2>$null) -join ''
    if ("$u".Trim() -notmatch '^\d+$') { continue }
    $upNow = [int]"$u".Trim()
    if ($upNow -lt $upBefore) { $ok = $true; break }
}
if (-not $ok) { throw "device did not reboot in 270s (uptime still ${upNow}s)" }
adb root 2>&1 | Out-Null
Start-Sleep -Seconds 4
$want = (adb shell "sha256sum /data/adb/modules/keylens/lib/libkeylens.so" 2>&1 | Out-String)
$have = (adb shell "sha256sum /data/misc/keystore/.kl-keylens.so" 2>&1 | Out-String)
if ($want -notmatch '([0-9a-f]{64})' -or $have -notmatch '([0-9a-f]{64})') {
    throw "cannot hash libs after boot"
}
$wantSum = $Matches[1]
if ($want -match '([0-9a-f]{64})') { $wantSum = $Matches[1] }
$haveSum = $null
if ($have -match '([0-9a-f]{64})') { $haveSum = $Matches[1] }
if ($wantSum -ne $haveSum) {
    throw "booted but active lib differs (module=$wantSum active=$haveSum)"
}
$st = (adb shell "/data/adb/modules/keylens/bin/keylens-core status" 2>&1 | Out-String)
if ($st -notmatch '"injected":true') { throw "booted but keystore2 not injected" }
Write-Host "install: done and booted (uptime ${upNow}s, lib $($haveSum.Substring(0,12)), injected)"
