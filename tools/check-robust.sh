#!/bin/sh
# 健壮性自检：把模块会读的文件全喂成垃圾/坏权限，确认核心不 panic、按 JSON 报错。
#
# 用法：sh tools/check-robust.sh [核心二进制]   （默认 core/target/release/keylens-core）
# 目的不是校验业务语义，而是守住一条底线：输入再烂也不能把核心打崩——它挂在
# post-fs-data/service 里，panic 一次就是开不了机或注入不了。
set -eu

BIN=${1:-core/target/release/keylens-core}
[ -x "$BIN" ] || { echo "check-robust: 缺少可执行文件 $BIN" >&2; exit 1; }

TMP=$(mktemp -d)
trap 'chmod -R u+rwx "$TMP" 2>/dev/null || true; rm -rf "$TMP"' EXIT
export KEYLENS_MODDIR="$TMP/mod"
export KEYLENS_HOME="$TMP/home"
export KEYLENS_KS="$TMP/ks"
mkdir -p "$KEYLENS_MODDIR" "$KEYLENS_HOME/keyboxes" "$KEYLENS_KS"

# 各样垃圾输入：二进制、空文件、坏 XML、坏 manifest、坏 kv、超长行。
printf 'com.foo\000\001bar\ncom.baz\n' > "$KEYLENS_HOME/targets"
printf 'not a prop file\n===\nPROP_OVERRIDES=1\n' > "$KEYLENS_HOME/identity.prop"
printf '<not-xml' > "$KEYLENS_KS/.kl-keybox.xml"
printf 'garbage-line\n0000\tzz\t\n' > "$KEYLENS_HOME/keyboxes/manifest.tsv"
printf 'not_after=abc\nattest_version=xx\n' > "$KEYLENS_KS/.kl-status"
printf '\377\376\001\002' > "$KEYLENS_HOME/log"
printf '\377\376' > "$KEYLENS_KS/.kl-attest.log"
awk 'BEGIN { s = ""; for (i = 0; i < 4096; i++) s = s "A"; print s }' > "$KEYLENS_HOME/keyboxes/aaaaaaaaaaaaaaaa.xml"

CMDS="status doctor pi rkp keybox-pool keybox-verify audit env contract targets targets-selftest props identity attest-log boot-hash backups log"

fail=0
n=0
for c in $CMDS; do
    n=$((n + 1))
    out="$TMP/out.txt"
    err="$TMP/err.txt"
    rc=0
    "$BIN" "$c" >"$out" 2>"$err" || rc=$?
    if [ "$rc" -gt 3 ]; then
        echo "  FAIL $c: 退出码 $rc（应为 0..3）" >&2
        fail=$((fail + 1))
        continue
    fi
    case "$(head -c 8 "$out")" in
        '{"ok":'*) ;;
        *)
            echo "  FAIL $c: 输出不是 JSON 信封：$(head -c 60 "$out")" >&2
            fail=$((fail + 1))
            continue
            ;;
    esac
    if grep -q 'panicked at' "$err" 2>/dev/null; then
        echo "  FAIL $c: 出现 panic：$(head -3 "$err")" >&2
        fail=$((fail + 1))
        continue
    fi
done

# 目录不可写时：写命令必须回 JSON 错误，不能 panic。
chmod 500 "$KEYLENS_HOME"
n=$((n + 1))
rc=0
"$BIN" keybox-save name=x.xml >"$TMP/w.txt" 2>"$TMP/werr.txt" || rc=$?
chmod 700 "$KEYLENS_HOME"
if [ "$rc" -gt 3 ] || ! head -c 8 "$TMP/w.txt" | grep -q '^{"ok":' || grep -q 'panicked at' "$TMP/werr.txt"; then
    echo "  FAIL keybox-save@不可写目录：rc=$rc 输出=$(head -c 60 "$TMP/w.txt")" >&2
    fail=$((fail + 1))
fi

if [ "$fail" -gt 0 ]; then
    echo "健壮性自检失败：$fail/$n 项" >&2
    exit 1
fi
echo "健壮性自检通过（$n 项）"
# ASCII 标记：verify-device.ps1 只认这一行（PS 5.1 脚本正文要保持纯 ASCII）。
echo "robust OK ($n checks)"
