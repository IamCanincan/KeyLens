#!/bin/sh
# 原生层一键构建（在 WSL 里跑）：libkeylens.so / keylens-inject / keylens-watch /
# libkeylens_identity.so / keylens-km-selftest / libqtikeymint.so（T3 shim），产物落到 native/out。
#
#   sh tools/build-native.sh            # 全部能编的都编
#   sh tools/build-native.sh --only km  # 只编某个（km|hook|inject|watch|identity|selftest|shim）
#
# 需要：cargo + cargo-ndk、NDK、libclang；watch 还需要设备拉下来的 libbinder_ndk.so。
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/.." && pwd)
cd "$REPO"

ONLY=""
if [ "${1:-}" = "--only" ] && [ -n "${2:-}" ]; then ONLY=$2; fi
want() { [ -z "$ONLY" ] || [ "$ONLY" = "$1" ]; }

say() { echo "== $1"; }
skip() { echo "-- 跳过 $1：$2"; }

# 设备库默认位置（tools/pull-device-libs.sh 拉下来后就能直接用）
DEVICE_LIBS="$REPO/native/out/device-libs"
if [ -z "${OPENSSL_LIB_DIR:-}" ] && [ -f "$DEVICE_LIBS/libcrypto.so" ]; then
  OPENSSL_LIB_DIR=$DEVICE_LIBS
fi
export OPENSSL_LIB_DIR

# --- km: Rust TA 静态库 --------------------------------------------------
if want km; then
  say "software-keymint 静态库"
  sh native/build-software-km.sh
  ls -lh build/native-target/aarch64-linux-android/release/libkeylens_km.a
fi

# --- hook: libkeylens.so -------------------------------------------------
if want hook; then
  say "libkeylens.so（AIDL relay + TA 桥）"
  if [ ! -f build/native-target/aarch64-linux-android/release/libkeylens_km.a ]; then
    skip "libkeylens.so" "缺 Rust 静态库（先 --only km）"
  else
    sh native/build-keymint-hook.sh
  fi
fi

# --- inject --------------------------------------------------------------
if want inject; then
  say "keylens-inject"
  sh native/build-inject.sh
fi

# --- identity ------------------------------------------------------------
if want identity; then
  say "libkeylens_identity.so"
  sh native/build-identity.sh
fi

# --- watch：需要设备的 libbinder_ndk -------------------------------------
if want watch; then
  say "keylens-watch"
  if [ -f native/out/device-libs/libbinder_ndk.so ]; then
    sh native/build-watch.sh
  else
    skip "keylens-watch" "缺 native/out/device-libs/libbinder_ndk.so（adb pull /system/lib64/libbinder_ndk.so），NDK 的 stub 不导出 AServiceManager_registerForServiceNotifications"
  fi
fi

# --- selftest：需要 android libcrypto ------------------------------------
if want selftest; then
  say "keylens-km-selftest"
  if [ -n "${OPENSSL_LIB_DIR:-}" ] && [ -f "${OPENSSL_LIB_DIR}/libcrypto.so" ]; then
    sh native/build-software-km.sh --bin keylens-km-selftest
    cp -f build/native-target/aarch64-linux-android/release/keylens-km-selftest native/out/ || true
  else
    skip "keylens-km-selftest" "需要 OPENSSL_LIB_DIR 指向 aarch64 的 libcrypto.so（从真机 pull /system/lib64/libcrypto.so）"
  fi
fi

# --- shim：T3 厂商 KeyMint 工厂接管（/vendor/lib64/libqtikeymint.so）--------
# 源码在 native/qtikeymint-shim/；链接期只需要设备库里的符号（HAL 进程里已经加载），
# 所以不跑 adb，直接用 tools/pull-device-libs.sh 拉下来的那两份。
if want shim; then
  say "libqtikeymint.so（T3 vendor HAL shim）"
  NDK_SHIM=${NDK_HOME:-${ANDROID_NDK_HOME:-${ANDROID_NDK_ROOT:-/opt/android-ndk/android-ndk-r27d}}}
  SHIM_LIBS=""
  for d in "$REPO/native/out/device-libs" "$REPO/native/out/out.bak/device-libs"; do
    if [ -f "$d/libcrypto.so" ] && [ -f "$d/libbinder_ndk.so" ]; then SHIM_LIBS=$d; break; fi
  done
  if [ ! -x "$NDK_SHIM/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android31-clang++" ]; then
    skip "libqtikeymint.so" "找不到 NDK（$NDK_SHIM）"
  elif [ -z "$SHIM_LIBS" ]; then
    skip "libqtikeymint.so" "缺设备库 libcrypto.so + libbinder_ndk.so（sh tools/pull-device-libs.sh，或放到 native/out/out.bak/device-libs/）"
  else
    DEVICE_LIBS="$SHIM_LIBS" sh native/qtikeymint-shim/build.sh
    cp -f build/t3/shim.so native/out/libqtikeymint.so
    ls -lh native/out/libqtikeymint.so
  fi
fi

# --- keys：keystore2 只读检查器（需要 aidl 编译器 + 设备 libbinder_ndk）----
if want keys; then
  say "keylens-keys（keystore2 密钥/证书只读查看）"
  if [ -x build/aidl-tools/aidl ] && [ -f native/out/device-libs/libbinder_ndk.so ]; then
    sh tools/aidl-gen.sh
    sh native/build-keys.sh
  else
    skip "keylens-keys" "缺 build/aidl-tools/aidl（sh tools/fetch-aidl.sh）或 native/out/device-libs/libbinder_ndk.so"
  fi
fi

# --- toolbox：watch/inject/keys 多合一（发布用，省一份静态 libc++）----------
if want toolbox || want inject || want watch || want keys; then
  say "keylens-toolbox（watch/inject/keys 多合一）"
  if [ -f native/out/device-libs/libbinder_ndk.so ] && [ -d build/aidl-ks2-ndk/include ]; then
    sh native/build-toolbox.sh
  else
    skip "keylens-toolbox" "缺 native/out/device-libs/libbinder_ndk.so 或 build/aidl-ks2-ndk（先 --only keys）"
  fi
fi

say "产物"
ls -l native/out/*.so native/out/keylens-* 2>/dev/null || true
