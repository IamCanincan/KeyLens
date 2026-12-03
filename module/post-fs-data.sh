#!/system/bin/sh
#=============================================================================
# post-fs-data.sh - 开机早期的互斥检查（框架固定调用，必须位于模块根目录）
#
# 说明：必须在 Zygote 启动前执行。三家后端同时启用时模块不参与运行，
#       这里先把停止状态写进模块描述，后面 service 段会照它跳过同步。
#=============================================================================

MODDIR="${0%/*}"

# 覆盖各框架的工具目录（迁移/探测都要用）
export PATH="/system/bin:/system/xbin:/data/adb/magisk:/data/adb/ksu/bin:/data/adb/ap/bin:$PATH"

. "$MODDIR/lib/common.sh" 2>/dev/null || exit 0

# ---------- 改名迁移 ----------
# 模块从 TS-AUTO-ADD 改名 KeyLens：日志缓冲、启动哈希等是**用户状态**，
# 先搬到新路径，后面所有读写才看得见用户原来的设置。
migrate_legacy_paths

# ---------- 后端互斥检查 ----------
if backends_conflict; then
    log_warn "⛔ $KL_CONFLICT_MSG"
    mark_module_stopped "$MODDIR/module.prop"
fi

exit 0
