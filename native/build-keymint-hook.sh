#!/bin/sh
# Build libkeylens.so for aarch64 Android (run inside WSL).
#
# Requires native/out/aidl-gen (generated from native/third_party/interfaces)
# and the Rust static library from native/build-software-km.sh.
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
NDK=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
CXX="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android31-clang++"
BINDER="$HERE/third_party/frameworks-native/libs/binder/ndk"
# aidl-gen 入库在 native/aidl-gen；旧的工作树里也可能只有 native/out/aidl-gen。
AIDL_GEN=${AIDL_GEN:-$HERE/aidl-gen}
[ -d "$AIDL_GEN/include" ] || AIDL_GEN="$HERE/out/aidl-gen"
RUST_A=${RUST_A:-$REPO/build/native-target/aarch64-linux-android/release/libkeylens_km.a}
[ -f "$RUST_A" ] || RUST_A=/home/Can/target/keylens-km-repo/aarch64-linux-android/release/libkeylens_km.a

[ -d "$AIDL_GEN/include" ] || { echo "missing $AIDL_GEN/include (generate AIDL first)" >&2; exit 1; }
[ -f "$RUST_A" ] || { echo "missing Rust staticlib $RUST_A (run build-software-km.sh)" >&2; exit 1; }

OUT="$HERE/out"
mkdir -p "$OUT/obj/aidl" "$OUT/obj/native" "$OUT/stub"

# AIDL runtime/parcelables, compiled at API 31 so fromBinder's local-binder
# fallback is present.
i=0
for f in "$AIDL_GEN"/src/android/hardware/security/*/*.cpp; do
  [ -f "$f" ] || continue
  i=$((i + 1))
  "$CXX" -std=c++17 -fPIC -Os \
    -I"$AIDL_GEN/include" \
    -I"$BINDER/include_ndk" \
    -I"$BINDER/include_cpp" \
    -I"$BINDER/include_platform" \
    -I"$HERE/keylens-km/include" \
    -c "$f" -o "$OUT/obj/aidl/$i.o"
done

# Our local device and the transact hook.
"$CXX" -std=c++17 -fPIC -Os -fvisibility=hidden \
  -I"$AIDL_GEN/include" \
  -I"$BINDER/include_ndk" \
  -I"$BINDER/include_cpp" \
  -I"$BINDER/include_platform" \
  -I"$HERE/keylens-km/include" \
  -c "$HERE/keymint_local.cpp" -o "$OUT/obj/native/keymint_local.o"
# keybox 重签链（TEE 密钥转发用）。OpenSSL/BoringSSL 头只用于编译，
# 符号在运行时由 keystore2 的 libcrypto 提供（链接见下面的 stub libcrypto.so）。
"$CXX" -std=c++17 -fPIC -Os -fvisibility=hidden \
  -I"$HERE/third_party/boringssl/include" \
  -c "$HERE/keymint_local/attest_chain.cpp" -o "$OUT/obj/native/attest_chain.o"
"$CXX" -std=c++17 -fPIC -Os -fvisibility=hidden -pthread \
  -I"$AIDL_GEN/include" \
  -I"$BINDER/include_ndk" \
  -I"$BINDER/include_cpp" \
  -I"$BINDER/include_platform" \
  -I"$HERE/keylens-km/include" \
  -c "$HERE/keymint_hook.cpp" -o "$OUT/obj/native/keymint_hook.o"

# Empty libcrypto with the right SONAME; real symbols come from keystore2.
"$CXX" -shared -nostdlib -Wl,-soname,libcrypto.so \
  -o "$OUT/stub/libcrypto.so" "$HERE/keymint_crypto_stub.c"

# Keep object paths as separate arguments so repository paths may contain spaces.
set -- "$OUT/obj/native/keymint_local.o" "$OUT/obj/native/keymint_hook.o" \
  "$OUT/obj/native/attest_chain.o"
for f in "$OUT"/obj/aidl/*.o; do set -- "$@" "$f"; done

"$CXX" -shared -pthread -o "$OUT/libkeylens.so" "$@" \
  -Wl,--whole-archive "$RUST_A" -Wl,--no-whole-archive \
  -L"$OUT/stub" -lcrypto -lbinder_ndk -llog -ldl -lm -lunwind \
  -static-libstdc++ -Wl,-z,undefs -Wl,--gc-sections -Wl,-s \
  -Wl,--exclude-libs,ALL

echo "built $OUT/libkeylens.so"
