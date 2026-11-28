#!/bin/sh
# KeyLens 原生后端的身份闸：模块 id/name/作者/版本、打包产物名、运行时路径
# 都必须还是 KeyLens；旧名 keylens_keymint 只允许出现在迁移/清理解释里。

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
M="$REPO/native/automation"
T=$(mktemp -d 2>/dev/null) || exit 99
trap 'rm -rf "$T"' 0 1 2 15
pass=0
fail=0

check_eq() {
  if [ "$2" = "$3" ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "$1"
  else
    fail=$((fail + 1))
    printf 'FAIL %s (want [%s], got [%s])\n' "$1" "$2" "$3"
  fi
}

has() {
  if grep -q -F -- "$2" "$3" 2>/dev/null; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "$1"
  else
    fail=$((fail + 1))
    printf 'FAIL %s (missing [%s] in %s)\n' "$1" "$2" "$3"
  fi
}

lacks() {
  if grep -q -F -- "$2" "$3" 2>/dev/null; then
    fail=$((fail + 1))
    printf 'FAIL %s (unexpected [%s] in %s)\n' "$1" "$2" "$3"
  else
    pass=$((pass + 1))
    printf 'ok   %s\n' "$1"
  fi
}

PROP="$M/module.prop"
check_eq "id" "keylens" "$(sed -n 's/^id=//p' "$PROP")"
check_eq "name" "KeyLens" "$(sed -n 's/^name=//p' "$PROP")"
check_eq "author" "IamCanincan" "$(sed -n 's/^author=//p' "$PROP")"
vc=$(sed -n 's/^versionCode=//p' "$PROP")
case "$vc" in
  ''|*[!0-9]*) fail=$((fail + 1)); printf 'FAIL versionCode is not numeric [%s]\n' "$vc" ;;
  *) if [ "$vc" -gt 2026110502 ]; then
       pass=$((pass + 1)); printf 'ok   versionCode above predecessor (%s)\n' "$vc"
     else
       fail=$((fail + 1)); printf 'FAIL versionCode not above predecessor (%s)\n' "$vc"
     fi ;;
esac
has "updateJson kept" "updateJson=https://raw.githubusercontent.com/IamCanincan/KeyLens/main/update.json" "$PROP"
has "minKsuVersion kept" "minKsuVersion=10000" "$PROP"
lacks "module.prop has no old product name" "KeyMint Backend" "$PROP"
lacks "module.prop has no old module id" "id=keylens_keymint" "$PROP"

BUILD="$M/build-module.sh"
has "build stage is keylens" 'STAGE="$OUT/module/keylens"' "$BUILD"
has "build installs libkeylens.so" "lib/libkeylens.so" "$BUILD"
has "build installs keylens-inject" "bin/keylens-inject" "$BUILD"
has "build includes customize.sh" "customize.sh" "$BUILD"
has "build includes META-INF" "META-INF" "$BUILD"
has "zip name comes from module.prop" 'ZIP="$OUT/$NAME-$VER.zip"' "$BUILD"
lacks "build has no old stage" "module/keylens_keymint" "$BUILD"
lacks "build has no old lib name" "libkeylens_keymint.so" "$BUILD"

SVC="$M/service.sh"
has "service active lib" "LIB=/data/misc/keystore/.kl-keylens.so" "$SVC"
has "service injector from module" 'INJECTOR="$MODDIR/bin/keylens-inject"' "$SVC"
lacks "service does not stage injector in tmp" 'cp -f "$MODDIR/bin/keylens-inject" /data/local/tmp' "$SVC"
has "service kills stray watchers" 'for name in keylens-watch keyelens-watch' "$SVC"
has "service syncs lib atomically" 'mv -f "$LIB.new" "$LIB"' "$SVC"
sync_ok() {
  grep -q -F 'mv -f "$LIB.new" "$LIB"' "$1" &&
  e=$(grep -n -F 'ensure_lib || return 1' "$1" | head -1 | cut -d: -f1) &&
  h=$(grep -n -F 'grep -q kl-keylens "/proc/$p/maps"' "$1" | head -1 | cut -d: -f1) &&
  [ -n "$e" ] && [ -n "$h" ] && [ "$e" -lt "$h" ]
}
if sync_ok "$SVC"; then
  pass=$((pass + 1)); printf 'ok   service syncs before the injected check\n'
else
  fail=$((fail + 1)); printf 'FAIL service syncs after the injected check (stale runtime lib)\n'
fi
SYNMUT="$T/service.sh"
sed '/ensure_lib || return 1/d' "$SVC" >"$SYNMUT"
if sync_ok "$SYNMUT"; then
  fail=$((fail + 1)); printf 'FAIL sync mutation not caught\n'
else
  pass=$((pass + 1)); printf 'ok   sync mutation caught\n'
fi
has "service watchdog pid" "PIDFILE=$KL_PID" "$SVC"
has "service new marker" "kl-keylens" "$SVC"
has "common home" "KL_HOME=/data/adb/keylens" "$M/common.sh"
has "service migrates home" "kl_migrate_home" "$SVC"
has "post-fs migrates home" "kl_migrate_home" "$M/post-fs-data.sh"
has "webui migrates home" "kl_migrate_home" "$M/webui.sh"
lacks "service has no old active lib" "LIB=/data/misc/keystore/.kl-keymint.so" "$SVC"
lacks "service has no old module lib" 'MODLIB="$MODDIR/lib/libkeylens_keymint.so"' "$SVC"
lacks "service has no old injector" "INJECTOR=/data/local/tmp/kl-inject" "$SVC"

# 单一入口：不再有 KSU 终端 action.sh，健康检查只在 WebUI 体检里。
if [ -e "$M/action.sh" ]; then
  fail=$((fail + 1)); printf 'FAIL action.sh still present (second entry)\n'
else
  pass=$((pass + 1)); printf 'ok   webui is the only entry (no action.sh)\n'
fi
lacks "build does not ship action.sh" "action.sh" "$M/build-module.sh"

has "customize still cleans old module dir" "modules/keylens_keymint" "$M/customize.sh"
has "uninstall still cleans old module dir" "modules/keylens_keymint" "$M/uninstall.sh"

# 变异自证：把 id 改成旧名后，同一个身份判据必须不再通过。
MUT="$T/module.prop"
sed 's/^id=keylens$/id=keylens_keymint/' "$PROP" >"$MUT"
prop_ok() {
  [ "$(sed -n 's/^id=//p' "$1")" = keylens ] &&
  [ "$(sed -n 's/^name=//p' "$1")" = KeyLens ] &&
  [ "$(sed -n 's/^author=//p' "$1")" = IamCanincan ]
}
if prop_ok "$PROP"; then
  pass=$((pass + 1)); printf 'ok   identity predicate accepts the real module.prop\n'
else
  fail=$((fail + 1)); printf 'FAIL identity predicate rejects the real module.prop\n'
fi
if prop_ok "$MUT"; then
  fail=$((fail + 1)); printf 'FAIL mutation not caught (old id still passed)\n'
else
  pass=$((pass + 1)); printf 'ok   mutation caught (old id rejected)\n'
fi

# 身份层要保持 Java Build 与原生属性同源：manufacturer/版本字段必须落到
# apply_properties 的覆盖表里，first_api_level 不能再写死 32。
IDC="$REPO/native/keylens-identity/identity.cpp"
WATCH="$REPO/native/keylens-watch.cpp"
identity_ok() {
  grep -q -F 'ro.product.manufacturer' "$1" &&
  grep -q -F 'ro.build.version.release' "$1" &&
  grep -q -F 'ro.board.first_api_level", cfg.get("DEVICE_INITIAL_SDK_INT")' "$1" &&
  ! grep -q -F 'ro.board.first_api_level", "32"' "$1"
}
has "identity patches manufacturer prop" 'ro.product.manufacturer' "$IDC"
has "identity patches version release" 'ro.build.version.release' "$IDC"
has "identity derives first api level" 'ro.board.first_api_level", cfg.get("DEVICE_INITIAL_SDK_INT")' "$IDC"
lacks "identity no hardcoded board api" 'ro.board.first_api_level", "32"' "$IDC"
if identity_ok "$IDC"; then
  pass=$((pass + 1)); printf 'ok   identity predicate accepts the real source\n'
else
  fail=$((fail + 1)); printf 'FAIL identity predicate rejects the real source\n'
fi
IDMUT="$T/identity.cpp"
sed 's/ro\.product\.manufacturer/ro.product.vendor/' "$IDC" >"$IDMUT"
if identity_ok "$IDMUT"; then
  fail=$((fail + 1)); printf 'FAIL identity mutation not caught\n'
else
  pass=$((pass + 1)); printf 'ok   identity mutation caught\n'
fi

watch_ok() {
  grep -q -F 'SelfDir() + "/keylens-inject"' "$1" &&
  ! grep -q -F '/data/local/tmp/keylens-inject' "$1"
}
has "watcher injects from own bin" 'SelfDir() + "/keylens-inject"' "$WATCH"
lacks "watcher has no tmp injector path" '/data/local/tmp/keylens-inject' "$WATCH"
if watch_ok "$WATCH"; then
  pass=$((pass + 1)); printf 'ok   watcher predicate accepts the real source\n'
else
  fail=$((fail + 1)); printf 'FAIL watcher predicate rejects the real source\n'
fi
WMUT="$T/watcher.cpp"
sed 's|SelfDir() + "/keylens-inject"|"/data/local/tmp/keylens-inject"|' "$WATCH" >"$WMUT"
if watch_ok "$WMUT"; then
  fail=$((fail + 1)); printf 'FAIL watcher mutation not caught\n'
else
  pass=$((pass + 1)); printf 'ok   watcher mutation caught\n'
fi

printf 'checks=%s failures=%s\n' "$((pass + fail))" "$fail"
[ "$fail" -eq 0 ] || exit 1
exit 0
