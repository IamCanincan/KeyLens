#Requires -Version 5.1
# Import a keybox XML from this computer into the module pool on the device.
#
#   powershell -File tools/keybox-import.ps1 -File C:\path\keybox.xml
#   powershell -File tools/keybox-import.ps1 -File keybox.xml -Name longterm.xml
#   powershell -File tools/keybox-import.ps1 -File keybox.xml -Keep
#
# Default: push to /data/local/tmp, import (dedupes by sha256), delete temp, and
# leave the newly imported box as the active one. -Keep keeps the temp file.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$File,
    [string]$Name,
    [switch]$Keep
)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
$remote = '/data/local/tmp/kl-keybox-import.xml'

function AdbRaw([string[]]$argv) {
    & adb.exe @argv 2>&1 | Out-Null
    return $LASTEXITCODE
}
function AdbText([string[]]$argv) {
    return (& adb.exe @argv 2>&1) -join "`n"
}

if (-not (Test-Path -LiteralPath $File)) { throw "no such file: $File" }
$item = Get-Item -LiteralPath $File
Write-Host ("keybox-import: " + $item.Name + " (" + $item.Length + " bytes)")

if ((AdbRaw @('root')) -ne 0) { throw 'adb root failed' }
Start-Sleep -Milliseconds 800
if ((AdbRaw @('wait-for-device')) -ne 0) { throw 'device not available' }
$push = AdbText @('push', $item.FullName, $remote)
Write-Host ("push: " + ($push -split "`n" | Select-Object -Last 1))

$cmd = '/data/adb/modules/keylens/bin/keylens-core'
$args2 = @('shell', "$cmd keybox-import path=$remote")
if ($Name) { $args2[1] = "$cmd keybox-import path=$remote name=$Name" }
$out = AdbText $args2
Write-Host $out
if ($out -notmatch '"ok":true') { throw 'keybox-import failed' }
if ($out -notmatch '"google_root":true') {
    Write-Warning 'root is not Google Key Attestation CA: STRONG will not pass with this box'
}
if (-not $Keep) {
    AdbRaw @('shell', "rm -f $remote") | Out-Null
    Write-Host 'temp file removed'
} else {
    Write-Host ("temp kept at " + $remote)
}
