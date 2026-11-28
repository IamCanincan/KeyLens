#!/bin/sh
# 把 dist/module 直装到真机（无 ksud 时用）。需要 adb root。
# 用法：sh tools/install-device.sh [dist/module]
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
src=${1:-$here/dist/module}
[ -f "$src/module.prop" ] || { echo "install: 找不到 $src/module.prop" >&2; exit 1; }

adb root >/dev/null 2>&1 || true
adb wait-for-device
adb shell 'rm -rf /data/local/tmp/kl5' >/dev/null
adb push "$src" /data/local/tmp/kl5 >/dev/null
adb shell '
set -e
rm -rf /data/adb/modules/keylens
cp -a /data/local/tmp/kl5 /data/adb/modules/keylens
chown -R root:root /data/adb/modules/keylens
chmod 755 /data/adb/modules/keylens/*.sh /data/adb/modules/keylens/bin/*
chmod 644 /data/adb/modules/keylens/lib/*.so /data/adb/modules/keylens/zygisk/*.so \
          /data/adb/modules/keylens/identity.prop /data/adb/modules/keylens/sepolicy.rule \
          /data/adb/modules/keylens/webroot/index.html /data/adb/modules/keylens/module.prop
rm -f /data/adb/modules/keylens/disable /data/adb/modules/keylens/update
cat /data/adb/modules/keylens/module.prop | head -3
'
echo "install: 装好了，重启生效（adb reboot）"
