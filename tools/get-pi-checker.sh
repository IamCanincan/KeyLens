#!/bin/sh
# 下载 SPIC（Simple Play Integrity Checker）APK 到 dist/spic.apk（走本机 7890 代理）。
set -e
out=${1:-dist/spic.apk}
url=https://github.com/herzhenr/spic-android/releases/download/v1.4.0/spic-v1.4.0.apk
echo "url: $url"
curl -fsSL -x http://127.0.0.1:7890 --max-time 180 -o "$out" "$url"
ls -l "$out"
