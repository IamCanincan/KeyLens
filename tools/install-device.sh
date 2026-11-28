#!/bin/sh
# 把 dist/module 直装到真机（无 ksud 时用）。需要 adb root。
# 默认热更新：同步库、重启 keystore2 让它重新映射新库，不整机重启。
# 用法：sh tools/install-device.sh [dist/module] [--reboot]
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
src=${1:-$here/dist/module}
[ -f "$src/module.prop" ] || { echo "install: 找不到 $src/module.prop" >&2; exit 1; }
reboot_after=0
[ "${2:-}" = "--reboot" ] && reboot_after=1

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
rm -rf /data/local/tmp/kl5
cat /data/adb/modules/keylens/module.prop | head -3
'
echo "install: 装好了，热更新生效（未重启；改了 post-fs-data.sh / sepolicy.rule 才需要 adb reboot）"

if [ "$reboot_after" = 1 ]; then
    adb reboot
    exit 0
fi

# 热更新：重启模块自己的管家（它会重跑 boot late、拉起 watch 与定时清理）
# → 再重启 keystore2 让它映射新库 → 等重新注入。
adb shell 'setsid sh /data/adb/modules/keylens/service.sh >/dev/null 2>&1 < /dev/null &' >/dev/null 2>&1 || true
sleep 3
adb shell '/data/adb/modules/keylens/bin/keylens-core boot late' >/dev/null 2>&1 || true
old=$(adb shell 'pidof keystore2' 2>/dev/null | tr -d '\r\n ')
[ -n "$old" ] && adb shell "kill -9 $old" >/dev/null 2>&1 || true
echo "install: hot swap (keystore2 pid was ${old:-none})"
i=0
while [ "$i" -lt 20 ]; do
    sleep 1
    if adb shell '/data/adb/modules/keylens/bin/keylens-core status' 2>/dev/null | grep -q '"injected":true'; then
        echo "install: injected after hot swap"
        exit 0
    fi
    i=$((i + 1))
done
echo "install: 热更新没重新注入，退回整机重启" >&2
adb reboot
exit 1
