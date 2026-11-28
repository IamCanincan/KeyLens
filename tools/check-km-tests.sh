#!/bin/sh
# 交叉编译 keylens-km 的测试（不能运行，只保证编译得过：C ABI 转换之类的主机不可测逻辑）。
set -e
cd "$(dirname "$0")/.."
REPO=$(pwd)
export BSSL_INCLUDE="$REPO/native/third_party/boringssl/include"
export LIBCLANG_PATH=${LIBCLANG_PATH:-/usr/lib/llvm-19/lib}
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$REPO/build/native-target}"
# 与 native/build-software-km.sh 用同一套 openssl-sys 路径投影（指向仓库内的 boringssl）
export OPENSSL_NO_VENDOR=1
export AARCH64_LINUX_ANDROID_OPENSSL_INCLUDE_DIR="$BSSL_INCLUDE"
# 测试产物要真的链接 libcrypto：优先用真机拉下来的那份（tools/pull-device-libs.sh），
# 没有就退回仓库内的 boringssl（只够编静态库，链接测试会缺 -lcrypto）。
if [ -f "$REPO/native/out/device-libs/libcrypto.so" ] && [ -z "${OPENSSL_LIB_DIR:-}" ]; then
    OPENSSL_LIB_DIR="$REPO/native/out/device-libs"
fi
export AARCH64_LINUX_ANDROID_OPENSSL_LIB_DIR="${OPENSSL_LIB_DIR:-$REPO/native/third_party/boringssl}"
export AARCH64_LINUX_ANDROID_OPENSSL_STATIC=0
export AARCH64_LINUX_ANDROID_OPENSSL_LIBS=crypto
if [ -z "${ANDROID_NDK_HOME:-}" ]; then
    for d in "${ANDROID_NDK_HOME:-}" "${ANDROID_NDK_ROOT:-}" /opt/android-ndk/android-ndk-r27d /opt/android-ndk/android-ndk-r30; do
        [ -d "$d" ] && export ANDROID_NDK_HOME="$d" && break
    done
fi
cd native/keylens-km
cargo ndk -t arm64-v8a --platform 29 test --no-run --lib
