#!/bin/sh
# Build the scoped identity Zygisk module (run inside WSL).
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NDK=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
CXX="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android31-clang++"

mkdir -p "$HERE/out"
"$CXX" -std=c++20 -O2 -fPIC -shared -fvisibility=hidden \
  -I"$HERE/third_party/zygisk" -I"$HERE/keylens-identity" \
  -s -o "$HERE/out/libkeylens_identity.so" \
  "$HERE/keylens-identity/identity.cpp" "$HERE/keylens-identity/sig_spoof.cpp" \
  -llog -static-libstdc++ -Wl,--exclude-libs,ALL

echo "built $HERE/out/libkeylens_identity.so"
