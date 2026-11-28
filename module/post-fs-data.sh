#!/system/bin/sh
# Early boot：目录、种子、开机属性全部由 core 负责，这里只负责「跑一次」。
# 属性必须在 post-fs-data 阶段就位（zygote 起来后再 resetprop 对已缓存的值无效）。
MODDIR=${0%/*}
CORE="$MODDIR/bin/keylens-core"
[ -x "$CORE" ] || exit 0
"$CORE" boot early >/dev/null 2>&1
