#!/bin/sh
set -e
cd "$(dirname "$0")/.."
LIB=$(dirname "$(find build/aidl-tools/x -name 'libc++.so' | head -1)")
AIDL=build/aidl-tools/aidl
I=native/third_party/interfaces/security
K=$I/keymint/aidl
S=$I/keystore2/aidl
C=$I/secureclock/aidl
H=$I/sharedsecret/aidl
OUT=build/aidl-ks2-ndk
rm -rf "$OUT" && mkdir -p "$OUT/src" "$OUT/include"
FILES=$(find "$K/android" "$S/android" "$C/android" "$H/android" -name '*.aidl' 2>/dev/null | sort)
LD_LIBRARY_PATH="$LIB" "$AIDL" --lang=ndk --structured --stability=vintf \
  -I"$S" -I"$K" -I"$C" -I"$H" \
  -o "$OUT/src" --header_out "$OUT/include" $FILES
echo "== generated $(find "$OUT" -name '*.h' | wc -l) headers, $(find "$OUT" -name '*.cpp' | wc -l) sources"
