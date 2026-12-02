#!/system/bin/sh
# Late boot：等 sys.boot_completed，然后交给 `keylens-core boot late` 做
# 身份产物 / keybox 选箱 / 名单解析 / 库同步 / 注入；最后起守护进程。
# 每一步都幂等，手动重跑无害。
MODDIR=${0%/*}
umask 077
CORE="$MODDIR/bin/keylens-core"
[ -x "$CORE" ] || exit 0

HOME_DIR=/data/adb/keylens
LOG="$HOME_DIR/keylens.log"
mkdir -p "$HOME_DIR" 2>/dev/null
exec >>"$LOG" 2>&1
echo "=== $(date) keylens service start"

# 上一代 watcher / 管家一律收掉，避免双守护同时注入、两处同时选箱。
if [ -f "$HOME_DIR/watchdog.pid" ]; then
    kill "$(cat "$HOME_DIR/watchdog.pid" 2>/dev/null)" 2>/dev/null
    rm -f "$HOME_DIR/watchdog.pid"
fi
if [ -f "$HOME_DIR/housekeeping.pid" ]; then
    kill "$(cat "$HOME_DIR/housekeeping.pid" 2>/dev/null)" 2>/dev/null
    rm -f "$HOME_DIR/housekeeping.pid"
fi
# watch 现在跑在 keylens-toolbox 里（comm 是 toolbox），旧版仍是独立进程，两个都杀。
for p in $(pidof keylens-watch 2>/dev/null) $(pidof keylens-toolbox 2>/dev/null); do kill "$p" 2>/dev/null; done
# 老版本（做过常驻 socket 实验的构建）留下的文件，顺手清掉。
rm -f "$HOME_DIR/core.sock" "$HOME_DIR/core.pid"

i=0
while [ "$(getprop sys.boot_completed)" != "1" ] && [ "$i" -lt 180 ]; do
    sleep 1
    i=$((i + 1))
done

"$CORE" boot late >/dev/null 2>&1 || echo "core: boot late failed rc=$?"

# 守护：keylens-watch 负责 servicemanager 事件触发的重注入；它退出或缺失时，
# 循环用 boot late 兜底（幂等，且会重新同步库与名单）。
(
    while true; do
        if [ -x "$MODDIR/bin/keylens-watch" ]; then
            "$MODDIR/bin/keylens-watch"
            echo "watch exited rc=$?; restarting"
            sleep 5
        else
            sleep 15
        fi
        "$CORE" boot late >/dev/null 2>&1
    done
) &
echo $! >"$HOME_DIR/watchdog.pid"

# 定时管家：每 6 小时做一次「拉 keybox + 查吊销 + 刷身份指纹 + 重签新出现的旧链」。
# 三绿依赖 keybox 的叶证书，箱到期后如果不换，STRONG 会静默掉；
# 这里不需要用户操作，到期当天就会被换到池里最远的那份。
# 清过期 / 重新选箱都在 `boot late` 里做（core/src/boot.rs 的 prune + proactive_rotate），
# 这里不再单独调 keybox-prune，免得同一件事跑两遍。
# `keys all=1` 是增量的：已被当前 keybox 签过的链会跳过，只补新出现的。
(
    while true; do
        sleep 21600
        # 有 keybox.sources 才真的去拉；没配置时它立刻返回，不连网络。
        "$CORE" keybox-fetch >/dev/null 2>&1
        "$CORE" keybox-revoke-check >/dev/null 2>&1
        # 身份指纹：没配 IDENTITY_REFRESH_URL 就跳过；缓存没过 IDENTITY_REFRESH_DAYS 时只用缓存，不联网。
        if grep -q '^IDENTITY_REFRESH_URL=http' "$HOME_DIR/identity.prop" 2>/dev/null; then
            "$CORE" identity-refresh >/dev/null 2>&1
        fi
        "$CORE" boot late >/dev/null 2>&1
        "$CORE" keys all=1 >/dev/null 2>&1
        echo "=== $(date) housekeeping: keybox-fetch + keybox-revoke-check + identity-refresh + keys all=1 + boot late"
    done
) &
echo "$!" >"$HOME_DIR/housekeeping.pid"
echo "=== $(date) keylens service armed"
