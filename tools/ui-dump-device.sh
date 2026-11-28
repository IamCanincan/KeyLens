#!/system/bin/sh
# 设备侧：拿一份新的 uiautomator 树并打印（给宿主脚本用，避免 /sdcard 上残留旧文件）。
set -e
out=/data/local/tmp/ui-$$.xml
rm -f "$out"
tries=0
while [ $tries -lt 3 ]; do
  if uiautomator dump "$out" >/dev/null 2>&1 && [ -s "$out" ]; then
    cat "$out"
    rm -f "$out"
    exit 0
  fi
  tries=$((tries + 1))
  sleep 1
done
echo "dump failed" >&2
exit 1
