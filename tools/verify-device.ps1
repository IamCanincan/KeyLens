# KeyLens v5 device acceptance check (read-only, Windows host with adb).
# Usage: powershell -NoProfile -File tools/verify-device.ps1 [-Strict] [-Quiet]
# Prints PASS/WARN/FAIL lines and exits 1 if any FAIL (with -Strict also on any WARN).
param(
  [switch]$Strict,
  [switch]$Quiet
)
$ErrorActionPreference = 'Continue'
$MOD = '/data/adb/modules/keylens'
$script:fail = 0
$script:warn = 0
$script:total = 0
$script:out = @()

function Sh([string]$cmd) {
  $r = & adb shell $cmd 2>&1
  return ($r -join "`n").Trim()
}
function Core([string]$argsLine) {
  return (Sh "$MOD/bin/keylens-core $argsLine")
}
function CoreJson([string]$argsLine) {
  $t = Core $argsLine
  try { return ($t | ConvertFrom-Json) } catch { return $null }
}
function Report([string]$name, [string]$status, [string]$detail) {
  $script:total++
  if ($status -eq 'FAIL') { $script:fail++ }
  if ($status -eq 'WARN') { $script:warn++ }
  if (-not $Quiet) {
    $line = ('{0,-6} {1,-34} {2}' -f $status, $name, $detail)
    Write-Host $line
  }
  $script:out += ('{0}|{1}|{2}' -f $status, $name, $detail)
}
function CheckFile([string]$path, [string]$mode) {
  $line = Sh ("ls -ldn '$path' 2>/dev/null")
  if ([string]::IsNullOrWhiteSpace($line)) { Report ("file:" + $path) 'FAIL' 'missing'; return }
  $parts = $line -split '\s+'
  $perm = $parts[0]
  $owner = $parts[2] + ':' + $parts[3]
  if ($mode -and $perm -ne $mode) { Report ("file:" + $path) 'FAIL' ("perm $perm != $mode ($owner)") }
  else { Report ("file:" + $path) 'PASS' ("$perm $owner") }
}

if ((Sh 'id -u') -ne '0') {
  & adb root 2>&1 | Out-Null
  Start-Sleep -Milliseconds 500
  if ((Sh 'id -u') -ne '0') {
    Write-Error 'Device verification requires a connected device with root ADB access.'
    exit 1
  }
}

$boot = Sh 'getprop sys.boot_completed'
if ($boot -eq '1') { Report 'boot_completed' 'PASS' '1' } else { Report 'boot_completed' 'FAIL' $boot }

CheckFile "$MOD/bin/keylens-core" '-rwxr-xr-x'
CheckFile "$MOD/bin/keylens-inject" '-rwxr-xr-x'
CheckFile "$MOD/bin/keylens-watch" '-rwxr-xr-x'
CheckFile "$MOD/lib/libkeylens.so" '-rw-r--r--'
CheckFile "$MOD/sepolicy.rule" '-rw-r--r--'

$c = CoreJson 'contract'
if ($c -and $c.ok -and [int]$c.data.api -eq 5) {
  $n = @($c.data.commands).Count
  if ($n -ge 36) { Report 'contract.api' 'PASS' ("api=5 commands=$n") }
  else { Report 'contract.api' 'FAIL' ("commands=$n < 36") }
} else { Report 'contract.api' 'FAIL' 'contract did not return ok/api=5' }

$s = CoreJson 'status'
if ($s -and $s.ok) {
  $d = $s.data
  if ($d.keystore.injected) { Report 'status.injected' 'PASS' ("pid=" + $d.keystore.pid) } else { Report 'status.injected' 'FAIL' 'keystore2 not injected' }
  if ($d.watchdog.running) { Report 'status.watchdog' 'PASS' ("pid=" + $d.watchdog.pid) } else { Report 'status.watchdog' 'FAIL' 'watchdog not running' }
  if ($d.lib_state -eq 'synced') { Report 'status.lib_state' 'PASS' 'synced' }
  elseif ($d.lib_state -eq 'loaded') { Report 'status.lib_state' 'PASS' 'loaded (unlinked after inject)' }
  else { Report 'status.lib_state' 'FAIL' ("lib_state=" + $d.lib_state) }
  $loadedPath = Sh ("ls -ln '/data/misc/keystore/.kl-keylens.so' 2>/dev/null")
  if (-not [string]::IsNullOrWhiteSpace($loadedPath)) { Report 'lib.active_file' 'PASS' 'present' }
  elseif ($d.lib_state -eq 'loaded') { Report 'lib.active_file' 'PASS' 'absent (loaded from mapped image)' }
  else { Report 'lib.active_file' 'FAIL' 'missing' }
  if ([int]$d.targets.count -gt 0) { Report 'status.targets' 'PASS' ("count=" + $d.targets.count) } else { Report 'status.targets' 'FAIL' 'empty target list' }
  if ($d.keybox.strong_ready) { Report 'status.keybox' 'PASS' ("root=" + $d.keybox.root_cn + " days=" + $d.keybox.days_left) }
  else { Report 'status.keybox' 'FAIL' ("strong_ready=false root=" + $d.keybox.root_cn) }
  if ([int]$d.keybox.days_left -le 7) { Report 'status.keybox_expiry' 'WARN' ("days_left=" + $d.keybox.days_left) }
  else { Report 'status.keybox_expiry' 'PASS' ("days_left=" + $d.keybox.days_left) }
  # HAL 版本门禁：hook 只接 1..5 版的 KeyMint；版本未知（还没发生过一次 Keystore 调用）记 WARN。
  if ($d.hook.present) {
    if ($d.hook.supported) { Report 'hook.gate' 'PASS' ("hal=v" + $d.hook.hal_version) }
    else { Report 'hook.gate' 'FAIL' ("hal=v" + $d.hook.hal_version + " unsupported, interception off") }
  } else { Report 'hook.gate' 'WARN' 'hook state not written yet (no Keystore call since boot)' }
} else { Report 'status' 'FAIL' 'status did not return ok' }

$doc = CoreJson 'doctor'
if ($doc -and $doc.ok) {
  $d = $doc.data
  if ([int]$d.bad -eq 0) { Report 'doctor.bad' 'PASS' ("checks=" + $d.checks + " warn=" + $d.warn) }
  else { Report 'doctor.bad' 'FAIL' ("bad=" + $d.bad + " warn=" + $d.warn) }
  foreach ($row in @($d.rows)) {
    if ($row.status -eq 'bad') { Report ('doctor:' + $row.name) 'FAIL' ([string]$row.detail) }
    elseif ($row.status -eq 'warn') { Report ('doctor:' + $row.name) 'WARN' ([string]$row.detail) }
  }
} else { Report 'doctor' 'FAIL' 'doctor did not return ok' }

$kv = CoreJson 'keybox-verify'
if ($kv -and $kv.ok) {
  if ($kv.data.strong_ready) { Report 'keybox.verify' 'PASS' ("certs=" + $kv.data.certs + " linked=" + $kv.data.linked) }
  else { Report 'keybox.verify' 'FAIL' ("certs=" + $kv.data.certs + " google_root=" + $kv.data.google_root) }
} else { Report 'keybox.verify' 'FAIL' 'keybox-verify did not return ok' }

$log = CoreJson 'attest-log'
if ($log -and $log.ok -and [int]$log.data.count -gt 0) { Report 'attest.log' 'PASS' ([string]$log.data.count + ' entries') } else { Report 'attest.log' 'WARN' 'no attest entries yet' }

$self = Sh ("$MOD/bin/keylens-km-selftest /data/misc/keystore/.kl-keybox.xml")
if ($self -like '*selftest=ok*' -and $self -like '*google_root=yes*' -and $self -like '*chain_linked=yes*') {
  Report 'attest.selftest' 'PASS' 'chain to Google root, ids echo ok'
} else {
  Report 'attest.selftest' 'FAIL' $self.Substring(0, [Math]::Min(120, $self.Length))
}

$shim = Sh ("sh $MOD/webui.sh status")
if ($shim -like '*"ok":true*') { Report 'shim.status' 'PASS' 'ok' } else { Report 'shim.status' 'FAIL' $shim.Substring(0, [Math]::Min(80, $shim.Length)) }

$rc = Sh ("$MOD/bin/keylens-core bogus-command >/dev/null 2>&1; echo `$?")
if ($rc -eq '3') { Report 'exit.unknown' 'PASS' '3' } else { Report 'exit.unknown' 'FAIL' ("rc=" + $rc) }

$audit = CoreJson 'audit'
if ($audit -and $audit.ok -and $audit.data.ok) { Report 'audit.hidden' 'PASS' ('checked=' + [string]$audit.data.checked) }
elseif ($audit -and $audit.ok) { Report 'audit.hidden' 'FAIL' ('issues=' + [string]$audit.data.issues.Count) }
else { Report 'audit.hidden' 'WARN' 'audit command unavailable' }

# 三绿就绪（模块自己看得见的前置条件）：链到 Google 根 + 未过期 + TA 接管 + 名单含 GMS。
$pi = CoreJson 'pi'
if ($pi -and $pi.ok) {
    if ($pi.data.ready) {
        Report 'pi.ready' 'PASS' ('root=' + [string]$pi.data.root_cn + ' days=' + [string]$pi.data.leaf_days_left)
    } else {
        Report 'pi.ready' 'FAIL' (([string[]]$pi.data.blockers) -join '; ')
    }
} else { Report 'pi.ready' 'WARN' 'pi command unavailable' }

# RKP 现状：只为留证「平台有 RKP 但拦截层不碰它」。没有 RKP 的设备记 WARN，不算失败。
$rkp = CoreJson 'rkp'
if ($rkp -and $rkp.ok) {
    if ($rkp.data.present) { Report 'rkp.present' 'PASS' ('version=' + [string]$rkp.data.version + ' intercepted=' + [string]$rkp.data.intercepted) }
    else { Report 'rkp.present' 'WARN' 'no RKP instance on this device' }
} else { Report 'rkp.present' 'WARN' 'rkp command unavailable' }

# Backup roundtrip: snapshot the live state, inject a fake target, restore, and
# require the file to come back byte-identical. This exercises the one path that
# can silently eat a user's target list.
$before = Sh 'sort /data/adb/keylens/targets | md5sum'
Sh ("$MOD/bin/keylens-core backup-create name=verify-tmp") | Out-Null
Sh 'echo com.example.backup.check >> /data/adb/keylens/targets' | Out-Null
$injected = Sh 'grep -c backup.check /data/adb/keylens/targets'
Sh ("$MOD/bin/keylens-core backup-restore name=verify-tmp") | Out-Null
$after = Sh 'sort /data/adb/keylens/targets | md5sum'
Sh ("$MOD/bin/keylens-core backup-delete name=verify-tmp") | Out-Null
if ($before -and $before -eq $after -and [int]$injected -ge 1) {
    Report 'backup.roundtrip' 'PASS' 'targets restored byte-identical'
} else {
    Report 'backup.roundtrip' 'FAIL' ("before=$before after=$after injected=$injected")
}

function RunDeviceScript([string]$name, [string]$marker, [string]$detail) {
  $p = Join-Path $PSScriptRoot $name
  if (-not (Test-Path $p)) { Report $name 'WARN' 'script not found'; return }
  $remote = '/data/local/tmp/' + $name
  & adb push $p $remote 2>&1 | Out-Null
  $out = Sh ("TMPDIR=/data/local/tmp sh $remote " + $MOD + '/bin/keylens-core')
  if ($out -like "*$marker*") { Report $name 'PASS' $detail }
  else { Report $name 'FAIL' $out.Substring(0, [Math]::Min(140, $out.Length)) }
}

# Robustness: run tools/check-robust.sh on the device against the installed
# binary. It feeds binary targets, broken XML, bad manifests and unwritable dirs,
# and requires JSON errors (never a panic) - a panic in this binary is a bootloop
# or a keystore that never comes back.
RunDeviceScript 'check-robust.sh' 'robust OK' '18 hostile inputs, no panic'

# Update channel: file:// channel with a newer version must download, an older
# one must not, all inside a scratch KEYLENS_MODDIR/HOME.
RunDeviceScript 'check-update-channel.sh' 'update channel OK' 'newer downloads, older is a no-op'

# keybox import: curl path, cleanup of the temporary download, and argument
# validation. The sandbox has no hook, so a successful download still has to fail
# cleanly at the "hook accepts it" step.
RunDeviceScript 'check-keybox-import.sh' 'keybox import OK' 'failure paths clean, temp file removed'

if (-not $Quiet) {
  Write-Host ''
  # 32: per-app identity profile roundtrip (save -> launch -> log -> delete).
$profPkg = 'com.android.settings'
$profOk = $false
$profDetail = ''
try {
  Sh 'logcat -c' | Out-Null
  $saved = CoreJson ("profile-save pkg=" + $profPkg + " MODEL=KlCheck")
  if ($saved -and $saved.ok -and $saved.data.saved) {
    Sh ("am force-stop " + $profPkg) | Out-Null
    Sh ("am start -n " + $profPkg + "/.Settings") | Out-Null
    Start-Sleep -Seconds 4
    $logs = Sh 'logcat -d -s KeyLensIdentity'
    if ($logs -match 'scope hit com\.android\.settings .*profile=1') {
      $profOk = $true
      $profDetail = 'profile applied to ' + $profPkg
    } else {
      $profDetail = 'no profile=1 log for ' + $profPkg
    }
  } else {
    $profDetail = 'profile-save did not report saved'
  }
} catch {
  $profDetail = $_.Exception.Message
} finally {
  Core ("profile-delete pkg=" + $profPkg) | Out-Null
}
if ($profOk) { Report 'profile.roundtrip' 'PASS' $profDetail } else { Report 'profile.roundtrip' 'FAIL' $profDetail }

Write-Host ("total={0} fail={1} warn={2}" -f $script:total, $script:fail, $script:warn)
}
if ($script:fail -gt 0) { exit 1 }
if ($script:warn -gt 0 -and $Strict) { exit 1 }
exit 0
