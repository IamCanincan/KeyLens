# Play Store built-in integrity check (avatar > Settings > General > Developer options > Check integrity).
# ASCII-only on purpose: PowerShell 5.1 reads BOM-less files as ANSI, so Chinese literals
# would be scrambled before they reach adb.
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File tools\pi-play.ps1 [-Wait 40]
param(
  [int]$Wait = 40
)

$ErrorActionPreference = 'Continue'
$repo = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $repo

function Adb([string]$cmd) {
  return (& adb.exe shell $cmd 2>&1 | Out-String)
}
function Tap([int]$x, [int]$y) {
  & adb.exe shell input tap $x $y | Out-Null
  Start-Sleep -Milliseconds 1500
}
function SwipeUp([int]$y1, [int]$y2) {
  & adb.exe shell input swipe 822 $y1 822 $y2 400 | Out-Null
  Start-Sleep -Milliseconds 1200
}
function Texts() {
  return (& node tools/ui-tap.mjs texts 2>&1 | Out-String)
}

& adb.exe shell input keyevent KEYCODE_WAKEUP | Out-Null
Start-Sleep -Milliseconds 800
if ((Adb 'dumpsys window | grep isKeyguardShowing') -match 'isKeyguardShowing=true') {
  Write-Host 'phone is locked - unlock it and run again'
  exit 2
}

& adb.exe shell am start -n com.android.vending/com.google.android.finsky.activities.MainActivity | Out-Null
Start-Sleep -Seconds 5
if ((Adb 'dumpsys window | grep mCurrentFocus') -notmatch 'vending') {
  Write-Host 'play store did not come to front'
  exit 3
}

# Me tab -> account sheet
Tap 1480 3786
Tap 1450 221
SwipeUp 3200 1200
# Settings
Tap 308 3288
Start-Sleep -Seconds 1
# General
Tap 158 446
Start-Sleep -Seconds 1
# Developer options (below the fold of General)
SwipeUp 3000 900
Tap 253 2134
Start-Sleep -Seconds 2
# Check integrity
Tap 296 1032
Start-Sleep -Seconds 12

$deadline = (Get-Date).AddSeconds($Wait)
while ((Get-Date) -lt $deadline) {
  $t = (Texts)
  if ($t -match 'Labels:\s*\[([^\]]*)\]') {
    $labels = $Matches[1]
    Write-Host "play: Labels: [$labels]"
    $green = 0
    if ($labels -match 'BASIC') { $green++ }
    if ($labels -match 'DEVICE') { $green++ }
    if ($labels -match 'STRONG') { $green++ }
    Write-Host "play: $green/3"
    & adb.exe shell uiautomator dump /sdcard/pi-play.xml | Out-Null
    & adb.exe pull /sdcard/pi-play.xml dist/pi-play.xml 2>&1 | Out-Null
    if ($green -eq 3) { exit 0 }
    exit 1
  }
  Start-Sleep -Seconds 2
}
Write-Host 'play: no verdict found (navigation failed?)'
Write-Host (Texts)
exit 4

