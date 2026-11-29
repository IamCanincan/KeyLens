#!/bin/sh
# keybox 导入自检（不需要联网、不改真机状态）：
#   沙盒 HOME/KS 里没有 hook 回写 .kl-status，所以导入一定在「等 hook 接受」这一步失败——
#   这里要验的正是它的失败路径：下载成功的临时文件要清掉、坏链接要说清是下载失败、
#   缺参数要报用法错误，而且都不许 panic。
set -eu

BIN=${1:-/data/adb/modules/keylens/bin/keylens-core}
ROOT=${TMPDIR:-/data/local/tmp}/kl-import-check
rm -rf "$ROOT"
mkdir -p "$ROOT/mod" "$ROOT/home" "$ROOT/ks"
trap 'rm -rf "$ROOT"' EXIT

SRC=/data/misc/keystore/.kl-keybox.xml
[ -s "$SRC" ] || { echo "keybox-import check: no active keybox on device" >&2; exit 1; }
cp "$SRC" "$ROOT/box.xml"

run() {
    KEYLENS_MODDIR="$ROOT/mod" KEYLENS_HOME="$ROOT/home" KEYLENS_KS="$ROOT/ks" "$BIN" "$@"
}

fail=0

out=$(run keybox-import "url=file://$ROOT/box.xml" || true)
case "$out" in
    *'"ok":false'*) ;;
    *) echo "  FAIL valid url: expected a JSON error, got: $out" >&2; fail=$((fail + 1)) ;;
esac
if [ -e "$ROOT/home/.keybox.download" ]; then
    echo "  FAIL valid url: temporary download left behind" >&2
    fail=$((fail + 1))
fi

out=$(run keybox-import "url=file://$ROOT/missing.xml" || true)
case "$out" in
    *'下载失败'*) ;;
    *) echo "  FAIL missing url: expected a download error, got: $out" >&2; fail=$((fail + 1)) ;;
esac

out=$(run keybox-import || true)
case "$out" in
    *E_USAGE*) ;;
    *) echo "  FAIL no args: expected E_USAGE, got: $out" >&2; fail=$((fail + 1)) ;;
esac

if [ "$fail" -gt 0 ]; then
    echo "keybox 导入自检失败：$fail 项" >&2
    exit 1
fi
echo "keybox 导入自检通过（失败路径 / 临时文件清理 / 参数校验）"
echo "keybox import OK (3 cases)"
