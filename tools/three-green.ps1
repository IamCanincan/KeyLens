# KeyLens v5 - Play Integrity three-green acceptance helper.
#
# The checker can be driven even while the keyguard is up: its activity still
# renders and uiautomator can read the tree. Use -NoUnlock to skip the unlock
# wait, and -TapRequest to press the checker's request button automatically.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\three-green.ps1 -NoUnlock -TapRequest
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
  [switch]$NoUnlock,
  [switch]$TapRequest,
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

function CenterOf([string]$xml, [string]$needle) {
  $re = '<node[^>]*text="' + [regex]::Escape($needle) + '"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"'
  $m = [regex]::Match($xml, $re)
  if (-not $m.Success) { return $null }
  $x = [int](([int]$m.Groups[1].Value + [int]$m.Groups[3].Value) / 2)
  $y = [int](([int]$m.Groups[2].Value + [int]$m.Groups[4].Value) / 2)
  return @($x, $y)
}

function Texts([string]$xml) {
  return [regex]::Matches($xml, 'text="([^"]*)"') | ForEach-Object { $_.Groups[1].Value } | Where-Object { $_.Trim() -ne '' }
}

function AllCenters([string]$xml, [string]$needle) {
  $re = '<node[^>]*text="' + [regex]::Escape($needle) + '"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"'
  $out = New-Object System.Collections.ArrayList
  foreach ($m in [regex]::Matches($xml, $re)) {
    $x = [int](([int]$m.Groups[1].Value + [int]$m.Groups[3].Value) / 2)
    $y = [int](([int]$m.Groups[2].Value + [int]$m.Groups[4].Value) / 2)
    [void]$out.Add(@($x, $y))
  }
  return $out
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

if (-not $NoUnlock) {
  Write-Host '== waiting for unlock'
  $deadline = (Get-Date).AddMinutes($WaitMinutes)
  while ($true) {
    $w = AdbRaw @('shell', 'dumpsys window')
    if ($w -notmatch 'isKeyguardShowing=true') { break }
    if ((Get-Date) -gt $deadline) {
      Write-Host "  still locked after $WaitMinutes min; continuing anyway (the checker UI is readable behind the keyguard)"
      break
    }
    Write-Host '  screen locked - please unlock the device (PIN/pattern)'
    Start-Sleep -Seconds 5
  }
}

if (-not $NoStart) {
  Write-Host "== launching $Package"
  $pkgs = AdbRaw @('shell', 'pm list packages')
  if ($pkgs -notmatch [regex]::Escape($Package)) {
    Write-Host "FAIL $Package is not installed; run tools/get-pi-checker.sh first."
    exit 1
  }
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
  Start-Sleep -Seconds 4
}

if ($TapRequest) {
  Write-Host '== tapping the request button'
  AdbText @('shell', 'uiautomator', 'dump', '/sdcard/kl-ui.xml') | Out-Null
  $xml0 = AdbRaw @('shell', 'cat', '/sdcard/kl-ui.xml')
  # "Check Verdict: local" must be selected or the checker asks for a server URL.
  $locals = @(AllCenters $xml0 'local')
  if ($locals.Count -ge 2) {
    $pick = $locals[$locals.Count - 1]
    AdbText @('shell', 'input', 'tap', "$($pick[0])", "$($pick[1])") | Out-Null
    Write-Host "  selected local verdict at $($pick[0]),$($pick[1])"
    Start-Sleep -Seconds 1
  }
  $spot = CenterOf $xml0 'Make Play Integrity Request'
  if ($null -eq $spot) {
    Write-Host '  request button not found; is the Play Integrity tab open?'
  } else {
    AdbText @('shell', 'input', 'tap', "$($spot[0])", "$($spot[1])") | Out-Null
    Write-Host "  tapped at $($spot[0]),$($spot[1])"
    Start-Sleep -Seconds 8
  }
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
  Write-Host '== visible texts'
  $all = @(Texts $evidence)
  Write-Host ('  ' + ($all -join ' | '))
  if ($evidence -match 'NO_INTEGRITY') {
    Write-Host '== verdict: NO_INTEGRITY (device recognition failed)'
  }
  Write-Host ''
  Write-Host 'Hints:'
  Write-Host '  - ALL UNEVALUATED for every field means Google refused to evaluate the token;'
  Write-Host '    usually a rejected/untrusted attestation chain (banned keybox) rather than a UI issue.'
  Write-Host '  - BASIC missing: target list / injection / GMS key generation (core status + attest-log)'
  Write-Host '  - DEVICE missing: certified identity (fingerprint + patch level)'
  Write-Host '  - STRONG missing: keybox chain must root at Key Attestation CA1 (core keybox-verify)'
  Write-Host '  - verdicts are cached per app; clear Play Store / GMS data to force a new check'
  Write-Host '  - raw JSON: logcat -d | Select-String System.out'
  exit 1
}

Write-Host ''
Write-Host 'three-green: PASS'
exit 0
