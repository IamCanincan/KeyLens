#!/bin/sh
# 更新渠道的端到端自检（不需要联网）：
#   1) 用 file:// 指向一份「更新渠道」update.json，版本比当前高 → 必须 available=true 并下载；
#   2) 版本比当前低 → 必须 available=false 且不写缓存。
# 所有文件都在临时目录里，靠 KEYLENS_MODDIR / KEYLENS_HOME 重定向，不碰真机状态。
set -eu

BIN=${1:-/data/adb/modules/keylens/bin/keylens-core}
ROOT=${TMPDIR:-/data/local/tmp}/kl-update-check
rm -rf "$ROOT"
mkdir -p "$ROOT/mod" "$ROOT/home"
trap 'rm -rf "$ROOT"' EXIT

printf 'id=keylens\nname=KeyLens\nversion=v1.0.0\nversionCode=100\nupdateJson=file://%s/mod/channel.json\n' "$ROOT" > "$ROOT/mod/module.prop"
printf 'payload-for-check\n' > "$ROOT/mod/payload.zip"
SUM=$(sha256sum "$ROOT/mod/payload.zip" | cut -d' ' -f1)

channel() {
    # $1 = version, $2 = versionCode
    printf '{\n  "version": "%s",\n  "versionCode": %s,\n  "zipUrl": "file://%s/mod/payload.zip",\n  "sha256": "%s"\n}\n' \
        "$1" "$2" "$ROOT" "$SUM" > "$ROOT/mod/channel.json"
}

run() {
    KEYLENS_MODDIR="$ROOT/mod" KEYLENS_HOME="$ROOT/home" KEYLENS_KS="$ROOT/ks" \
        "$BIN" update-fetch
}

fail=0
channel v2.0.0 200
out=$(run)
case "$out" in
    *'"available":true'*) ;;
    *) echo "  FAIL newer channel: $out" >&2; fail=$((fail + 1)) ;;
esac
case "$out" in
    *'"source":"channel"'*) ;;
    *) echo "  FAIL newer channel source: $out" >&2; fail=$((fail + 1)) ;;
esac
[ -f "$ROOT/home/update.cache" ] || { echo "  FAIL newer channel: no cache written" >&2; fail=$((fail + 1)); }
rm -f "$ROOT/home/update.cache"

channel v0.9.0 90
out=$(run)
case "$out" in
    *'"available":false'*) ;;
    *) echo "  FAIL older channel: $out" >&2; fail=$((fail + 1)) ;;
esac
[ -f "$ROOT/home/update.cache" ] && { echo "  FAIL older channel: cache should stay empty" >&2; fail=$((fail + 1)); }

if [ "$fail" -gt 0 ]; then
    echo "更新渠道自检失败：$fail 项" >&2
    exit 1
fi
echo "更新渠道自检通过（2 个方向）"
echo "update channel OK (2 directions)"
