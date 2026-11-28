#!/bin/sh
# 自动纳入新装第三方应用：首次全量、装新、卸载移出、手动移出不回加、开关、
# 以及一条变异自证。纯主机侧，pm 用桩。

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
T=$(mktemp -d 2>/dev/null) || exit 99
trap 'rm -rf "$T"' 0 1 2 15
mkdir -p "$T/bin" "$T/tmp"
cat >"$T/bin/pm" <<'PM'
#!/bin/sh
cat "$KL_TEST_INSTALLED" 2>/dev/null | sed 's/^/package:/'
PM
chmod +x "$T/bin/pm"
PATH="$T/bin:$PATH"
export PATH
pass=0
fail=0
ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf 'FAIL %s\n' "$1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (want [$2] got [$3])"; fi; }
has() { if grep -qxF "$2" "$3" 2>/dev/null; then ok "$1"; else bad "$1 (missing $2)"; fi; }
hasnt() { if grep -qxF "$2" "$3" 2>/dev/null; then bad "$1 (unexpected $2)"; else ok "$1"; fi; }

. "$REPO/native/automation/common.sh"
KL_TARGET_LIST="$T/targets"
KL_EVER="$T/ever"
KL_INSTALLED_LAST="$T/installed-last"
KL_AUTOSYNC_OFF="$T/autosync_off"
KL_TMPDIR="$T/tmp"
KL_TEST_INSTALLED="$T/installed.txt"
export KL_TEST_INSTALLED

printf 'com.seed\n' >"$KL_TARGET_LIST"
printf 'com.seed\n' >"$KL_EVER"
printf 'com.a\ncom.b\ncom.c\n' >"$KL_TEST_INSTALLED"

kl_autosync_targets
check "first run rc" "0" "$?"
has "first run adds a" "com.a" "$KL_TARGET_LIST"
has "first run adds b" "com.b" "$KL_TARGET_LIST"
has "first run adds c" "com.c" "$KL_TARGET_LIST"
has "first run keeps seed" "com.seed" "$KL_TARGET_LIST"
has "ever gets a" "com.a" "$KL_EVER"
check "installed-last count" "3" "$(grep -c . "$KL_INSTALLED_LAST")"

kl_autosync_targets
check "second run idempotent" "4" "$(grep -cF 'com.' "$KL_TARGET_LIST" | tr -d ' ')"

printf 'com.a\ncom.b\ncom.c\ncom.d\n' >"$KL_TEST_INSTALLED"
kl_autosync_targets
has "new install added" "com.d" "$KL_TARGET_LIST"

printf 'com.a\ncom.c\ncom.d\n' >"$KL_TEST_INSTALLED"
kl_autosync_targets
hasnt "uninstall removed from target" "com.b" "$KL_TARGET_LIST"
has "uninstall kept in ever" "com.b" "$KL_EVER"

grep -vxF com.c "$KL_TARGET_LIST" >"$T/targets.tmp"; mv "$T/targets.tmp" "$KL_TARGET_LIST"
kl_autosync_targets
hasnt "manual removal sticks" "com.c" "$KL_TARGET_LIST"

printf 'com.a\ncom.c\ncom.d\ncom.e\n' >"$KL_TEST_INSTALLED"
: >"$KL_AUTOSYNC_OFF"
kl_autosync_targets
hasnt "autosync off does not add" "com.e" "$KL_TARGET_LIST"
check "autosync off keeps baseline" "3" "$(grep -c . "$KL_INSTALLED_LAST")"
rm -f "$KL_AUTOSYNC_OFF"
kl_autosync_targets
has "re-enable adds pending install" "com.e" "$KL_TARGET_LIST"

# 变异：把“新增”分支整段熄火，装新那条必须失败。
MUT="$T/common-mut.sh"
sed 's/if \[ -s "\$td\/new" \]; then/if false; then/' "$REPO/native/automation/common.sh" >"$MUT"
if cmp -s "$MUT" "$REPO/native/automation/common.sh"; then
  bad "mutation was not applied"
else
  (
    . "$MUT"
    KL_TARGET_LIST="$T/mut-targets"
    KL_EVER="$T/mut-ever"
    KL_INSTALLED_LAST="$T/mut-installed"
    KL_AUTOSYNC_OFF="$T/mut-off"
    KL_TMPDIR="$T/tmp"
    KL_TEST_INSTALLED="$T/mut-installed.txt"
    export KL_TEST_INSTALLED
    printf 'com.seed\n' >"$KL_TARGET_LIST"
    printf 'com.seed\n' >"$KL_EVER"
    printf 'com.a\n' >"$KL_TEST_INSTALLED"
    kl_autosync_targets
    printf 'com.a\ncom.b\n' >"$KL_TEST_INSTALLED"
    kl_autosync_targets
    grep -qxF com.b "$KL_TARGET_LIST"
  )
  if [ $? -eq 0 ]; then
    bad "mutation not caught (new package still added)"
  else
    ok "mutation caught (new branch disabled)"
  fi
fi

printf 'checks=%s failures=%s\n' "$((pass + fail))" "$fail"
[ "$fail" -eq 0 ] || exit 1
exit 0
