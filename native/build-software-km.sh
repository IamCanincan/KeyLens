#!/bin/sh
# Build the software KeyMint static library (and optionally the selftest binary)
# for aarch64 Android.  Run this inside WSL; it expects the Linux NDK.
#
#   NDK_HOME=/opt/android-ndk/android-ndk-r27d sh native/build-software-km.sh
#   OPENSSL_LIB_DIR=/path/with/libcrypto.so sh native/build-software-km.sh \
#       --bin keylens-km-selftest
#
# The static library does not link libcrypto; it records the reference so the
# final injected .so resolves it from keystore2 at runtime.
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
NDK_HOME=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
if [ ! -d "$NDK_HOME" ]; then
  echo "找不到 NDK：$NDK_HOME（用 NDK_HOME 或 ANDROID_NDK_HOME 指定）" >&2
  exit 1
fi
BSSL_INCLUDE=${BSSL_INCLUDE:-$HERE/third_party/boringssl/include}
if [ -z "${LIBCLANG_PATH:-}" ]; then
  for d in /usr/lib/llvm-*/lib /usr/lib/x86_64-linux-gnu /usr/local/lib; do
    if ls "$d"/libclang.so "$d"/libclang-*.so* >/dev/null 2>&1; then
      LIBCLANG_PATH="$d"
      break
    fi
  done
  LIBCLANG_PATH=${LIBCLANG_PATH:-/usr/lib/llvm-19/lib}
fi
CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$REPO/build/native-target}

export ANDROID_NDK_HOME="$NDK_HOME"
export CARGO_TARGET_DIR LIBCLANG_PATH
export OPENSSL_NO_VENDOR=1
export AARCH64_LINUX_ANDROID_OPENSSL_INCLUDE_DIR="$BSSL_INCLUDE"
export AARCH64_LINUX_ANDROID_OPENSSL_LIB_DIR="${OPENSSL_LIB_DIR:-$HERE/third_party/boringssl}"
export AARCH64_LINUX_ANDROID_OPENSSL_STATIC=0
export AARCH64_LINUX_ANDROID_OPENSSL_LIBS=crypto

if [ "$#" -eq 0 ]; then
  set -- --lib
fi

cd "$HERE/keylens-km"
cargo ndk -t arm64-v8a --platform 29 build --release "$@"
