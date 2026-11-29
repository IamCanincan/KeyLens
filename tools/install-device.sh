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
chmod 755 /data/adb/modules/keylens /data/adb/modules/keylens/bin /data/adb/modules/keylens/lib /data/adb/modules/keylens/webroot /data/adb/modules/keylens/zygisk
chmod 755 /data/adb/modules/keylens/*.sh /data/adb/modules/keylens/bin/*
chmod 644 /data/adb/modules/keylens/lib/*.so /data/adb/modules/keylens/zygisk/*.so \
          /data/adb/modules/keylens/identity.prop /data/adb/modules/keylens/sepolicy.rule \
          /data/adb/modules/keylens/webroot/index.html /data/adb/modules/keylens/module.prop
chmod 644 /data/adb/modules/keylens/webroot/*
rm -f /data/adb/modules/keylens/disable /data/adb/modules/keylens/update
rm -rf /data/local/tmp/kl5
cat /data/adb/modules/keylens/module.prop | head -3
'
echo "install: 模块文件已上传"

if [ "$reboot_after" = 1 ]; then
    adb reboot
    exit 0
fi

# 热更新：先让核心自己处理重启（重新同步库 → 发现映射的是旧库 → 重启 keystore2 → 注入），
# 注入成功后再重启模块管家，让新推上去的 watch / housekeeping 生效。
# 这里不再额外 kill keystore2：会和 init 的退避重拉抢，实测会短暂「没回来」。
adb shell '/data/adb/modules/keylens/bin/keylens-core boot late' >/dev/null 2>&1 || true
echo "install: hot swap (core owns the keystore2 restart)"
i=0
while [ "$i" -lt 30 ]; do
    sleep 1
    if adb shell '/data/adb/modules/keylens/bin/keylens-core status' 2>/dev/null | grep -q '"injected":true'; then
        echo "install: injected after hot swap"
        adb shell 'setsid sh /data/adb/modules/keylens/service.sh >/dev/null 2>&1 < /dev/null &' >/dev/null 2>&1 || true
        sleep 2
        exit 0
    fi
    i=$((i + 1))
done
echo "install: 热更新在 30 秒内未重新注入，设备未重启" >&2
exit 1
