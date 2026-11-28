#!/bin/sh
# 从真机拉两份「NDK 里没有」的库，供原生层构建使用：
#   libbinder_ndk.so  —— NDK 的 stub 不导出 AServiceManager_registerForServiceNotifications
#   libcrypto.so      —— keylens-km-selftest 需要 aarch64 的 libcrypto
#
# 用法（在 WSL 里跑）：
#   sh tools/pull-device-libs.sh            # 默认 adb
#   ADB=adb.exe sh tools/pull-device-libs.sh
#
# 产物落在 native/out/device-libs/（已 gitignore），build-native.sh 会自动发现。
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
ADB=${ADB:-adb}
OUT="$REPO/native/out/device-libs"

mkdir -p "$OUT"

"$ADB" root >/dev/null 2>&1 || true
"$ADB" wait-for-device

for lib in libbinder_ndk.so libcrypto.so; do
  if "$ADB" pull "/system/lib64/$lib" "$OUT/$lib" >/dev/null 2>&1; then
    echo "pulled $lib ($(wc -c < "$OUT/$lib") bytes)"
  else
    echo "failed: $lib" >&2
    exit 1
  fi
done

echo "device libs ready in native/out/device-libs"
