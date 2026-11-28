#!/bin/sh
# Build the aarch64 ptrace injector (run inside WSL).
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NDK=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
CXX="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android31-clang++"

mkdir -p "$HERE/out"
"$CXX" -std=c++17 -O2 -fPIE -pie -static-libstdc++ \
  -s -o "$HERE/out/keylens-inject" "$HERE/inject.cpp" -ldl

echo "built $HERE/out/keylens-inject"
