#!/system/bin/sh
# Stop the keystore2 watchdog and remove this module's runtime files.
# 用户数据（identity、keybox 池、备份、目标名单/ever）保留在 /data/adb/keylens/；
# 重装后继续用。运行时库/种子/状态/日志在 keystore 目录或本目录内，全部清掉。

MODDIR=${0%/*}
. "$MODDIR/common.sh" 2>/dev/null || true
kl_migrate_home

for pidfile in "$KL_PID" "$KL_HOME/target-watch.pid" "$KL_OLD_PID" /data/local/tmp/keylens-km-watchdog.pid; do
  if [ -n "$pidfile" ] && [ -f "$pidfile" ]; then
    kill "$(cat "$pidfile" 2>/dev/null)" 2>/dev/null
    rm -f "$pidfile"
  fi
done

rm -f /data/local/tmp/keylens-inject /data/local/tmp/keyelens-inject /data/local/tmp/kl-inject
rm -f /data/local/tmp/keylens-km-boot.log
rm -rf /data/local/tmp/keylens-webui.* /data/local/tmp/keylens-autosync.*

# keystore2 运行期（不能让 app 侧读，也不能留给下一个模块）
rm -f /data/misc/keystore/.kl-keylens.so /data/misc/keystore/.kl-keymint.so
rm -f /data/misc/keystore/.kl-seed /data/misc/keystore/.kl-hal-info
rm -f /data/misc/keystore/.kl-attest-ids
rm -f /data/misc/keystore/.kl-status /data/misc/keystore/.kl-target-uids
rm -f /data/misc/keystore/.kl-keybox.xml

# 运行期状态（用户数据不在这里）
rm -f "$KL_LOG" "$KL_LOG.tmp" "$KL_ENV_CACHE" "$KL_ENV_CACHE".tmp.*
rm -f "$KL_INSTALLED_LAST" "$KL_AUTOSYNC_OFF" "$KL_PROPS_OFF" "$KL_HOME/target-watch.pid"
rm -f /data/adb/keylens.log /data/adb/keylens.log.tmp
rm -f /data/adb/keylens.env.cache /data/adb/keylens.env.cache.tmp.*

# 旧散落路径：用户数据只在新位置存在时才删旧副本
[ -f "$KL_IDENTITY" ] && rm -f /data/adb/keylens-identity.prop
[ -f "$KL_IDENTITY.bak" ] && rm -f /data/adb/keylens-identity.prop.bak
[ -f "$KL_NEWKEY" ] && rm -f /data/adb/keylens-keybox.xml
[ -f "$KL_TARGET_LIST" ] && rm -f /data/adb/keylens-targets
[ -f "$KL_EVER" ] && rm -f /data/adb/keylens-ever
[ -d "$KL_POOL" ] && rm -rf /data/adb/keylens-keyboxes
[ -d "$KL_BACKUPS" ] && rm -rf /data/adb/keylens-backups
rm -f /data/adb/keylens-installed-last /data/adb/keylens.autosync_off /data/adb/keylens.props_off
rm -f /data/adb/keylens.watchdog.pid
rm -rf /data/adb/keylens-preserve

rm -rf /data/adb/modules/keylens_keymint /data/adb/modules_update/keylens_keymint
