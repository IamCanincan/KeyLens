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

# 上一代 watcher 一律收掉，避免双守护同时注入。
if [ -f "$HOME_DIR/watchdog.pid" ]; then
    kill "$(cat "$HOME_DIR/watchdog.pid" 2>/dev/null)" 2>/dev/null
    rm -f "$HOME_DIR/watchdog.pid"
fi
for p in $(pidof keylens-watch 2>/dev/null); do kill "$p" 2>/dev/null; done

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
echo "=== $(date) keylens service armed"
