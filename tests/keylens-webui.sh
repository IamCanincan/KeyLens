#!/bin/sh
# KeyLens v4 WebUI contract gate: every command the UI calls must be declared
# by webui.sh, and the module package must actually carry the UI files.

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
W="$REPO/native/automation/webui.sh"
SRC="$REPO/native/webui/src"
BUILD="$REPO/native/automation/build-module.sh"
T=$(mktemp -d 2>/dev/null) || exit 99
trap 'rm -rf "$T"' 0 1 2 15
pass=0
fail=0

ok() { pass=$((pass + 1)); printf 'ok   %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf 'FAIL %s\n' "$1"; }

[ -f "$W" ] && ok "webui.sh exists" || bad "missing $W"
for f in app.js bridge.js screens.js index.html app.css theme.js ui.js tokens.css ui.css; do
  [ -f "$SRC/$f" ] && ok "source $f" || bad "missing $SRC/$f"
done

# 轻量运行时：不许再引 MD3E/Lit 与它那套 118KB token 表，组件由本地 ui.js 提供。
light_ok() {
  ! grep -q '@materialwebunofficial' "$1" &&
  ! grep -q 'tokens.min.css' "$BUILD" &&
  grep -q "customElements.define" "$SRC/ui.js"
}
if light_ok "$SRC/app.js"; then ok "no MD3E runtime in the UI"; else bad "MD3E runtime is back"; fi
LMUT="$T/app-mut.js"
{ echo "import '@materialwebunofficial/md3e-web/components/md-card.js';"; cat "$SRC/app.js"; } >"$LMUT"
if light_ok "$LMUT"; then
  bad "MD3E mutation not caught"
else
  ok "MD3E mutation caught"
fi
grep -q 'CORE_CMD' "$SRC/bridge.js" && ok "UI reads hot commands via core" || bad "UI lost the core fast path"
grep -q 'v4-status' "$SRC/bridge.js" && ok "core fast path maps status" || bad "core fast path does not map status"
if [ -s "$REPO/identities.json" ] && grep -q '"entries"' "$REPO/identities.json" \
   && grep -q '"FINGERPRINT"' "$REPO/identities.json"; then
  ok "online identity catalog is valid"
else
  bad "identities.json is missing or empty"
fi
[ "$(grep -c '"id"' "$REPO/identities.json" 2>/dev/null || echo 0)" -ge 5 ] \
  && ok "identity catalog covers multiple models" || bad "identity catalog has too few models"
grep -q 'identities.json' "$BUILD" && ok "build ships the offline identity catalog" || bad "build does not ship identities.json"
grep -q 'IDENTITIES_URL' "$SRC/screens.js" && ok "UI can pull the online identity" || bad "UI lost the online identity entry"

# UI source commands: call('x') / write('x')
{
  grep -ohE "(call|write)\('[a-z0-9-]+'" "$SRC"/*.js 2>/dev/null |
    sed -E "s/.*\('//; s/'$//"
} | sort -u >"$T/used"
[ -s "$T/used" ] && ok "UI command list is non-empty ($(wc -l <"$T/used") commands)" || bad "UI command list is empty"

contract_cmds() {
  sed -n 's/^[[:space:]]*kv commands "\(.*\)"$/\1/p' "$1" | head -1
}
contract_cmds "$W" >"$T/contract"
[ -s "$T/contract" ] && ok "contract command list declared" || bad "contract command list missing"

check_commands() {
  file=$1
  list=$2
  missing=0
  while IFS= read -r cmd; do
    [ -n "$cmd" ] || continue
    case " $(cat "$list") " in
      *" $cmd "*) ;;
      *) printf '  missing %s\n' "$cmd"; missing=$((missing + 1)) ;;
    esac
  done <"$T/used"
  return $missing
}
if check_commands "$W" "$T/contract"; then ok "every UI command is in contract"; else bad "UI calls commands missing from contract"; fi

grep -q 'kv api 1' "$W" && ok "command layer api=1" || bad "command layer does not declare api=1"
grep -q 'EXPECT_API = 1' "$SRC/bridge.js" && ok "UI expects api=1" || bad "UI EXPECT_API is not 1"
grep -q 'STAGE="$OUT/module/keylens"' "$BUILD" && ok "build stages keylens" || bad "build stage name is not keylens"
grep -q 'webroot' "$BUILD" && ok "build includes webroot" || bad "build does not include webroot"
grep -q 'webui.sh' "$BUILD" && ok "build includes webui.sh" || bad "build does not include webui.sh"
grep -q 'keylens-core' "$BUILD" && ok "build includes core read layer" || bad "build does not include core read layer"
grep -q 'bin/keylens-core' "$REPO/native/automation/customize.sh" && ok "installer makes core executable" || bad "installer does not chmod keylens-core"

# Mutation: remove doctor from the contract; the same gate must fail.
MUT="$T/webui-mut.sh"
sed 's/^\([[:space:]]*kv commands ".*\) doctor \(.*"\)$/\1 \2/' "$W" >"$MUT"
if cmp -s "$MUT" "$W"; then
  bad "mutation was not applied"
else
  contract_cmds "$MUT" >"$T/contract-mut"
  if check_commands "$MUT" "$T/contract-mut" >/dev/null; then
    bad "mutation not caught (missing command still passed)"
  else
    ok "mutation caught (removed command from contract)"
  fi
fi

# 体检里的 keybox 链自检：模块必须打包 selftest 二进制，doctor 必须调用它。
selftest_ok() {
  grep -q 'keylens-km-selftest' "$BUILD" &&
  grep -q 'keylens-km-selftest' "$1" &&
  grep -q 'keybox链' "$1"
}
if selftest_ok "$W"; then ok "doctor runs the keybox chain selftest"; else bad "doctor/keybox selftest wiring missing"; fi
MUT2="$T/webui-mut2.sh"
sed 's/keylens-km-selftest/keylens-old-selftest/' "$W" >"$MUT2"
if selftest_ok "$MUT2"; then
  bad "selftest mutation not caught"
else
  ok "selftest mutation caught"
fi

# 单一入口：contract 里声明的每条命令都必须被 UI 源码引用，不能有“只有 shell 能用到”的功能。
js_tokens() { grep -ohE "'[a-z][a-z0-9-]*'" "$1"/*.js 2>/dev/null | tr -d "'" | sort -u; }
js_tokens "$SRC" >"$T/js_tokens"
unused_count() {
  n=0
  tr ' ' '\n' <"$1" >"$T/contract_words"
  while IFS= read -r cmd; do
    [ -n "$cmd" ] || continue
    grep -qx "$cmd" "$T/js_tokens" || n=$((n + 1))
  done <"$T/contract_words"
  echo "$n"
}
if [ "$(unused_count "$T/contract")" -eq 0 ]; then
  ok "every contract command has a UI entry"
else
  bad "contract commands without a UI entry"
fi
MUT3="$T/webui-mut3.sh"
sed 's/^\([[:space:]]*kv commands "contract\) /\1 noop-cmd /' "$W" >"$MUT3"
contract_cmds "$MUT3" >"$T/contract3"
if [ "$(unused_count "$T/contract3")" -gt 0 ]; then
  ok "unused-command mutation caught"
else
  bad "unused-command mutation not caught"
fi

# 反向单一入口：webui.sh 顶层分派的每条命令都必须写进契约，否则功能只藏在 shell 里。
dispatch_cmds() {
  awk '
    /^case "\$cmd" in[[:space:]]*$/ { top = 1; next }
    top && /^esac/ { top = 0 }
    top && /^  [A-Za-z0-9|*-]+\)/ {
      line = $0; sub(/^  /, "", line); sub(/\).*/, "", line)
      n = split(line, a, "|")
      for (i = 1; i <= n; i++) if (a[i] != "*") print a[i]
    }
  ' "$1"
}
shell_only_count() {
  dispatch_cmds "$2" >"$T/dispatch"
  n=0
  while IFS= read -r cmd; do
    [ -n "$cmd" ] || continue
    case " $(cat "$1") " in
      *" $cmd "*) ;;
      *) printf '  shell-only %s\n' "$cmd" >&2; n=$((n + 1)) ;;
    esac
  done <"$T/dispatch"
  echo "$n"
}
dispatch_cmds "$W" >"$T/dispatch"
if [ "$(wc -w <"$T/dispatch")" -gt 0 ]; then ok "dispatch command list parsed"; else bad "dispatch command list parsed empty"; fi
if [ "$(shell_only_count "$T/contract" "$W")" -eq 0 ]; then
  ok "every dispatched command is in contract"
else
  bad "dispatched commands missing from contract"
fi
MUT4="$T/webui-mut4.sh"
awk '/^esac/ && !done { print "  stray)"; done = 1 } { print }' "$W" >"$MUT4"
if [ "$(shell_only_count "$T/contract" "$MUT4")" -gt 0 ]; then
  ok "shell-only mutation caught"
else
  bad "shell-only mutation not caught"
fi

# 单一入口：功能只能从“功能”页进，主页不再复制一组快捷入口。
home_has_shortcuts() { sed -n '/export function renderHome/,/^}/p' "$1" | grep -q 'openSubFn'; }
if home_has_shortcuts "$SRC/screens.js"; then
  bad "home duplicates the function entry"
else
  ok "home has no duplicate function entry"
fi
SCMUT="$T/screens-mut.js"
sed 's/function renderHome() {/function renderHome() { openSubFn("targets");/' "$SRC/screens.js" >"$SCMUT"
if home_has_shortcuts "$SCMUT"; then
  ok "home shortcut mutation caught"
else
  bad "home shortcut mutation not caught"
fi

# Run real command dispatch with isolated paths and no usable temporary space.
cp "$W" "$T/webui.sh"
cat >"$T/common.sh" <<'COMMON'
MODDIR=${0%/*}
KL_TARGET_LIST=$MODDIR/targets
KL_AUTOSYNC_OFF=$MODDIR/autosync_off
kl_migrate_home() { : >"$MODDIR/migrated"; }
mktemp() { : >"$MODDIR/tmp-requested"; return 1; }
COMMON
printf 'com.example.test\n' >"$T/targets"
if sh "$T/webui.sh" contract >"$T/contract-output" && grep -qx 'api=1' "$T/contract-output" &&
    [ ! -e "$T/migrated" ] && [ ! -e "$T/tmp-requested" ]; then
  ok "contract needs neither migration nor temporary space"
else
  bad "contract initialized device state"
fi
if sh "$T/webui.sh" targets >"$T/targets-output" && grep -qx 'com.example.test' "$T/targets-output" &&
    sh "$T/webui.sh" autosync-off && [ -f "$T/autosync_off" ] && [ ! -e "$T/tmp-requested" ]; then
  ok "target read and simple toggle run without temporary space"
else
  bad "light commands depend on temporary space"
fi
if sh "$T/webui.sh" remove-apps com.example.test; then
  bad "staged write accepted unavailable temporary space"
elif [ -f "$T/tmp-requested" ] && grep -qx 'com.example.test' "$T/targets"; then
  ok "staged write fails before changing targets"
else
  bad "staged write changed targets or skipped staging"
fi

printf 'checks=%s failures=%s\n' "$((pass + fail))" "$fail"
[ "$fail" -eq 0 ] || exit 1
exit 0
