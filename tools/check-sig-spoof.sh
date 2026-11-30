#!/bin/sh
# sig_spoof 的主机单元测试（在 WSL 里跑）：用主机 g++ 编，不接 Android 头文件。
# 验证 IPackageManager 回包里签名证书的定位、替换与保真。
#   sh tools/check-sig-spoof.sh
set -eu
cd "$(dirname "$0")/.."
CXX=${CXX:-g++}
OUT=build/sig-spoof-test
mkdir -p build
"$CXX" -std=c++20 -O1 -Wall -Wextra -Werror \
    -I native/keylens-identity \
    -o "$OUT" \
    native/keylens-identity/sig_spoof.cpp \
    native/keylens-identity/sig_spoof_test.cpp
"./$OUT"
