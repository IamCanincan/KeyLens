#!/system/bin/sh
# Early boot：目录、种子、开机属性全部由 core 负责，这里只负责「跑一次」。
# 属性必须在 post-fs-data 阶段就位（zygote 起来后再 resetprop 对已缓存的值无效）。
MODDIR=${0%/*}

# --- T3 守卫：/vendor/lib64/libqtikeymint.so 的厂商 HAL 覆盖 -------------------
# 覆盖生效的前提是 shim 与「原厂库另存」两份同时存在且可加载。任一份缺失或损坏，
# shim 的 CreateKeyMintDevice() 会返回 null，HAL 起不来 → bootloop。所以在最早期
# 把整个 vendor/ 移出模块目录，让系统回落到厂商原库再说。
# 设备上没有能 dlopen 的检查器（keylens-core 未提供该子命令），退化为：
#   非空（[ -s ]）+ 有 readelf 时校验 ELF 头；两者都没有 readelf 的设备只看非空。
T3_VENDOR="$MODDIR/vendor"
T3_CACHE="$MODDIR/cache/t3-disabled"
t3_log() {
    command -v log >/dev/null 2>&1 && log -t keylens "$*"
    mkdir -p /data/adb/keylens 2>/dev/null &&
        echo "T3: $*" >>/data/adb/keylens/keylens.log 2>/dev/null
}
if [ -d "$T3_VENDOR" ]; then
    t3_ok=1
    [ -s "$T3_VENDOR/lib64/libqtikeymint.so" ] || t3_ok=0
    [ -s "$T3_VENDOR/lib64/libqtikeymint-orig.so" ] || t3_ok=0
    if [ "$t3_ok" = 1 ] && command -v readelf >/dev/null 2>&1; then
        readelf -h "$T3_VENDOR/lib64/libqtikeymint.so" >/dev/null 2>&1 || t3_ok=0
        readelf -h "$T3_VENDOR/lib64/libqtikeymint-orig.so" >/dev/null 2>&1 || t3_ok=0
    fi
    if [ "$t3_ok" = 1 ]; then
        t3_log "T3：厂商 KeyMint 工厂已接管"
    else
        mkdir -p "$T3_CACHE" 2>/dev/null
        rm -rf "$T3_CACHE/vendor" 2>/dev/null
        if mv "$T3_VENDOR" "$T3_CACHE/vendor" 2>/dev/null; then
            t3_log "T3：shim 或厂商原库缺失/损坏，vendor 覆盖层已移到 cache/t3-disabled，回退厂商 KeyMint"
        else
            t3_log "T3：vendor 覆盖层不完整且移动失败，请手工删除 vendor/ 后重启"
        fi
    fi
fi

CORE="$MODDIR/bin/keylens-core"
[ -x "$CORE" ] || exit 0
"$CORE" boot early >/dev/null 2>&1
