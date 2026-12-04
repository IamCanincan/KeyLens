#!/bin/sh
# Build the T3 vendor-HAL shim for aarch64 Android (run inside WSL).
#
# Produces build/t3/shim.so: the drop-in replacement for
# /vendor/lib64/libqtikeymint.so that exports CreateKeyMintDevice() and wraps
# the real vendor IKeyMintDevice so generateKey/importKey attestation chains are
# re-signed with the keybox (native/keymint_local/attest_chain.cpp).
#
# The shim links against the device's libcrypto.so / libbinder_ndk.so only for
# link-time symbols: both libraries are already loaded by the vendor KeyMint HAL
# process (the original libqtikeymint.so NEEDs them), so the DT_NEEDED entries
# resolve at runtime.
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
NATIVE=$(CDPATH= cd -- "$HERE/.." && pwd)
ROOT=$(CDPATH= cd -- "$NATIVE/.." && pwd)
NDK=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
TARGET=aarch64-linux-android31
CXX="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/$TARGET-clang++"
NM="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-nm"
OUT="$ROOT/build/t3"
OBJ="$OUT/obj/shim"
BORINGSSL_INCLUDE=${BORINGSSL_INCLUDE:-$NATIVE/third_party/boringssl/include}

BINDER=$NATIVE/third_party/frameworks-native/libs/binder/ndk
[ -d "$BINDER/include_ndk" ] || { echo "missing $BINDER/include_ndk" >&2; exit 1; }

# AIDL-generated NDK interface sources (checked in under native/aidl-gen).
AIDL_GEN=${AIDL_GEN:-$NATIVE/aidl-gen}
[ -d "$AIDL_GEN/include" ] || AIDL_GEN="$NATIVE/out/aidl-gen"
[ -d "$AIDL_GEN/include" ] || { echo "missing $AIDL_GEN/include (generate AIDL first)" >&2; exit 1; }

# Link-time copies of the device libraries.  Only symbols are needed; the real
# ones are already mapped into the HAL process.
DEVICE_LIBS=${DEVICE_LIBS:-$NATIVE/out/out.bak/device-libs}
for lib in libcrypto.so libbinder_ndk.so; do
  [ -f "$DEVICE_LIBS/$lib" ] || {
    echo "missing $DEVICE_LIBS/$lib (need the device library for link-time symbols)" >&2
    exit 1
  }
done

mkdir -p "$OBJ/aidl" "$OBJ/native" "$OUT"

# AIDL runtime/parcelables used by the KeyMint interface.
i=0
for f in "$AIDL_GEN"/src/android/hardware/security/*/*.cpp; do
  [ -f "$f" ] || continue
  i=$((i + 1))
  "$CXX" -std=c++17 -fPIC -Os -ffunction-sections -fdata-sections \
    -fvisibility=hidden -fvisibility-inlines-hidden \
    -I"$AIDL_GEN/include" -I"$BINDER/include_ndk" -I"$BINDER/include_cpp" -I"$BINDER/include_platform" \
    -c "$f" -o "$OBJ/aidl/$i.o"
done
[ "$i" -gt 0 ] || { echo "no AIDL sources under $AIDL_GEN/src" >&2; exit 1; }

# Keybox chain rewriting (BoringSSL, no Rust/keystore2 dependency).
"$CXX" -std=c++17 -fPIC -Os -Wall -Wextra -ffunction-sections -fdata-sections \
  -fvisibility=hidden -fvisibility-inlines-hidden \
  -I"$BORINGSSL_INCLUDE" \
  -c "$NATIVE/keymint_local/attest_chain.cpp" -o "$OBJ/native/attest_chain.o"

# Wrapper device + factory.
"$CXX" -std=c++17 -fPIC -Os -ffunction-sections -fdata-sections \
  -fvisibility=hidden -fvisibility-inlines-hidden \
  -I"$AIDL_GEN/include" -I"$BINDER/include_ndk" -I"$BINDER/include_cpp" -I"$BINDER/include_platform" \
  -c "$HERE/shim.cpp" -o "$OBJ/native/shim.o"

set -- "$OBJ/native/shim.o" "$OBJ/native/attest_chain.o"
for f in "$OBJ"/aidl/*.o; do set -- "$@" "$f"; done

"$CXX" -shared -pthread -o "$OUT/shim.so" "$@" \
  -L"$DEVICE_LIBS" -lbinder_ndk -lcrypto -llog -ldl -lm \
  -Wl,--gc-sections -Wl,-s -Wl,-z,undefs

echo "built $OUT/shim.so"
echo "--- exported factory ---"
"$NM" -D --defined-only "$OUT/shim.so" | grep -i CreateKeyMint
echo "--- dynamic deps ---"
readelf -d "$OUT/shim.so" | grep NEEDED
