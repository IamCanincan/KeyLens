#!/bin/sh
# KeyLens 原生后端的 keybox 选择：池子里 64 位 notAfter 取最晚、缺文件跳过、
# 池子权威时 NEWKEY 不覆盖、池子空/全过期时 NEWKEY 兜底。纯主机侧，不碰设备。

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
. "$REPO/native/automation/common.sh"

T=$(mktemp -d 2>/dev/null) || exit 99
trap 'rm -rf "$T"' 0 1 2 15
mkdir -p "$T/bin" "$T/pool"
for x in chown chcon; do
  printf '#!/bin/sh\nexit 0\n' >"$T/bin/$x"
  chmod +x "$T/bin/$x"
done
PATH="$T/bin:$PATH"
export PATH

KL_POOL="$T/pool"
KL_KEYBOX="$T/active.xml"
KL_NEWKEY="$T/new.xml"
OUT="$T/out"
pass=0
fail=0

check() {
  if [ "$2" = "$3" ]; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "$1"
  else
    fail=$((fail + 1))
    printf 'FAIL %s (want [%s], got [%s])\n' "$1" "$2" "$3"
  fi
}

contains() {
  if grep -q -- "$2" "$3" 2>/dev/null; then
    pass=$((pass + 1))
    printf 'ok   %s\n' "$1"
  else
    fail=$((fail + 1))
    printf 'FAIL %s (missing [%s] in %s)\n' "$1" "$2" "$3"
  fi
}

# 1. 13 位毫秒、最晚到期的一份胜出。
printf 'OLD' >"$KL_KEYBOX"
printf 'OLD' >"$KL_POOL/old.xml"
printf 'NEW' >"$KL_POOL/new.xml"
printf 'aaa\t1810000000000\told.xml\nbbb\t1820000000000\tnew.xml\n' >"$KL_POOL/manifest.tsv"
select_keybox >"$OUT" 2>&1
check "later notAfter wins" "NEW" "$(cat "$KL_KEYBOX")"
sel=
[ -n "${KL_SELECTED:-}" ] && sel=$(basename "$KL_SELECTED")
check "selected path" "new.xml" "$sel"
contains "selection logged" "keybox selected from pool: new.xml" "$OUT"

# 2. 清单里指向不存在文件的条目要跳过，后面的真实条目仍然可选。
printf 'OLD' >"$KL_KEYBOX"
printf 'aaa\t1810000000000\told.xml\nccc\t1830000000000\tmissing.xml\n' >"$KL_POOL/manifest.tsv"
select_keybox >"$OUT" 2>&1
sel=
[ -n "${KL_SELECTED:-}" ] && sel=$(basename "$KL_SELECTED")
check "missing file skipped" "old.xml" "$sel"
check "active unchanged for same bytes" "OLD" "$(cat "$KL_KEYBOX")"

# 3. 没有清单：不报错、不选、不动 active。
rm -f "$KL_POOL/manifest.tsv"
printf 'KEEP' >"$KL_KEYBOX"
select_keybox >"$OUT" 2>&1
check "no manifest: no selection" "" "${KL_SELECTED:-}"
check "no manifest: active untouched" "KEEP" "$(cat "$KL_KEYBOX")"

# 4. 选中的已过期：要明确报 expired，而不是只说“快到期”。
printf 'aaa\t1700000000000\told.xml\n' >"$KL_POOL/manifest.tsv"
select_keybox >"$OUT" 2>&1
contains "expired keybox warned" "selected keybox is expired" "$OUT"

# 5. 三天内到期：报 expires soon。
now=$(date +%s)
after=$(awk -v n="$now" 'BEGIN { printf "%.0f", (n + 86400) * 1000 }')
printf 'bbb\t%s\tnew.xml\n' "$after" >"$KL_POOL/manifest.tsv"
select_keybox >"$OUT" 2>&1
contains "soon expiry warned" "selected keybox expires soon" "$OUT"

# 6. 池子里有可用条目时，手工 NEWKEY 不许覆盖它。
printf 'POOL' >"$KL_POOL/pool.xml"
printf 'OLD' >"$KL_KEYBOX"
printf 'NEW' >"$KL_NEWKEY"
printf 'aaa\t1820000000000\tpool.xml\n' >"$KL_POOL/manifest.tsv"
apply_keybox_selection >"$OUT" 2>&1
check "usable pool wins over NEWKEY" "POOL" "$(cat "$KL_KEYBOX")"
contains "override is logged" "ignoring $KL_NEWKEY" "$OUT"

# 7. 池子为空：NEWKEY 兜底。
rm -f "$KL_POOL/manifest.tsv"
printf 'OLD' >"$KL_KEYBOX"
printf 'NEW' >"$KL_NEWKEY"
apply_keybox_selection >"$OUT" 2>&1
check "empty pool: NEWKEY fallback" "NEW" "$(cat "$KL_KEYBOX")"
contains "fallback is logged" "keybox updated from $KL_NEWKEY" "$OUT"

# 8. 池子里只有已过期条目：NEWKEY 兜底。
printf 'aaa\t1700000000000\tpool.xml\n' >"$KL_POOL/manifest.tsv"
printf 'OLD' >"$KL_KEYBOX"
printf 'NEW' >"$KL_NEWKEY"
apply_keybox_selection >"$OUT" 2>&1
check "expired pool: NEWKEY fallback" "NEW" "$(cat "$KL_KEYBOX")"
contains "expired fallback is logged" "keybox updated from $KL_NEWKEY" "$OUT"

# 9. 显式选择应跨重启保留；过期、丢文件或非法名称时回落自动选择。
printf 'aaa\t1810000000000\told.xml\nbbb\t1820000000000\tnew.xml\n' >"$KL_POOL/manifest.tsv"
kl_keybox_remember old.xml
check "remember selection rc" "0" "$?"
printf 'NEW' >"$KL_KEYBOX"
apply_keybox_selection >"$OUT" 2>&1
check "explicit selection survives boot and NEWKEY" "OLD" "$(cat "$KL_KEYBOX")"
printf 'aaa\t1700000000000\told.xml\nbbb\t1820000000000\tnew.xml\n' >"$KL_POOL/manifest.tsv"
select_keybox >"$OUT" 2>&1
check "expired selection falls back" "NEW" "$(cat "$KL_KEYBOX")"
kl_keybox_remember missing.xml
select_keybox >"$OUT" 2>&1
check "missing selection falls back" "new.xml" "$(basename "$KL_SELECTED")"
kl_keybox_remember ../escape.xml >"$OUT" 2>&1
check "selection rejects traversal" "1" "$?"
check "failed remember preserves choice" "missing.xml" "$(cat "$KL_POOL/selected")"
printf 'ESCAPE' >"$T/escape.xml"
printf 'x\t1990000000000\t../escape.xml\nbbb\t1820000000000\tnew.xml\n' >"$KL_POOL/manifest.tsv"
select_keybox >"$OUT" 2>&1
check "manifest rejects traversal" "NEW" "$(cat "$KL_KEYBOX")"
kl_write_keybox "$T/absent.xml" >"$OUT" 2>&1
check "failed copy returns failure" "1" "$?"
check "failed copy leaves active bytes" "NEW" "$(cat "$KL_KEYBOX")"
check "failed copy cleans temporary inode" "0" "$(find "$T" -name 'active.xml.new.*' | wc -l | tr -d ' ')"

# 10. 执行真实 WebUI 热换函数，hook 状态用桩，不执行设备顶层初始化。
sed -n '/^prepare_tmp()/,/^}/p' "$REPO/native/automation/webui.sh" >"$T/webui-tmp.sh"
. "$T/webui-tmp.sh"
sed -n '/^keybox_wait_status()/,/^keybox_next()/p' "$REPO/native/automation/webui.sh" | sed '$d' >"$T/keybox-functions.sh"
. "$T/keybox-functions.sh"
ACTIVEKEY=$KL_KEYBOX
POOL=$KL_POOL
STATUS=$T/status
kv() { printf '%s=%s\n' "$1" "$2"; }
keybox_wait_status() { [ "$accept" = 1 ] && printf '1810000000000\n'; }
accept=0
rm -f "$ACTIVEKEY"
keybox_use old.xml >"$OUT" 2>&1
check "rejected first use fails" "1" "$?"
check "rejected first use removes candidate" "no" "$([ -f "$ACTIVEKEY" ] && echo yes || echo no)"
check "rejected use preserves boot selection" "missing.xml" "$(cat "$POOL/selected")"
printf 'NEW' >"$ACTIVEKEY"
keybox_use old.xml >"$OUT" 2>&1
check "rejected replacement fails" "1" "$?"
check "rejected replacement restores active" "NEW" "$(cat "$ACTIVEKEY")"
accept=1
keybox_use old.xml >"$OUT" 2>&1
check "accepted use succeeds" "0" "$?"
check "accepted use publishes bytes" "OLD" "$(cat "$ACTIVEKEY")"
check "accepted use remembers choice" "old.xml" "$(cat "$POOL/selected")"
select_keybox >"$OUT" 2>&1
check "expired accepted selection still falls back on boot" "NEW" "$(cat "$ACTIVEKEY")"
b64d() { printf '%s' "$1" | base64 -d; }
sha_of() { sha256sum "$1" | cut -d' ' -f1; }
payload=$(printf '<Key><PrivateKey>test</PrivateKey><CertificateChain/></Key>' | base64 | tr -d '\n')
keybox_save "$payload" >"$OUT" 2>&1
check "accepted import succeeds" "0" "$?"
imported=$(cat "$POOL/selected")
check "accepted import remembered in pool" "yes" "$([ -f "$POOL/$imported" ] && echo yes || echo no)"
check "import keeps new bytes through pool publication" "yes" "$(cmp -s "$POOL/$imported" "$ACTIVEKEY" && echo yes || echo no)"
contains "import declares saved" '^saved=1$' "$OUT"
accept=0
keybox_save "$payload" >"$OUT" 2>&1
check "rejected import fails" "1" "$?"
check "rejected import keeps selection" "$imported" "$(cat "$POOL/selected")"
check "rejected import restores bytes" "yes" "$(cmp -s "$POOL/$imported" "$ACTIVEKEY" && echo yes || echo no)"
rm -f "$POOL/selected"

# 11. 变异自证：把 64 位比较换成反方向，本轮第 1 条必须失败。
MUT="$T/common-mut.sh"
sed 's/a > b/a < b/' "$REPO/native/automation/common.sh" >"$MUT"
if cmp -s "$MUT" "$REPO/native/automation/common.sh"; then
  fail=$((fail + 1))
  printf 'FAIL mutation was not applied\n'
else
  printf 'OLD' >"$KL_KEYBOX"
  printf 'aaa\t1810000000000\told.xml\nbbb\t1820000000000\tnew.xml\n' >"$KL_POOL/manifest.tsv"
  (
    . "$MUT"
    KL_POOL="$T/pool"
    KL_KEYBOX="$T/active.xml"
    KL_NEWKEY="$T/new.xml"
    select_keybox >/dev/null 2>&1
    [ "$(cat "$KL_KEYBOX")" = NEW ]
  )
  if [ $? -eq 0 ]; then
    fail=$((fail + 1))
    printf 'FAIL mutated comparison still selected the newest keybox\n'
  else
    pass=$((pass + 1))
    printf 'ok   mutation caught (reversed comparison)\n'
  fi
fi

printf 'checks=%s failures=%s\n' "$((pass + fail))" "$fail"
[ "$fail" -eq 0 ] || exit 1
exit 0
