#!/bin/sh
# 把本机 native/out 里的发布产物冻结到 prebuilt/，供 CI 组装 ZIP 用。
# 用法：sh tools/export-prebuilt.sh
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
DST=prebuilt
rm -rf "$DST"
mkdir -p "$DST"
for f in keylens-inject keylens-keys keylens-km-selftest keylens-toolbox keylens-watch \
         libkeylens.so libkeylens_identity.so; do
    [ -f "native/out/$f" ] || { echo "export-prebuilt: 缺 native/out/$f（先 sh tools/build-native.sh）" >&2; exit 1; }
    cp -f "native/out/$f" "$DST/$f"
done
chmod 755 "$DST"/keylens-*
echo "export-prebuilt: $DST（$(du -sh "$DST" | cut -f1)）"