#!/system/bin/sh
#=============================================================================
# customize.sh - 安装脚本（框架固定调用，必须位于模块根目录）
#
# KeyLens 从 keylens_keymint 改名回来：安装时先收掉旧模块目录与旧运行时文件，
# 避免下一次开机两套 service.sh 同时往 keystore2 里注入。
#=============================================================================
SKIPUNZIP=0

command -v ui_print >/dev/null 2>&1 || ui_print() { echo "$*"; }

ui_print "================================================"
ui_print "   🚀 KeyLens 安装程序"
ui_print "================================================"

MODDIR="$MODPATH"
. "$MODPATH/common.sh" 2>/dev/null || true
kl_migrate_home

# ---------- 旧名字迁移 ----------
for _pidfile in "$KL_PID" "$KL_HOME/target-watch.pid" "$KL_OLD_PID" /data/local/tmp/keylens-km-watchdog.pid; do
    if [ -n "$_pidfile" ] && [ -f "$_pidfile" ]; then
        kill "$(cat "$_pidfile" 2>/dev/null)" 2>/dev/null
        rm -f "$_pidfile"
    fi
done
for _old in /data/adb/modules/keylens_keymint /data/adb/modules_update/keylens_keymint; do
    [ "$_old" = "$MODPATH" ] && continue
    if [ -d "$_old" ]; then
        rm -rf "$_old" 2>/dev/null
        ui_print "  🗑️ 已接管旧模块目录：${_old##*/}"
    fi
done
rm -f /data/local/tmp/kl-inject /data/local/tmp/keylens-inject /data/local/tmp/keyelens-inject /data/misc/keystore/.kl-keymint.so

# ---------- 身份配置 ----------
# 用户改过的 identity 不覆盖；没有就从模块默认值种一份。
if [ ! -f "$KL_IDENTITY" ] && [ -f "$MODPATH/identity.prop" ]; then
    cp -f "$MODPATH/identity.prop" "$KL_IDENTITY"
    chown root:root "$KL_IDENTITY" 2>/dev/null
    chmod 600 "$KL_IDENTITY"
    ui_print "  🪪 已种入 identity.prop"
fi

# ---------- 脚本权限 ----------
# KernelSU 解包后脚本会落成 644；这里点名补执行位，和 KeyLens 主体一致。
if command -v set_perm_recursive >/dev/null 2>&1; then
    set_perm_recursive "$MODPATH" 0 0 0755 0644 2>/dev/null || true
fi
chmod 0755 "$MODPATH"/*.sh 2>/dev/null
chmod 0755 "$MODPATH/bin/keylens-inject" 2>/dev/null
chmod 0755 "$MODPATH/bin/keylens-core" "$MODPATH/bin/keylens-watch" 2>/dev/null
chmod 0755 "$MODPATH/bin/keylens-km-selftest" 2>/dev/null
chmod 0644 "$MODPATH/lib/"*.so "$MODPATH/zygisk/"*.so "$MODPATH/identity.prop" 2>/dev/null

ui_print "  ⚙️ 命令层：软件 KeyMint（$(wc -c < "$MODPATH/lib/libkeylens.so" 2>/dev/null) 字节）"
ui_print "================================================"
ui_print "  ✅ 安装完成，重启后生效"
ui_print "  📝 运行日志：${KL_LOG:-/data/adb/keylens/keylens.log}"
ui_print "================================================"
