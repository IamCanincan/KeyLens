#!/system/bin/sh
# 安装脚本：框架固定调用。这里只做三件事——
#   1) 补执行位（KernelSU 解包会把所有文件落成 644）；
#   2) 种一份默认身份（用户改过的不覆盖）；
#   3) 收掉上一代模块目录，避免旧 service.sh 与新的一起注入。
SKIPUNZIP=0

command -v ui_print >/dev/null 2>&1 || ui_print() { echo "$*"; }

ui_print "================================================"
ui_print "   🚀 KeyLens 安装程序"
ui_print "================================================"

MODDIR="$MODPATH"

if command -v set_perm_recursive >/dev/null 2>&1; then
    set_perm_recursive "$MODDIR" 0 0 0755 0644 2>/dev/null || true
fi
chmod 0755 "$MODDIR"/*.sh 2>/dev/null
chmod 0755 "$MODDIR/bin/"* 2>/dev/null
chmod 0644 "$MODDIR/lib/"*.so "$MODDIR/identity.prop" 2>/dev/null

# 旧模块目录（改名前后都用过 keylens_keymint）
for _old in /data/adb/modules/keylens_keymint /data/adb/modules_update/keylens_keymint; do
    [ "$_old" = "$MODDIR" ] && continue
    if [ -d "$_old" ]; then
        rm -rf "$_old" 2>/dev/null
        ui_print "  🗑️ 已接管旧模块目录：${_old##*/}"
    fi
done

mkdir -p /data/adb/keylens 2>/dev/null
if [ ! -f /data/adb/keylens/identity.prop ] && [ -f "$MODDIR/identity.prop" ]; then
    cp -f "$MODDIR/identity.prop" /data/adb/keylens/identity.prop
    chown root:root /data/adb/keylens/identity.prop 2>/dev/null
    chmod 0600 /data/adb/keylens/identity.prop
    ui_print "  🪪 已种入 identity.prop"
fi

ui_print "  ⚙️ 核心：keylens-core v5（$(wc -c < "$MODDIR/bin/keylens-core" 2>/dev/null) 字节）"
ui_print "  🔐 证词库：libkeylens.so（$(wc -c < "$MODDIR/lib/libkeylens.so" 2>/dev/null) 字节）"
if [ ! -x "$MODDIR/bin/keylens-core" ]; then
    abort "缺少 bin/keylens-core：这不是完整包"
fi
ui_print "================================================"
ui_print "  ✅ 安装完成，重启后生效"
ui_print "  📝 运行日志：/data/adb/keylens/keylens.log"
ui_print "================================================"
