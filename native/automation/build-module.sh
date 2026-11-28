#!/bin/sh
# Assemble the KeyLens KernelSU module zip from native/out (run after the builds).
set -eu

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/../.." && pwd)
OUT="$HERE/../out"
STAGE="$OUT/module/keylens"
NAME=$(grep '^name=' "$HERE/module.prop" | cut -d= -f2-)
VER=$(grep '^version=' "$HERE/module.prop" | cut -d= -f2-)
ZIP="$OUT/$NAME-$VER.zip"

[ -f "$OUT/libkeylens.so" ] || { echo "missing $OUT/libkeylens.so" >&2; exit 1; }
[ -f "$OUT/libkeylens_identity.so" ] || { echo "missing $OUT/libkeylens_identity.so" >&2; exit 1; }
[ -f "$OUT/keylens-inject" ] || { echo "missing $OUT/keylens-inject" >&2; exit 1; }
[ -f "$OUT/keylens-watch" ] || { echo "missing $OUT/keylens-watch" >&2; exit 1; }
[ -f "$REPO/module/META-INF/com/google/android/update-binary" ] || {
  echo "missing module/META-INF (needed for the installer entry)" >&2
  exit 1
}

CORE_SRC="$REPO/rust/target/aarch64-unknown-linux-musl/release/keylens"
[ -s "$CORE_SRC" ] || { echo "missing $CORE_SRC (build the ARM64 Rust core first)" >&2; exit 1; }


WEBUI_SRC="$HERE/../webui/dist/index.html"
[ -s "$WEBUI_SRC" ] || { echo "missing or empty $WEBUI_SRC (run node native/webui/build.mjs)" >&2; exit 1; }

rm -rf "$OUT/module"
mkdir -p "$STAGE/bin" "$STAGE/lib" "$STAGE/zygisk"
cp "$HERE/module.prop" "$HERE/sepolicy.rule" "$HERE/post-fs-data.sh" "$HERE/service.sh" \
   "$HERE/common.sh" "$HERE/uninstall.sh" "$HERE/customize.sh" \
   "$HERE/webui.sh" "$HERE/identity.prop" "$STAGE/"
cp -R "$REPO/module/META-INF" "$STAGE/META-INF"
cp "$OUT/keylens-inject" "$STAGE/bin/keylens-inject"
cp "$OUT/keylens-watch" "$STAGE/bin/keylens-watch"
if [ -f "$OUT/keylens-km-selftest" ]; then
  cp "$OUT/keylens-km-selftest" "$STAGE/bin/keylens-km-selftest"
else
  echo "warning: keylens-km-selftest missing; doctor keybox chain check will be skipped"
fi
cp "$CORE_SRC" "$STAGE/bin/keylens-core"
cp "$OUT/libkeylens.so" "$STAGE/lib/libkeylens.so"
cp "$OUT/libkeylens_identity.so" "$STAGE/zygisk/arm64-v8a.so"
mkdir -p "$STAGE/webroot"
cp "$WEBUI_SRC" "$STAGE/webroot/index.html"
if [ -f "$REPO/identities.json" ]; then
  cp "$REPO/identities.json" "$STAGE/webroot/identities.json"
  chmod 644 "$STAGE/webroot/identities.json"
  echo "included offline identity catalog: $REPO/identities.json"
else
  echo "warning: identities.json missing; online model list will be unavailable offline"
fi
chmod 755 "$STAGE/post-fs-data.sh" "$STAGE/service.sh" "$STAGE/customize.sh" \
          "$STAGE/uninstall.sh" "$STAGE/webui.sh" \
          "$STAGE/bin/keylens-inject" "$STAGE/bin/keylens-watch"
chmod 755 "$STAGE/bin/keylens-core"
[ -f "$STAGE/bin/keylens-km-selftest" ] && chmod 755 "$STAGE/bin/keylens-km-selftest"
chmod 644 "$STAGE/lib/libkeylens.so" "$STAGE/zygisk/arm64-v8a.so" "$STAGE/identity.prop"

TMP_ZIP_DIR=$(mktemp -d "$OUT/.package.XXXXXX")
TMP_ZIP="$TMP_ZIP_DIR/module.zip"
trap 'rm -f "$TMP_ZIP"; rmdir "$TMP_ZIP_DIR"' EXIT
trap 'exit 1' HUP INT TERM
if command -v zip >/dev/null 2>&1; then
  (cd "$STAGE" && zip -r -q "$TMP_ZIP" . -x '.*')
elif command -v jar >/dev/null 2>&1; then
  (cd "$STAGE" && jar -cMf "$TMP_ZIP" .)
elif command -v python3 >/dev/null 2>&1; then
  (cd "$STAGE" && python3 -m zipfile -c "$TMP_ZIP" ./*)
else
  echo "need zip, jar or python3 to build the module archive" >&2
  exit 1
fi
mv -f "$TMP_ZIP" "$ZIP"
echo "built $ZIP"
