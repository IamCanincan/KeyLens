#!/bin/sh
# Build one multicall binary for the three tiny tools (watch / inject / keys).
#
#   sh native/build-toolbox.sh
#
# Why: each tool is a few KB of code but static-links libc++/binder, so the three
# binaries total ~2.2 MB and share almost all of that. One ELF keeps a single copy.
# Needs the device's libbinder_ndk (NDK r27d stub lacks the notification API) and
# the generated keystore2 AIDL stubs for `keys`.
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

OBJ="$HERE/out/toolbox"
rm -rf "$OBJ"
mkdir -p "$OBJ"

FLAGS="-std=c++17 -O2 -fPIE -fvisibility=hidden -Wall -Wextra"

# watch: servicemanager notifications, needs the device's libbinder_ndk headers.
"$CXX" $FLAGS -Dmain=watch_main -c "$HERE/keylens-watch.cpp" -o "$OBJ/watch.o" \
  -I"$B/include_ndk" -I"$B/include_platform"

# inject: ptrace + dlopen.
"$CXX" $FLAGS -Dmain=inject_main -c "$HERE/inject.cpp" -o "$OBJ/inject.o"

# keys: keystore2 binder client plus the generated AIDL stubs (one object each).
LIST="$OBJ/.keys-srcs.txt"
: > "$LIST"
printf '%s\n' "$HERE/keys-tool.cpp" >> "$LIST"
find "$GEN/src" -name '*.cpp' | sort >> "$LIST"
n=0
while IFS= read -r src; do
  n=$((n + 1))
  "$CXX" $FLAGS -Dmain=keys_main -c "$src" -o "$OBJ/keys-$n.o" \
    -I"$GEN/include" -I"$B/include_ndk" -I"$B/include_platform"
done < "$LIST"

"$CXX" $FLAGS -c "$HERE/keylens-toolbox.cpp" -o "$OBJ/toolbox.o"

"$CXX" -fPIE -pie -static-libstdc++ -s -o "$HERE/out/keylens-toolbox" \
  "$OBJ"/*.o "$DEVICE_LIB" -llog -ldl

echo "built $HERE/out/keylens-toolbox"
ls -l "$HERE/out/keylens-toolbox"
