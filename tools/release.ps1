# KeyLens v5 - one-shot release pipeline.
#
#   Build in WSL. Device installation and verification require -Install.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\release.ps1
#   ... -Install             # build, hot-install, then verify
#   ... -Install -SkipVerify # build and hot-install only
#   ... -Install -ThreeGreen # also wait for unlock and read Play Integrity verdicts
#   ... -SkipNative         # reuse existing native/out artifacts
#
# Keep this file pure ASCII: PowerShell 5.1 reads BOM-less UTF-8 as ANSI.

param(
  [switch]$SkipInstall,
  [switch]$SkipVerify,
  [switch]$ThreeGreen,
  [switch]$SkipNative,
  [switch]$Install
)

if ($Install -and $SkipInstall) { throw 'Choose either -Install or -SkipInstall.' }
if ($ThreeGreen -and (-not $Install -or $SkipVerify)) { throw '-ThreeGreen requires -Install with verification enabled.' }

$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$ps = Join-Path $PSHOME 'powershell.exe'

Write-Host '== build (WSL)'
$wslArgs = @('-d', 'Debian', '--cd', $root, '--', 'env')
if ($SkipNative) { $wslArgs += 'KL_SKIP_NATIVE=1' }
$wslArgs += @('sh', 'tools/build.sh')
& wsl.exe @wslArgs
if ($LASTEXITCODE -ne 0) {
  Write-Host "FAIL build (rc=$LASTEXITCODE)"
  exit 1
}

$sumFile = Join-Path $root 'dist/sha256sum.txt'
if (Test-Path -LiteralPath $sumFile) {
  $sum = (Get-Content -LiteralPath $sumFile -Raw).Trim()
  Write-Host "  $sum"
} else {
  Write-Host 'WARN dist/sha256sum.txt missing'
}

if (-not $Install) {
  Write-Host ''
  Write-Host 'release: built only (install skipped)'
  exit 0
}

Write-Host '== install'
& $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'tools/install-device.ps1')
if ($LASTEXITCODE -ne 0) {
  Write-Host "FAIL install (rc=$LASTEXITCODE)"
  exit 1
}

if ($SkipVerify) {
  Write-Host ''
  Write-Host 'release: installed (verify skipped)'
  exit 0
}

Write-Host '== verify'
& $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'tools/verify-device.ps1')
if ($LASTEXITCODE -ne 0) {
  Write-Host "FAIL verify (rc=$LASTEXITCODE)"
  exit 1
}

if ($ThreeGreen) {
  Write-Host '== three-green (Play store check)'
  # Unlocked device required: Play store cannot start from the keyguard.
  & node (Join-Path $root 'tools/pi-play.mjs') --wait 40
  if ($LASTEXITCODE -ne 0) {
    Write-Host "FAIL three-green (rc=$LASTEXITCODE)"
    Write-Host '  locked device? SPIC fallback: powershell -File tools/three-green.ps1 -NoUnlock -TapRequest'
    exit 1
  }
}

Write-Host ''
Write-Host 'release: ok'
exit 0
