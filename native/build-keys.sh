#!/bin/sh
# Build the keystore2 key inspector for aarch64 Android (run inside WSL).
# Needs generated NDK AIDL stubs in build/aidl-ks2-ndk (see tools/tmp-aidl-gen.sh)
# and the device's libbinder_ndk (the NDK r27d stub lacks AServiceManager_*).
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
NDK=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
CXX="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android34-clang++"
B="$HERE/third_party/frameworks-native/libs/binder/ndk"
DEVICE_LIB=${DEVICE_LIB:-$HERE/out/device-libs/libbinder_ndk.so}
GEN=${AIDL_GEN:-$REPO/build/aidl-ks2-ndk}
[ -f "$DEVICE_LIB" ] || { echo "missing $DEVICE_LIB (adb pull /system/lib64/libbinder_ndk.so)" >&2; exit 1; }
[ -d "$GEN/include" ] || { echo "missing $GEN (run the aidl generator first)" >&2; exit 1; }
mkdir -p "$HERE/out"
LIST="$HERE/out/.keys-srcs.txt"
: > "$LIST"
printf '%s\n' "$HERE/keys-tool.cpp" >> "$LIST"
find "$GEN/src" -name '*.cpp' | sort >> "$LIST"
# Paths contain spaces, so hand them to clang through a response file.
sed 's/^/"/; s/$/"/' "$LIST" > "$LIST.args"
"$CXX" -std=c++17 -O2 -fPIE -pie -static-libstdc++ -s \
  -o "$HERE/out/keylens-keys" "@$LIST.args" \
  -I"$GEN/include" -I"$B/include_ndk" -I"$B/include_platform" \
  "$DEVICE_LIB" -llog
echo "built $HERE/out/keylens-keys"
