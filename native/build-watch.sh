#!/bin/sh
# Build the servicemanager event watcher for aarch64 Android (run inside WSL).
# Uses the device's libbinder_ndk (the NDK r27d stub predates the notification API).
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NDK=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
CXX="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android34-clang++"
B="$HERE/third_party/frameworks-native/libs/binder/ndk"
DEVICE_LIB=${DEVICE_LIB:-$HERE/out/device-libs/libbinder_ndk.so}
[ -f "$DEVICE_LIB" ] || { echo "missing $DEVICE_LIB (adb pull /system/lib64/libbinder_ndk.so)" >&2; exit 1; }
mkdir -p "$HERE/out"
"$CXX" -std=c++17 -O2 -fPIE -pie -static-libstdc++ \
  -s -o "$HERE/out/keylens-watch" "$HERE/keylens-watch.cpp" \
  -I"$B/include_ndk" -I"$B/include_platform" \
  "$DEVICE_LIB" -llog
echo "built $HERE/out/keylens-watch"
