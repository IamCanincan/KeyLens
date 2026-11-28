#!/system/bin/sh
# Late boot: restore the attestation properties, keep the keystore2 library and
# keybox in sync with the module, inject the software KeyMint, then keep a
# watchdog that re-injects after a keystore2 restart.  Every step is idempotent
# so a manual run is harmless.

MODDIR=${0%/*}
umask 077
. "$MODDIR/common.sh"

# 改回 KeyLens 之前那版叫 keylens_keymint：旧 watchdog 与旧注入文件都收掉，
# 但已经映射进 keystore2 的旧 .so 不会因为删文件就卸载，交给下一次 keystore2 重启。
for pidfile in "$KL_PID" "$KL_HOME/target-watch.pid" "$KL_OLD_PID" /data/local/tmp/keylens-km-watchdog.pid; do
  if [ -f "$pidfile" ]; then
    kill "$(cat "$pidfile" 2>/dev/null)" 2>/dev/null
    rm -f "$pidfile"
  fi
done
# supervisor 被杀不会带走它的 watcher 子进程；按名字再收一遍，避免双 watcher。
for name in keylens-watch keyelens-watch; do
  for p in $(pidof "$name" 2>/dev/null); do kill "$p" 2>/dev/null; done
done

kl_migrate_home
LOG=$KL_LOG
mkdir -p /data/adb "$KL_HOME" 2>/dev/null
exec >>"$LOG" 2>&1

echo "=== $(date) keylens service start"

# 旧拼写 keyelens-inject 的遗留副本也一并清掉。
rm -f /data/local/tmp/kl-inject /data/local/tmp/keylens-inject /data/local/tmp/keyelens-inject

ensure_seed || echo "ERROR: cannot create seed"
kl_boot_cache_write >/dev/null 2>&1

LIB=/data/misc/keystore/.kl-keylens.so
MODLIB="$MODDIR/lib/libkeylens.so"
# injector 直接从模块目录执行，不再落到 /data/local/tmp。
INJECTOR="$MODDIR/bin/keylens-inject"
IDENTITY=$KL_IDENTITY

wait_boot_completed() {
  i=0
  while [ "$(getprop sys.boot_completed)" != "1" ] && [ "$i" -lt 180 ]; do
    sleep 1
    i=$((i + 1))
  done
}

# 新 identity 库读 $KL_IDENTITY；老 companion 在当前开机里还读旧路径。
# 只有确认 zygisk companion 是在新库落盘之后启动的（即已经加载新库），才删旧文件。
cleanup_legacy_identity() {
  [ -f "$KL_OLD_IDENTITY" ] || return 0
  [ -f "$KL_IDENTITY" ] || return 0
  [ -f "$MODDIR/zygisk/arm64-v8a.so" ] || return 0
  zp=$(ps -A 2>/dev/null | awk '/[z]ygiskd64-keylens/{print $2; exit}')
  [ -n "$zp" ] || return 0
  libm=$(date -r "$MODDIR/zygisk/arm64-v8a.so" +%s 2>/dev/null || echo 0)
  elapsed=$(ps -o ELAPSED= -p "$zp" 2>/dev/null | tr -d ' ')
  secs=$(printf '%s' "$elapsed" | awk -F: '{ if (NF==2) print $1*60+$2; else if (NF==3) print $1*3600+$2*60+$3; else if (NF==1) print $1 }')
  [ -n "$secs" ] || return 0
  start=$(( $(date +%s) - secs ))
  if [ "$libm" -gt 0 ] && [ "$start" -ge "$libm" ]; then
    rm -f "$KL_OLD_IDENTITY"
    echo "removed legacy identity path"
  fi
}

refresh_targets() {
  kl_refresh_targets
  rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "target uids updated"
  elif [ "$rc" -ne 2 ]; then
    echo "target uid refresh unavailable; keeping existing list"
  fi
}

ensure_lib() {
  [ -f "$MODLIB" ] || { echo "missing module lib $MODLIB"; return 1; }
  if ! cmp -s "$MODLIB" "$LIB"; then
    # 用临时文件 + rename：正在映射旧 inode 的 keystore2 不会被半写坏。
    cp -f "$MODLIB" "$LIB.new" || return 1
    chown keystore:keystore "$LIB.new"
    chmod 600 "$LIB.new"
    chcon u:object_r:keystore_data_file:s0 "$LIB.new"
    mv -f "$LIB.new" "$LIB" || return 1
    echo "lib synced from module"
  fi
  return 0
}

# 0 = hook active / injected, 1 = cannot inject yet, 2 = keystore2 absent
try_inject() {
  p=$(pidof keystore2)
  [ -n "$p" ] || return 2
  # 先同步再判断是否已注入：否则模块更新后，watcher 仍会注入运行期的旧库。
  ensure_lib || return 1
  if grep -q kl-keylens "/proc/$p/maps" 2>/dev/null; then
    return 0
  fi
  if grep -q kl-keymint "/proc/$p/maps" 2>/dev/null; then
    echo "old keylens_keymint hook loaded pid=$p; waiting for keystore2 restart"
    return 1
  fi
  if [ ! -x "$INJECTOR" ]; then
    echo "injector missing or not executable: $INJECTOR"
    return 1
  fi
  rc=1
  for i in 1 2 3; do
    "$INJECTOR" "$p" "$LIB" entry
    rc=$?
    [ "$rc" -eq 0 ] && break
    grep -q kl-keylens "/proc/$p/maps" 2>/dev/null && { rc=0; break; }
    sleep 2
  done
  if [ "$rc" -eq 0 ]; then
    echo "injected pid=$p"
  else
    echo "inject failed pid=$p rc=$rc"
  fi
  return "$rc"
}

start_binder_watch() {
  PIDFILE=$KL_PID
  if [ -f "$PIDFILE" ]; then
    old=$(cat "$PIDFILE" 2>/dev/null)
    if [ -n "$old" ] && kill -0 "$old" 2>/dev/null; then
      echo "binder watcher already running pid=$old"
      return 0
    fi
  fi
  (
    missing_logged=0
    while true; do
      if [ -x "$MODDIR/bin/keylens-watch" ]; then
        started=$(date +%s 2>/dev/null || echo 0)
        "$MODDIR/bin/keylens-watch"
        rc=$?
        now=$(date +%s 2>/dev/null || echo 0)
        echo "binder watcher exited rc=$rc after $((now - started))s"
        # 退出快多半是通知注册失败，隔一会儿再起；不退回常驻轮询。
        if [ $((now - started)) -lt 5 ]; then sleep 15; else sleep 5; fi
      else
        if [ "$missing_logged" -eq 0 ]; then
          echo "binder watcher missing; polling injection every 15s"
          missing_logged=1
        fi
        try_inject >/dev/null 2>&1
        sleep 15
      fi
    done
  ) &
  echo $! >"$PIDFILE"
  chmod 600 "$PIDFILE"
  echo "binder watcher started pid=$!"
}

if ! kl_props_disabled; then
  kl_apply_props
fi

if [ ! -f "$IDENTITY" ] && [ -f "$MODDIR/identity.prop" ]; then
  cp -f "$MODDIR/identity.prop" "$IDENTITY"
  chown root:root "$IDENTITY"
  chmod 600 "$IDENTITY"
  echo "identity config seeded"
fi
kl_write_hal_info

# 池子里有可用条目时它就是权威；NEWKEY 只在池子为空或全过期时兜底。
apply_keybox_selection || echo "warning: keybox selection failed"
if [ ! -f "$KL_KEYBOX" ]; then
  echo "warning: keybox missing"
fi

[ -f /data/misc/keystore/.kl-target-uids ] || refresh_targets

if ! try_inject; then
  echo "initial injection not ready; watchdog will retry"
fi
start_binder_watch

wait_boot_completed
cleanup_legacy_identity
if ! kl_props_disabled; then
  kl_apply_props
fi
refresh_targets
if [ -f /data/misc/keystore/.kl-keymint.so ]; then
  rm -f /data/misc/keystore/.kl-keymint.so
  echo "removed old keymint lib"
fi
echo "=== $(date) keylens service done"
