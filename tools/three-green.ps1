# KeyLens v5 - Play Integrity three-green acceptance helper.
#
# The device has a secure lock, so Play Integrity can only be checked while the
# screen is unlocked by the owner. This script waits for the unlock, launches the
# installed integrity checker, and reads the verdicts out of the UI tree.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\three-green.ps1
#   ... -Package com.henrikherzig.playintegritychecker -WaitMinutes 10
#   ... -NoStart          # device already shows the checker, just read it
#
# Exit code 0 when BASIC/DEVICE/STRONG all report MEETS, 1 otherwise.

param(
  [string]$Package = 'com.henrikherzig.playintegritychecker',
  [string]$Activity = '',
  [int]$WaitMinutes = 10,
  [int]$PollSeconds = 3,
  [switch]$NoStart,
  [string]$Dump = 'dist/three-green.xml'
)

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

function AdbRaw([string[]]$cmd) {
  $out = & adb.exe @cmd 2>&1
  return ($out | Out-String)
}

function AdbText([string[]]$cmd) {
  $out = & adb.exe @cmd 2>&1
  return ($out | Out-String).Trim()
}

Write-Host '== adb'
& adb.exe root | Out-Null
Start-Sleep -Seconds 2
& adb.exe wait-for-device | Out-Null
$boot = ''
for ($i = 0; $i -lt 30; $i++) {
  $boot = (AdbText @('shell', 'getprop sys.boot_completed')).Trim()
  if ($boot -eq '1') { break }
  Start-Sleep -Seconds 2
}
if ($boot -ne '1') { Write-Host "FAIL boot_completed=$boot"; exit 1 }

function IsLocked {
  $w = AdbRaw @('shell', 'dumpsys window')
  return ($w -match 'isKeyguardShowing=true')
}

Write-Host '== waiting for unlock'
$deadline = (Get-Date).AddMinutes($WaitMinutes)
while (IsLocked) {
  if ((Get-Date) -gt $deadline) {
    Write-Host "FAIL device is still locked after $WaitMinutes min; unlock the screen and rerun."
    exit 1
  }
  Write-Host '  screen locked - please unlock the device (PIN/pattern)'
  Start-Sleep -Seconds 5
}
Write-Host '  unlocked'

if (-not $NoStart) {
  Write-Host "== launching $Package"
  $pkgs = AdbRaw @('shell', 'pm list packages')
  if ($pkgs -notmatch [regex]::Escape($Package)) {
    Write-Host "FAIL $Package is not installed; run tools/get-pi-checker.sh first."
    exit 1
  }
  # 锁屏时 monkey 会报 "No activities found"；解锁后直接用解析出的组件启动更稳。
  $component = ''
  if ($Activity -ne '') {
    $component = "$Package/$Activity"
  } else {
    $resolved = AdbText @('shell', 'cmd', 'package', 'resolve-activity', '--brief', $Package)
    foreach ($line in ($resolved -split "`n")) {
      $l = $line.Trim()
      if ($l -match '/' -and $l -notmatch '^No ') { $component = $l }
    }
    if ($component -eq '') { $component = "$Package/.MainActivity" }
  }
  Write-Host "  component: $component"
  $started = AdbText @('shell', 'am', 'start', '-n', $component)
  if ($started -match 'Error') { Write-Host "  am start: $started" }
  Start-Sleep -Seconds 5
}

Write-Host '== reading verdicts'
$labels = @('MEETS_BASIC_INTEGRITY', 'MEETS_DEVICE_INTEGRITY', 'MEETS_STRONG_INTEGRITY')
$seen = @{}
$evidence = ''
$deadline = (Get-Date).AddMinutes($WaitMinutes)
while ($true) {
  AdbText @('shell', 'uiautomator', 'dump', '/sdcard/kl-ui.xml') | Out-Null
  $xml = AdbRaw @('shell', 'cat', '/sdcard/kl-ui.xml')
  $evidence = $xml
  foreach ($l in $labels) {
    if ($xml -match $l) { $seen[$l] = $true }
  }
  $missing = @($labels | Where-Object { -not $seen.ContainsKey($_) })
  if ($missing.Count -eq 0) { break }
  if ((Get-Date) -gt $deadline) { break }
  Start-Sleep -Seconds $PollSeconds
}

$dir = Split-Path -Parent (Join-Path $root $Dump)
if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
if ($evidence -ne '') {
  [System.IO.File]::WriteAllText((Join-Path $root $Dump), $evidence, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "  ui dump -> $Dump"
}

$ok = $true
foreach ($l in $labels) {
  if ($seen.ContainsKey($l)) {
    Write-Host "PASS   $l"
  } else {
    Write-Host "FAIL   $l"
    $ok = $false
  }
}

if (-not $ok) {
  Write-Host ''
  Write-Host 'Hints:'
  Write-Host '  - BASIC missing: target list / injection / GMS key generation'
  Write-Host '  - DEVICE missing: certified identity (fingerprint + patch level)'
  Write-Host '  - STRONG missing: keybox chain must root at Key Attestation CA1 (core keybox-verify)'
  Write-Host '  - verdicts are cached per app; clear Play Store / GMS data to force a new check'
  exit 1
}

Write-Host ''
Write-Host 'three-green: PASS'
exit 0
