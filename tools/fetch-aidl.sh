#!/bin/sh
# Fetch just the AIDL compiler from Android build-tools (needs network + proxy).
set -e
cd "$(dirname "$0")/.."
DEST=build/aidl-tools
if [ -x "$DEST/aidl" ]; then
    echo "aidl already at $DEST/aidl"
    exit 0
fi
mkdir -p "$DEST"
ZIP=build/aidl-tools/build-tools.zip
if [ ! -s "$ZIP" ]; then
    echo "downloading build-tools r34 ..."
    curl -fL -x http://127.0.0.1:7890 --max-time 600 -o "$ZIP" \
        https://dl.google.com/android/repository/build-tools_r34-linux.zip
fi
rm -rf build/aidl-tools/x && mkdir -p build/aidl-tools/x
unzip -q -o "$ZIP" -d build/aidl-tools/x
find build/aidl-tools/x -maxdepth 2 -name aidl -type f -exec cp {} "$DEST/aidl" \;
chmod +x "$DEST/aidl"
"$DEST/aidl" --help >/dev/null 2>&1 || true
echo "aidl ready: $DEST/aidl"
