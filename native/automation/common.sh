#!/system/bin/sh
# Shared helpers for the KeyLens module.

KL_DIR=/data/misc/keystore
KL_SEED=$KL_DIR/.kl-seed
KL_HAL=$KL_DIR/.kl-hal-info
KL_IDS=$KL_DIR/.kl-attest-ids
KL_KEYBOX=$KL_DIR/.kl-keybox.xml
KL_STATUS=$KL_DIR/.kl-status
KL_TARGETS=$KL_DIR/.kl-target-uids
KL_HOME=/data/adb/keylens
KL_IDENTITY=$KL_HOME/identity.prop
KL_NEWKEY=$KL_HOME/keybox.xml
KL_TARGET_LIST=$KL_HOME/targets
KL_EVER=$KL_HOME/ever
KL_INSTALLED_LAST=$KL_HOME/installed-last
KL_AUTOSYNC_OFF=$KL_HOME/autosync_off
KL_PROPS_OFF=$KL_HOME/props_off
KL_POOL=$KL_HOME/keyboxes
KL_BACKUPS=$KL_HOME/backups
KL_LOG=$KL_HOME/keylens.log
KL_ENV_CACHE=$KL_HOME/env.cache
KL_PID=$KL_HOME/watchdog.pid
KL_TMPDIR=/data/local/tmp
KL_FIXED_TARGETS="com.google.android.gms com.android.vending com.google.android.gsf com.google.android.gms.supervision com.eltavine.duckdetector"

# 改名前的散落路径：只用于一次性迁移，迁移完除 identity 兼容文件外都删除。
KL_OLD_IDENTITY=/data/adb/keylens-identity.prop
KL_OLD_KEYBOX=/data/adb/keylens-keybox.xml
KL_OLD_POOL=/data/adb/keylens-keyboxes
KL_OLD_TARGETS=/data/adb/keylens-targets
KL_OLD_EVER=/data/adb/keylens-ever
KL_OLD_INSTALLED=/data/adb/keylens-installed-last
KL_OLD_AUTOSYNC=/data/adb/keylens.autosync_off
KL_OLD_PROPS_OFF=/data/adb/keylens.props_off
KL_OLD_BACKUPS=/data/adb/keylens-backups
KL_OLD_LOG=/data/adb/keylens.log
KL_OLD_ENV_CACHE=/data/adb/keylens.env.cache
KL_OLD_PID=/data/adb/keylens.watchdog.pid
KL_OLD_PRESERVE=/data/adb/keylens-preserve

kl_move_old() {
  old=$1
  new=$2
  [ -e "$old" ] || return 0
  if [ ! -e "$new" ]; then
    mv "$old" "$new"
  else
    rm -rf "$old"
  fi
}

# 一次性把散落在 /data/adb 根下的状态收进 /data/adb/keylens/。
# identity 老路径暂留一份：当前开机里跑着的旧 Zygisk companion 还在读它；
# 新 companion 在下次重启加载新库后由 service 清理。
kl_migrate_home() {
  if [ ! -d "$KL_HOME" ]; then
    mkdir -p "$KL_HOME" 2>/dev/null || return 1
    chmod 700 "$KL_HOME" 2>/dev/null
  fi
  if [ -f "$KL_OLD_IDENTITY" ]; then
    [ -f "$KL_IDENTITY" ] || cp -f "$KL_OLD_IDENTITY" "$KL_IDENTITY"
    chown root:root "$KL_IDENTITY" 2>/dev/null
    chmod 600 "$KL_IDENTITY"
  fi
  if [ -f "$KL_OLD_IDENTITY.bak" ]; then
    [ -f "$KL_IDENTITY.bak" ] || mv "$KL_OLD_IDENTITY.bak" "$KL_IDENTITY.bak"
    rm -f "$KL_OLD_IDENTITY.bak"
    chmod 600 "$KL_IDENTITY.bak" 2>/dev/null
  fi
  kl_move_old "$KL_OLD_KEYBOX" "$KL_NEWKEY"
  if [ -d "$KL_OLD_POOL" ]; then
    mkdir -p "$KL_POOL"
    for f in "$KL_OLD_POOL"/*; do
      [ -e "$f" ] || continue
      b=${f##*/}
      [ -e "$KL_POOL/$b" ] || cp -a "$f" "$KL_POOL/$b"
    done
    rm -rf "$KL_OLD_POOL"
  fi
  kl_move_old "$KL_OLD_TARGETS" "$KL_TARGET_LIST"
  kl_move_old "$KL_OLD_EVER" "$KL_EVER"
  kl_move_old "$KL_OLD_INSTALLED" "$KL_INSTALLED_LAST"
  kl_move_old "$KL_OLD_AUTOSYNC" "$KL_AUTOSYNC_OFF"
  kl_move_old "$KL_OLD_PROPS_OFF" "$KL_PROPS_OFF"
  if [ -d "$KL_OLD_BACKUPS" ]; then
    mkdir -p "$KL_BACKUPS"
    for d in "$KL_OLD_BACKUPS"/*; do
      [ -d "$d" ] || continue
      b=${d##*/}
      [ -e "$KL_BACKUPS/$b" ] || cp -a "$d" "$KL_BACKUPS/$b"
    done
    rm -rf "$KL_OLD_BACKUPS"
  fi
  if [ -f "$KL_OLD_LOG" ]; then
    if [ -f "$KL_LOG" ]; then cat "$KL_OLD_LOG" >>"$KL_LOG"; else mv "$KL_OLD_LOG" "$KL_LOG"; fi
    rm -f "$KL_OLD_LOG"
  fi
  kl_move_old "$KL_OLD_ENV_CACHE" "$KL_ENV_CACHE"
  # 这是本轮测试留下的现场快照；正式备份在 backups/ 里。
  rm -rf "$KL_OLD_PRESERVE"
  chmod 700 "$KL_HOME" 2>/dev/null
  chmod 600 "$KL_IDENTITY" "$KL_NEWKEY" "$KL_TARGET_LIST" "$KL_EVER" \
    "$KL_INSTALLED_LAST" "$KL_AUTOSYNC_OFF" "$KL_PROPS_OFF" "$KL_LOG" \
    "$KL_ENV_CACHE" 2>/dev/null
  chmod 700 "$KL_POOL" "$KL_BACKUPS" 2>/dev/null
  return 0
}

ensure_seed() {
  if [ -f "$KL_SEED" ] && [ "$(wc -c <"$KL_SEED" 2>/dev/null)" -ge 32 ]; then
    return 0
  fi
  umask 077
  dd if=/dev/urandom of="$KL_SEED" bs=32 count=1 2>/dev/null || return 1
  chown keystore:keystore "$KL_SEED" 2>/dev/null
  chmod 600 "$KL_SEED"
  chcon u:object_r:keystore_data_file:s0 "$KL_SEED" 2>/dev/null
  return 0
}

# Same derivation as keylens-km: sha256(seed || label).
kl_derive() {
  { cat "$KL_SEED"; printf '%s' "$1"; } | sha256sum | cut -d' ' -f1
}

# 开机派生一次，WebUI 的 status 直接读文件，避免每条命令再跑三次 sha256sum。
kl_boot_cache_write() {
  [ -f "$KL_SEED" ] || return 1
  {
    printf 'boothash=%s\n' "$(kl_derive boothash)"
    printf 'bootkey=%s\n' "$(kl_derive bootkey)"
    printf 'seedbytes=%s\n' "$(wc -c <"$KL_SEED")"
  } >"$KL_HOME/boot.cache"
  chmod 600 "$KL_HOME/boot.cache" 2>/dev/null
  chown root:root "$KL_HOME/boot.cache" 2>/dev/null
}

# Publish a complete keybox inode so the watcher never reads a partial copy.
kl_write_keybox() (
  kl_key_tmp=$(mktemp "${KL_KEYBOX}.new.XXXXXX") || exit 1
  trap 'rm -f "$kl_key_tmp"' 0 1 2 15
  cp -f "$1" "$kl_key_tmp" || exit 1
  chown keystore:keystore "$kl_key_tmp" 2>/dev/null
  chmod 600 "$kl_key_tmp" || exit 1
  chcon u:object_r:keystore_data_file:s0 "$kl_key_tmp" 2>/dev/null
  mv -f "$kl_key_tmp" "$KL_KEYBOX"
)

# Persist only a selection that the hook has accepted.
kl_keybox_remember() (
  case "$1" in ''|*/*|*..*) exit 1 ;; esac
  kl_selection_tmp=$(mktemp "$KL_POOL/.selected.XXXXXX") || exit 1
  trap 'rm -f "$kl_selection_tmp"' 0 1 2 15
  printf '%s\n' "$1" >"$kl_selection_tmp" || exit 1
  chmod 600 "$kl_selection_tmp" || exit 1
  mv -f "$kl_selection_tmp" "$KL_POOL/selected"
)

# Honor a usable explicit selection, otherwise pick the farthest notAfter
# (manifest is maintained by
# tools/install-keybox.cjs; each line is: sha <tab> not_after_ms <tab> file).
select_keybox() {
  manifest=$KL_POOL/manifest.tsv
  KL_SELECTED=
  KL_SELECTED_AFTER=0
  [ -f "$manifest" ] || return 0
  tab=$(printf '\t')
  best=
  best_after=0
  preferred=$(cat "$KL_POOL/selected" 2>/dev/null)
  now_s=$(date +%s)
  while IFS="$tab" read -r sha after file; do
    case "$file" in ''|*/*|*..*) continue ;; esac
    case "$after" in ''|*[!0-9]*) continue ;; esac
    [ -f "$KL_POOL/$file" ] || continue
    if [ "$file" = "$preferred" ] &&
       awk -v a="$after" -v n="$now_s" 'BEGIN { exit !(a / 1000 > n) }'; then
      best_after=$after
      best=$KL_POOL/$file
      break
    fi
    if awk -v a="$after" -v b="$best_after" 'BEGIN { exit !(a > b) }'; then
      best_after=$after
      best=$KL_POOL/$file
    fi
  done <"$manifest"
  if [ -n "$best" ]; then
    KL_SELECTED=$best
    KL_SELECTED_AFTER=$best_after
    if ! cmp -s "$best" "$KL_KEYBOX"; then
      kl_write_keybox "$best" || return 1
      echo "keybox selected from pool: $(basename "$best")"
    fi
  fi
  now_s=$(date +%s)
  if awk -v a="$best_after" -v n="$now_s" 'BEGIN { exit !(a > 0 && a / 1000 < n) }'; then
    echo "warning: selected keybox is expired ($best_after)"
  elif awk -v a="$best_after" -v n="$now_s" 'BEGIN { exit !(a > 0 && a / 1000 < n + 259200) }'; then
    echo "warning: selected keybox expires soon ($best_after)"
  fi
}

# A usable pool entry is authoritative; a hand-dropped KL_NEWKEY is only a
# fallback when the pool has no usable entry (empty or expired).  Without this,
# an old staged keybox could overwrite a newer pool entry at every boot.
apply_keybox_selection() {
  select_keybox || return 1
  KL_POOL_OK=0
  if [ -n "${KL_SELECTED:-}" ]; then
    now_s=$(date +%s)
    if awk -v a="$KL_SELECTED_AFTER" -v n="$now_s" 'BEGIN { exit !(a > 0 && a / 1000 >= n) }'; then
      KL_POOL_OK=1
    fi
  fi
  if [ -f "$KL_NEWKEY" ] && ! cmp -s "$KL_NEWKEY" "$KL_KEYBOX"; then
    if [ "$KL_POOL_OK" -eq 1 ]; then
      echo "note: ignoring $KL_NEWKEY (pool selection is current)"
    else
      kl_write_keybox "$KL_NEWKEY" || return 1
      echo "keybox updated from $KL_NEWKEY"
    fi
  fi
  return 0
}

# 目标名单：$KL_TARGET_LIST 是包名真源，.kl-target-uids 是它按当前
# 安装状态解析出来的 UID 快照（后端只认 UID）。首次安装从旧 UID 快照反推包名，
# 再并入默认的谷歌三件套，避免升级时把用户已有的条目丢掉。
kl_seed_target_list() {
  [ -f "$KL_TARGET_LIST" ] && return 0
  tmp=$KL_TARGET_LIST.new
  pm list packages -U 2>/dev/null | tr -d '\r' | awk -v fixed="$KL_FIXED_TARGETS" -v uids="$KL_TARGETS" '
    BEGIN {
      n = split(fixed, a, " "); for (i = 1; i <= n; i++) want[a[i]] = 1
      if (uids != "") { while ((getline u < uids) > 0) { gsub(/[^0-9]/, "", u); if (u != "") old[u] = 1 } }
    }
    {
      pkg = $1; sub("^package:", "", pkg); uid = $2; sub("^uid:", "", uid)
      if ((pkg in want) || (uid in old)) print pkg
    }
  ' | sort -u >"$tmp"
  if [ ! -s "$tmp" ]; then
    rm -f "$tmp"
    return 1
  fi
  mv "$tmp" "$KL_TARGET_LIST"
  chown root:root "$KL_TARGET_LIST" 2>/dev/null
  chmod 600 "$KL_TARGET_LIST"
  return 0
}

# 把包名真源解析成 UID 快照。pm 没就绪/一个都没解析出来时保留旧快照（rc 1），
# 免得开机早期把一份空名单写给 keystore2。
kl_resolve_target_uids() {
  out=${1:-$KL_TARGETS}
  [ -f "$KL_TARGET_LIST" ] || return 1
  tmp=$out.new
  pm list packages -U 2>/dev/null | tr -d '\r' | awk -v list="$KL_TARGET_LIST" '
    BEGIN { while ((getline p < list) > 0) { sub(/\r$/, "", p); if (p != "") want[p] = 1 } }
    {
      pkg = $1; sub("^package:", "", pkg); uid = $2; sub("^uid:", "", uid)
      if ((pkg in want) && uid != "" && !seen[uid]++) print uid
    }
  ' | sort -n >"$tmp"
  if [ ! -s "$tmp" ]; then
    rm -f "$tmp"
    return 1
  fi
  { echo 0; cat "$tmp"; } | sort -n -u >"$tmp.2"
  mv "$tmp.2" "$tmp"
  # 先把临时文件修成 keystore 属主，再 mv 发布。hook 监听 keystore 目录的
  # IN_MOVED_TO，mv 那一刻文件必须已是 keystore:keystore 600，keystore2(uid1017)
  # 才读得到。反过来「先 mv 后 chown」会让 hook 在 root:root 窗口里重载→读不到
  # →退回 {0,2000}，而随后的 chown 只发 IN_ATTRIB（不被监听）⇒ hook 永久卡在
  # fallback，所有 app 出证落回真实 TEE（2026-11-17 三红根因）。
  chown keystore:keystore "$tmp" 2>/dev/null
  chmod 600 "$tmp"
  chcon u:object_r:keystore_data_file:s0 "$tmp" 2>/dev/null
  rc=0
  if [ -f "$out" ] && cmp -s "$tmp" "$out"; then
    rc=2
  fi
  # 内容相同也 mv：触发一次干净重载，自愈任何已卡在 fallback 的 hook。
  mv "$tmp" "$out"
  return "$rc"
}

kl_ever_init() {
  [ -f "$KL_EVER" ] && return 0
  [ -f "$KL_TARGET_LIST" ] || return 1
  cp -f "$KL_TARGET_LIST" "$KL_EVER" || return 1
  chown root:root "$KL_EVER" 2>/dev/null
  chmod 600 "$KL_EVER"
  return 0
}

kl_autosync_disabled() {
  [ -f "$KL_AUTOSYNC_OFF" ]
}

# 自动纳入新装的第三方应用；卸载时从目标名单移出，但保留在 ever（所以「移出过」
# 还找得回来）。手动从名单里移出的已装应用在 installed-last 里，不会被再加回来。
# 系统包不在这里增删；固定目标由 kl_seed_target_list 负责。
kl_autosync_targets() {
  kl_autosync_disabled && return 0
  td=$KL_TMPDIR/keylens-autosync.$$
  mkdir -p "$td" 2>/dev/null || return 1
  inst=$td/installed
  pm list packages -3 2>/dev/null | sed 's/^package://' | tr -d '\r' | sort -u >"$inst"
  if [ ! -s "$inst" ]; then
    rm -rf "$td"
    return 1
  fi
  [ -f "$KL_TARGET_LIST" ] || : >"$KL_TARGET_LIST"
  if [ -f "$KL_INSTALLED_LAST" ]; then
    grep -vxF -f "$inst" "$KL_INSTALLED_LAST" >"$td/gone" 2>/dev/null || : >"$td/gone"
    grep -vxF -f "$KL_INSTALLED_LAST" "$inst" >"$td/new" 2>/dev/null || : >"$td/new"
  else
    : >"$td/gone"
    cp "$inst" "$td/new"
  fi
  if [ -s "$td/gone" ]; then
    grep -vxF -f "$td/gone" "$KL_TARGET_LIST" >"$td/list.new" 2>/dev/null || : >"$td/list.new"
    mv "$td/list.new" "$KL_TARGET_LIST"
  fi
  if [ -s "$td/new" ]; then
    while IFS= read -r pkg; do
      [ -n "$pkg" ] || continue
      grep -qxF "$pkg" "$KL_TARGET_LIST" 2>/dev/null || printf '%s\n' "$pkg" >>"$KL_TARGET_LIST"
      if [ -f "$KL_EVER" ] && ! grep -qxF "$pkg" "$KL_EVER" 2>/dev/null; then
        printf '%s\n' "$pkg" >>"$KL_EVER"
      fi
    done <"$td/new"
  fi
  sort -u "$KL_TARGET_LIST" >"$td/list.sorted"
  mv "$td/list.sorted" "$KL_TARGET_LIST"
  chown root:root "$KL_TARGET_LIST" 2>/dev/null
  chmod 600 "$KL_TARGET_LIST"
  cp -f "$inst" "$KL_INSTALLED_LAST"
  chown root:root "$KL_INSTALLED_LAST" 2>/dev/null
  chmod 600 "$KL_INSTALLED_LAST"
  rm -rf "$td"
  return 0
}

# 名单同步的唯一入口：service、原生 watcher、WebUI 都走这里，
# 免得三处各写一套顺序。返回 kl_resolve_target_uids 的 0/1/2。
kl_refresh_targets() {
  kl_seed_target_list
  kl_ever_init
  kl_autosync_targets
  rc=0
  kl_resolve_target_uids "$KL_TARGETS" || rc=$?
  return "$rc"
}

kl_props_disabled() {
  [ -f "$KL_PROPS_OFF" ]
}

# 期望的属性表（name<TAB>value）。bootkey/boothash 从每机 seed 派生，跟软件 TA
# 写进证词里的值同源；界面的属性页和 props-apply 都读这一份，避免两处各写一套。
kl_props_expected() {
  bootkey=
  boothash=
  if [ -f "$KL_HOME/boot.cache" ]; then
    while IFS='=' read -r k v; do
      [ "$k" = bootkey ] && bootkey=$v
      [ "$k" = boothash ] && boothash=$v
    done <"$KL_HOME/boot.cache"
  fi
  [ -n "$bootkey" ] || bootkey=$(kl_derive bootkey)
  [ -n "$boothash" ] || boothash=$(kl_derive boothash)
  printf '%s\t%s\n' \
    ro.boot.vbmeta.digest "$boothash" \
    ro.boot.vbmeta.public_key_digest "$bootkey" \
    ro.boot.vbmeta.device_state locked \
    ro.boot.flash.locked 1 \
    ro.secureboot.lockstate locked \
    ro.boot.verifiedbootstate green \
    ro.boot.veritymode enforcing \
    ro.boot.selinux enforcing \
    vendor.boot.verifiedbootstate green \
    vendor.boot.vbmeta.device_state locked \
    sys.oem_unlock_allowed 0 \
    ro.adb.secure 1 \
    ro.debuggable 0 \
    ro.force.debuggable 0 \
    ro.secure 1
}

kl_apply_props() {
  rp=/data/adb/ksu/bin/resetprop
  [ -x "$rp" ] || rp=resetprop
  kl_props_expected | while IFS="$(printf '\t')" read -r name want; do
    [ -n "$name" ] || continue
    "$rp" -n "$name" "$want"
  done
  for p in $($rp | grep -oE 'ro.*\.build\.tags'); do "$rp" -n "$p" release-keys; done
  for p in $($rp | grep -oE 'ro.*\.build\.type'); do "$rp" -n "$p" user; done
}

kl_identity_get() {
  [ -f "$KL_IDENTITY" ] || return 0
  grep -E "^$1=" "$KL_IDENTITY" 2>/dev/null | head -n1 | cut -d= -f2-
}

kl_write_hal_info() {
  [ -f "$KL_IDENTITY" ] || return 0
  sp=$(kl_identity_get SECURITY_PATCH)
  osv=$(kl_identity_get OS_VERSION)
  osp=$(kl_identity_get OS_PATCH)
  vp=$(kl_identity_get VENDOR_PATCH)
  bp=$(kl_identity_get BOOT_PATCH)
  [ -n "$osv" ] || osv=170000
  [ -n "$osp" ] || osp=$(printf '%s' "$sp" | tr -d '-' | cut -c1-6)
  [ -n "$vp" ] || vp=$(printf '%s' "$sp" | tr -d '-' | cut -c1-8)
  [ -n "$bp" ] || bp=$vp
  av=$(kl_attest_version_from "$(kl_keymint_vintf_file)")
  {
    echo "os_version=$osv"
    echo "os_patch=$osp"
    echo "vendor_patch=$vp"
    echo "boot_patch=$bp"
    echo "attest_version=$av"
  } >"$KL_HAL"
  chown keystore:keystore "$KL_HAL" 2>/dev/null
  chmod 600 "$KL_HAL"
  chcon u:object_r:keystore_data_file:s0 "$KL_HAL" 2>/dev/null
  kl_attest_ids_rows "$KL_IDENTITY" /proc/bootconfig >"$KL_IDS" 2>/dev/null
  chown keystore:keystore "$KL_IDS" 2>/dev/null
  chmod 600 "$KL_IDS" 2>/dev/null
  chcon u:object_r:keystore_data_file:s0 "$KL_IDS" 2>/dev/null
}

# 设备声明的 KeyMint HAL 版本（AIDL 大版本号）；找不到就沿用 v2。
kl_attest_version_from() {
  v=
  if [ -f "$1" ]; then
    v=$(awk '
      /<name>[[:space:]]*android\.hardware\.security\.keymint[[:space:]]*<\/name>/ { ink = 1; next }
      ink && /<version>/ {
        line = $0
        sub(/.*<version>[[:space:]]*/, "", line)
        sub(/[[:space:]]*<.*/, "", line)
        sub(/\..*/, "", line)
        print line
        exit
      }
    ' "$1")
  fi
  case "$v" in
    1|2|3|4|5) echo $((v * 100)) ;;
    *) echo 200 ;;
  esac
}

kl_keymint_vintf_file() {
  for f in /vendor/etc/vintf/manifest/*keymint*.xml \
           /odm/etc/vintf/manifest/*keymint*.xml \
           /vendor/etc/vintf/manifest.xml \
           /system/etc/vintf/manifest.xml; do
    [ -f "$f" ] || continue
    if grep -q 'android.hardware.security.keymint' "$f" 2>/dev/null; then
      printf '%s\n' "$f"
      return 0
    fi
  done
  return 0
}

kl_bootconfig_value() {
  [ -f "$1" ] || return 0
  awk -v want="$2" '
    {
      key = $0
      sub(/[[:space:]]*=.*/, "", key)
      if (key != want) next
      n = split($0, a, "\"")
      if (n >= 2) print a[2]
      exit
    }
  ' "$1" 2>/dev/null
}

# 证词里的设备标识：品牌/机型跟随身份（和 zygisk 伪装的 ro.product.* 同源），
# 序列号/IMEI 用真机值。空的字段不写；TA 对没写入的字段保持"回显请求值"。
kl_attest_ids_rows() {
  idf=$1
  bc=${2:-/proc/bootconfig}
  [ -f "$idf" ] || return 0
  fp=$(grep '^FINGERPRINT=' "$idf" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '\r\n')
  brand= product= device=
  if [ -n "$fp" ]; then
    brand=${fp%%/*}
    rest=${fp#*/}
    product=${rest%%/*}
    rest=${rest#*/}
    device=${rest%%:*}
  fi
  b=$(grep '^BRAND=' "$idf" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '\r\n')
  if [ -n "$b" ]; then brand=$b; fi
  p=$(grep '^PRODUCT=' "$idf" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '\r\n')
  if [ -n "$p" ]; then product=$p; fi
  d=$(grep '^DEVICE=' "$idf" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '\r\n')
  if [ -n "$d" ]; then device=$d; fi
  mfr=$(grep '^MANUFACTURER=' "$idf" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '\r\n')
  model=$(grep '^MODEL=' "$idf" 2>/dev/null | head -n1 | cut -d= -f2- | tr -d '\r\n')
  serial=$(kl_bootconfig_value "$bc" androidboot.serialno | tr -d '\r\n')
  if [ -z "$serial" ]; then serial=$(getprop ro.serialno 2>/dev/null | tr -d '\r\n'); fi
  imei=$(kl_bootconfig_value "$bc" oembootloader.imei | tr -d '\r\n')
  imei2=$(kl_bootconfig_value "$bc" oembootloader.imei2 | tr -d '\r\n')
  meid=$(kl_bootconfig_value "$bc" oembootloader.meid | tr -d '\r\n')
  emit() { if [ -n "$2" ]; then printf '%s=%s\n' "$1" "$2"; fi; }
  emit brand "$brand"
  emit device "$device"
  emit product "$product"
  emit manufacturer "$mfr"
  emit model "$model"
  emit serial "$serial"
  emit imei "$imei"
  emit imei2 "$imei2"
  emit meid "$meid"
  return 0
}
