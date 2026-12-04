#!/system/bin/sh
# 卸载：停守护、删运行时文件。用户数据（identity、keybox 池、备份、名单）保留在
# /data/adb/keylens/，重装后继续用；keystore 目录里的运行期文件全部清掉。

MODDIR=${0%/*}
HOME_DIR=/data/adb/keylens

if [ -f "$HOME_DIR/watchdog.pid" ]; then
    kill "$(cat "$HOME_DIR/watchdog.pid" 2>/dev/null)" 2>/dev/null
    rm -f "$HOME_DIR/watchdog.pid"
fi
if [ -f "$HOME_DIR/housekeeping.pid" ]; then
    kill "$(cat "$HOME_DIR/housekeeping.pid" 2>/dev/null)" 2>/dev/null
    rm -f "$HOME_DIR/housekeeping.pid"
fi
rm -f /data/misc/keystore/.kl-rot
for p in $(pidof keylens-watch 2>/dev/null) $(pidof keylens-toolbox 2>/dev/null); do kill "$p" 2>/dev/null; done

# keystore2 运行期产物（不能留给下一个模块或 app 侧读取）
rm -f /data/misc/keystore/.libjni.so /data/misc/keystore/.kl-keylens.so /data/misc/keystore/.kl-keymint.so
rm -f /data/misc/keystore/.kl-seed /data/misc/keystore/.kl-hal-info
rm -f /data/misc/keystore/.kl-attest-ids /data/misc/keystore/.kl-status
rm -f /data/misc/keystore/.kl-target-uids /data/misc/keystore/.kl-keybox.xml
rm -f /data/misc/keystore/.kl-uid-patch /data/misc/keystore/.kl-auth-mode
rm -f /data/misc/keystore/.kl-hook-state /data/misc/keystore/.kl-attest.log
rm -f /data/misc/keystore/.kl-boot-source /data/misc/keystore/.kl-early-boot

# 运行期状态（用户数据不在其中）
rm -f "$HOME_DIR/keylens.log" "$HOME_DIR/env.cache" "$HOME_DIR/boot.cache"
rm -f "$HOME_DIR/installed-last" "$HOME_DIR/autosync_off" "$HOME_DIR/props_off"
rm -f "$HOME_DIR/core.sock" "$HOME_DIR/core.pid" "$HOME_DIR/housekeeping.pid"

rm -rf /data/adb/modules/keylens_keymint /data/adb/modules_update/keylens_keymint
