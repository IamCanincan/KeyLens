# Install dist/module onto the device directly (no ksud needed). Requires adb root.
# Default is a hot swap: push files, re-sync the lib, restart keystore2 so the new
# lib is mapped, and re-run boot late. No full reboot, so the device stays up.
# Use -Reboot when post-fs-data.sh / sepolicy.rule changed (they only apply at boot).
# Usage: pwsh -File tools/install-device.ps1 [-Src dist/module] [-Reboot]
param([string]$Src = "dist\module", [switch]$Reboot)
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path (Join-Path $root $Src))) { throw "missing $Src/module.prop" }
$src = (Resolve-Path (Join-Path $root $Src)).Path

function Wait-ForDevice {
    adb wait-for-device 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "adb not ready" }
}

function Lib-Sha([string]$path) {
    $raw = (adb shell "sha256sum $path" 2>&1 | Out-String)
    if ($raw -match '([0-9a-f]{64})') { return $Matches[1] }
    return $null
}

adb root 2>&1 | Out-Null
Wait-ForDevice
adb shell "rm -rf /data/local/tmp/kl5" 2>&1 | Out-Null
adb push $src /data/local/tmp/kl5 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "adb push failed" }

$install = @'
set -e
rm -rf /data/adb/modules/keylens
cp -a /data/local/tmp/kl5 /data/adb/modules/keylens
chown -R root:root /data/adb/modules/keylens
chmod 755 /data/adb/modules/keylens/*.sh /data/adb/modules/keylens/bin/*
chmod 644 /data/adb/modules/keylens/lib/*.so /data/adb/modules/keylens/zygisk/*.so /data/adb/modules/keylens/identity.prop /data/adb/modules/keylens/sepolicy.rule /data/adb/modules/keylens/webroot/index.html /data/adb/modules/keylens/module.prop
rm -f /data/adb/modules/keylens/disable /data/adb/modules/keylens/update
rm -rf /data/local/tmp/kl5
head -3 /data/adb/modules/keylens/module.prop
'@
$out = $install | adb shell sh 2>&1
$code = $LASTEXITCODE
$out | Select-Object -Last 5
if ($code -ne 0) { throw "install failed rc=$code" }

if ($Reboot) {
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
    Wait-ForDevice
    Start-Sleep -Seconds 4
} else {
    # Hot path: restart the module's own supervisor (it re-runs boot late and starts
    # watch + housekeeping), then restart keystore2 so the new .so is the one mapped.
    adb shell "setsid sh /data/adb/modules/keylens/service.sh >/dev/null 2>&1 < /dev/null &" 2>&1 | Out-Null
    Start-Sleep -Seconds 3
    adb shell "/data/adb/modules/keylens/bin/keylens-core boot late" 2>&1 | Out-Null
    $old = (adb shell "pidof keystore2" 2>&1 | Out-String).Trim()
    if ($old -match '^\d+') {
        adb shell "kill -9 $old" 2>&1 | Out-Null
        Write-Host "install: hot swap (keystore2 pid was $old, restarting it)"
    } else {
        Write-Host "install: hot swap (keystore2 was not running)"
    }
    $injected = $false
    for ($i = 0; $i -lt 20; $i++) {
        Start-Sleep -Seconds 1
        $st = (adb shell "/data/adb/modules/keylens/bin/keylens-core status" 2>&1 | Out-String)
        if ($st -match '"injected":true') { $injected = $true; break }
    }
    if (-not $injected) {
        Write-Host "install: hot swap did not re-inject; falling back to a reboot"
        adb reboot 2>&1 | Out-Null
        Start-Sleep -Seconds 3
        Wait-ForDevice
        for ($i = 0; $i -lt 60; $i++) {
            Start-Sleep -Seconds 3
            $b = (adb shell getprop sys.boot_completed 2>$null) -join ''
            if ($b.Trim() -eq "1") { break }
        }
        adb root 2>&1 | Out-Null
        Start-Sleep -Seconds 4
    }
}

$st = (adb shell "/data/adb/modules/keylens/bin/keylens-core status" 2>&1 | Out-String)
if ($st -notmatch '"injected":true') { throw "keystore2 not injected" }
if ($st -match '"lib_state":"loaded"') {
    Write-Host "install: done (lib loaded from mapped image, file unlinked, injected)"
    return
}
$wantSum = Lib-Sha "/data/adb/modules/keylens/lib/libkeylens.so"
$haveSum = Lib-Sha "/data/misc/keystore/.kl-keylens.so"
if (-not $wantSum -or -not $haveSum) { throw "cannot hash libs" }
if ($wantSum -ne $haveSum) { throw "active lib differs (module=$wantSum active=$haveSum)" }
Write-Host "install: done (lib $($haveSum.Substring(0,12)), injected)"
