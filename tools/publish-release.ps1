# Publish a GitHub release for the current module version and advance the update channel.
#
#   .\tools\publish-release.ps1 -DryRun        # show what would happen
#   $env:GH_TOKEN = 'ghp_...'; .\tools\publish-release.ps1
#
# Needs: gh (logged in or GH_TOKEN), git push rights, WSL for the build.
param(
    [string]$Version = '',
    [string]$Token = $env:GH_TOKEN,
    [switch]$SkipBuild,
    [switch]$SkipPush,
    [switch]$DryRun
)
$ErrorActionPreference = 'Continue'
Set-Location (Split-Path -Parent $PSScriptRoot)
$repo = 'IamCanincan/KeyLens'

function Step($msg) { Write-Host "== $msg" }

if (-not $Version) {
    $prop = Get-Content module\module.prop -Raw
    $m = [regex]::Match($prop, '(?m)^version=(.+)$')
    if (-not $m.Success) { throw 'module/module.prop has no version' }
    $Version = $m.Groups[1].Value.Trim()
}
# The zip, the release tag and update.json all carry the "v" prefix (v5.0.0);
# accept -Version 5.0.0 and normalise to v5.0.0 so the zip path matches the build.
if ($Version -notmatch '^v') { $Version = "v$Version" }
$zip = "dist/KeyLens-$Version.zip"

if (-not $SkipBuild) {
    Step "build $Version"
    if ($DryRun) { Write-Host "   would run: wsl -d Debian --cd <repo> -- sh tools/build.sh" }
    else {
        wsl.exe -d Debian --cd (Get-Location).Path -- sh tools/build.sh
        if ($LASTEXITCODE -ne 0) { throw "build failed ($LASTEXITCODE)" }
    }
}
if (-not (Test-Path $zip)) { throw "missing $zip; build first or drop -SkipBuild" }

Step "release notes"
$notes = "dist/release-notes-$Version.md"
if ($DryRun) { Write-Host "   would write $notes from CHANGELOG.md head" }
else {
    $changelog = Get-Content CHANGELOG.md -Raw
    $idx = $changelog.IndexOf('#### ')
    $head = if ($idx -ge 0) { $changelog.Substring(0, $idx) } else { $changelog }
    Set-Content -Path $notes -Value $head.Trim() -Encoding utf8
}

Step "gh release"
$ghArgs = @('release', 'create', $Version, $zip, '--repo', $repo, '--title', "KeyLens $Version", '--notes-file', $notes)
if ($DryRun) { Write-Host ("   gh " + ($ghArgs -join ' ')) }
else {
    if (-not $Token) { throw 'GH_TOKEN is empty; export a token with repo scope first' }
    $env:GH_TOKEN = $Token
    & gh @ghArgs
    if ($LASTEXITCODE -ne 0) { throw "gh release create failed ($LASTEXITCODE)" }
}

Step 'advance update.json'
if ($DryRun) { Write-Host '   would run: node tools/make-update-json.mjs --write-root' }
else {
    node tools/make-update-json.mjs --write-root
    if ($LASTEXITCODE -ne 0) { throw 'make-update-json failed' }
}

Step 'check update channel'
if ($DryRun) { Write-Host '   would run: node tools/check-release.mjs --strict' }
else {
    node tools/check-release.mjs --strict
    if ($LASTEXITCODE -ne 0) { throw 'check-release failed: update.json does not match module/module.prop' }
}

Step 'commit + push update channel'
$branch = (git rev-parse --abbrev-ref HEAD).Trim()
if ($DryRun) {
    Write-Host "   would commit update.json and push origin $branch"
} elseif (-not $SkipPush) {
    git add update.json
    git commit -m "release: $Version update channel" | Out-Null
    git -c http.version=HTTP/1.1 push origin $branch
    if ($LASTEXITCODE -ne 0) { throw 'git push failed' }
}

Step "done: $Version"
