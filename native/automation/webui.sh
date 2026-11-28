#!/system/bin/sh
# KeyLens WebUI command layer (v4 self-hosted backend).
# Output is key=value or TSV; the UI in webroot/index.html is the only consumer.
# env/apps/icons/log are delegated to the bundled core binary (the predecessor's
# generic read layer) so labels/icons work on managers without ksu.pm.

MODDIR=${0%/*}
PATH="/data/adb/ksu/bin:/data/adb/magisk:/system/bin:/system/xbin:$PATH"
export PATH
umask 077
. "$MODDIR/common.sh"
[ "${1:-}" = contract ] || kl_migrate_home

CORE="$MODDIR/bin/keylens-core"
core_run() {
  KEYLENS_MODDIR="$MODDIR" KEYLENS_LOG="$KL_LOG" KL_ENV_CACHE="$KL_ENV_CACHE" "$CORE" "$@"
}
LIST=$KL_TARGET_LIST
EVER=$KL_EVER
TARGETS=$KL_TARGETS
IDENTITY=$KL_IDENTITY
ACTIVEKEY=$KL_KEYBOX
POOL=$KL_POOL
STATUS=$KL_STATUS
MODLIB="$MODDIR/lib/libkeylens.so"
LIB=/data/misc/keystore/.kl-keylens.so

T=
prepare_tmp() {
  [ -z "$T" ] || return 0
  T=$(mktemp -d /data/local/tmp/keylens-webui.XXXXXX) || return 1
  trap 'rm -rf "$T"' 0
  trap 'exit 1' 1 2 15
}

kv() { printf '%s=%s\n' "$1" "$2"; }
b64d() { printf '%s' "$1" | base64 -d 2>/dev/null; }
mod_version() {
  [ -f "$MODDIR/module.prop" ] || return 0
  while IFS='=' read -r k v; do
    if [ "$k" = version ]; then printf '%s' "$v"; return 0; fi
  done <"$MODDIR/module.prop"
}
count_file() { [ -f "$1" ] && grep -c . "$1" 2>/dev/null || echo 0; }
mtime_of() { [ -e "$1" ] && date -r "$1" +%s 2>/dev/null || echo 0; }
pkg_uid() {
  if [ -r /data/system/packages.list ]; then
    awk -v p="$1" '$1 == p { print $2; exit }' /data/system/packages.list
    return
  fi
  pm list packages -U 2>/dev/null | tr -d '\r' |
    awk -v p="package:$1" '$1 == p { sub("uid:", "", $2); print $2; exit }'
}
pm_map() {
  prepare_tmp || return 1
  if [ -r /data/system/packages.list ]; then
    awk '{ print $1 "\t" $2 }' /data/system/packages.list >"$T/pm.map"
    return
  fi
  pm list packages -U 2>/dev/null | tr -d '\r' |
    awk '{ pkg=$1; sub("^package:", "", pkg); uid=$2; sub("^uid:", "", uid); if (pkg != "" && uid != "") print pkg "\t" uid }' >"$T/pm.map"
}
sha_of() { [ -f "$1" ] || return 0; h=$(sha256sum "$1" 2>/dev/null) || return 0; printf '%s' "${h%% *}"; }

target_add() {
  pkg=$1
  case "$pkg" in ''|*[!A-Za-z0-9._-]*) return 1 ;; esac
  [ -f "$LIST" ] || : >"$LIST"
  grep -qxF "$pkg" "$LIST" 2>/dev/null && return 2
  printf '%s\n' "$pkg" >>"$LIST"
  sort -u "$LIST" >"$T/list.sorted"
  mv "$T/list.sorted" "$LIST"
  chown root:root "$LIST" 2>/dev/null
  chmod 600 "$LIST"
  [ -f "$EVER" ] && ! grep -qxF "$pkg" "$EVER" 2>/dev/null && printf '%s\n' "$pkg" >>"$EVER"
  return 0
}

target_del() {
  pkg=$1
  [ -f "$LIST" ] || return 1
  grep -qxF "$pkg" "$LIST" 2>/dev/null || return 2
  grep -vxF "$pkg" "$LIST" >"$T/list.new" 2>/dev/null
  mv "$T/list.new" "$LIST"
  chown root:root "$LIST" 2>/dev/null
  chmod 600 "$LIST"
  return 0
}

lib_state() {
  [ -f "$MODLIB" ] || { echo missing; return; }
  [ -f "$LIB" ] || { echo missing; return; }
  if cmp -s "$MODLIB" "$LIB"; then echo match; else echo stale; fi
}

# 开机属性是否一致：boot 派生值读开机缓存，getprop 只拉一次。
boot_props_ok() {
  bh=
  if [ -f "$KL_HOME/boot.cache" ]; then
    while IFS='=' read -r k v; do
      [ "$k" = boothash ] && bh=$v
    done <"$KL_HOME/boot.cache"
  fi
  [ -n "$bh" ] || bh=$(kl_derive boothash)
  votes=
  prop_manufacturer= prop_soc= prop_model=
  dump=$(getprop 2>/dev/null)
  while IFS= read -r line; do
    case "$line" in
      "[ro.boot.vbmeta.digest]: "*) v=${line#*]: [}; votes="$votes digest:${v%]}" ;;
      "[ro.boot.verifiedbootstate]: "*) v=${line#*]: [}; votes="$votes boot:${v%]}" ;;
      "[ro.boot.flash.locked]: "*) v=${line#*]: [}; votes="$votes locked:${v%]}" ;;
      "[ro.product.manufacturer]: "*) v=${line#*]: [}; prop_manufacturer=${v%]} ;;
      "[ro.soc.model]: "*) v=${line#*]: [}; prop_soc=${v%]} ;;
      "[ro.product.model]: "*) v=${line#*]: [}; prop_model=${v%]} ;;
    esac
  done <<EOF
$dump
EOF
  pok=1
  case " $votes " in *" digest:$bh "*) ;; *) pok=0 ;; esac
  case " $votes " in *" boot:green "*) ;; *) pok=0 ;; esac
  case " $votes " in *" locked:1 "*) ;; *) pok=0 ;; esac
}

status_line() {
  pid=$(pidof keystore2)
  injected=0
  [ -n "$pid" ] && grep -q kl-keylens "/proc/$pid/maps" 2>/dev/null && injected=1
  ls=missing
  if [ -f "$MODLIB" ] && [ -f "$LIB" ]; then
    if cmp -s "$MODLIB" "$LIB"; then ls=match; else ls=stale; fi
  fi
  not_after=
  if [ -f "$STATUS" ]; then
    while IFS='=' read -r k v; do
      [ "$k" = not_after ] && not_after=$v
    done <"$STATUS"
  fi
  days=
  if [ -n "$not_after" ]; then
    case ${#not_after} in 13) sec=${not_after%???} ;; *) sec=$not_after ;; esac
    days=$(((sec - $(date +%s)) / 86400))
  fi
  wpid=
  [ -f "$KL_PID" ] && read -r wpid <"$KL_PID" 2>/dev/null
  wd=down
  [ -n "$wpid" ] && kill -0 "$wpid" 2>/dev/null && wd=alive
  masking=on
  kl_props_disabled && masking=off
  boot_props_ok
  entries=0
  if [ -f "$LIST" ]; then
    while IFS= read -r src; do
      [ -n "$src" ] && entries=$((entries + 1))
    done <"$LIST"
  fi
  modver=
  if [ -f "$MODDIR/module.prop" ]; then
    while IFS='=' read -r k v; do
      [ "$k" = version ] && modver=$v
    done <"$MODDIR/module.prop"
  fi
  seed_bytes=0
  if [ -f "$KL_HOME/boot.cache" ]; then
    while IFS='=' read -r k v; do
      [ "$k" = seedbytes ] && seed_bytes=$v
    done <"$KL_HOME/boot.cache"
  fi
  if [ "$seed_bytes" -eq 0 ] && [ -f "$KL_SEED" ]; then seed_bytes=$(wc -c <"$KL_SEED"); fi
  state=ok
  if [ -z "$pid" ] || [ "$injected" -eq 0 ] || [ ! -f "$ACTIVEKEY" ] || [ ! -f "$KL_SEED" ]; then state=bad
  elif [ "$ls" != match ] || [ "$wd" != alive ] || { [ "$masking" = on ] && [ "$pok" -eq 0 ]; }; then state=warn
  elif [ -n "$days" ] && [ "$days" -le 7 ]; then state=warn
  fi
  kv state "$state"
  kv backend keylens
  kv backend_name "KeyMint"
  kv mod_id keylens
  kv mod_version "$modver"
  kv target_file "$LIST"
  kv target_exists 1
  kv target_entries "$entries"
  kv keybox_file "$ACTIVEKEY"
  kv keybox_exists "$([ -f "$ACTIVEKEY" ] && echo 1 || echo 0)"
  kv keybox_not_after "$not_after"
  kv keybox_days "$days"
  kv keystore_pid "$pid"
  kv injected "$injected"
  kv lib_state "$ls"
  kv seed_bytes "$seed_bytes"
  kv watchdog "$wd"
  kv daemon_alive "$([ "$wd" = alive ] && echo 1 || echo 0)"
  pif=absent
  [ -d /data/adb/modules/playintegrityfix ] || [ -d /data/adb/modules_update/playintegrityfix ] && pif=present
  kv pif "$pif"
  kv props_masking "$masking"
  autosync=on
  kl_autosync_disabled && autosync=off
  kv autosync "$autosync"
  kv props_ok "$pok"
  kv log_file "$KL_LOG"
  kv description "KeyLens · $([ "$injected" -eq 1 ] && echo 已注入 || echo 未注入) · keybox ${days:-?} 天"
}

backend_info() {
  not_after=$(grep '^not_after=' "$STATUS" 2>/dev/null | cut -d= -f2)
  days=
  if [ -n "$not_after" ]; then
    case ${#not_after} in 13) sec=${not_after%???} ;; *) sec=$not_after ;; esac
    days=$(( (sec - $(date +%s)) / 86400 ))
  fi
  kv backend keylens
  kv backend_name "KeyMint"
  kv module_dir "$MODDIR"
  kv module_version "$(mod_version)"
  kv target_file "$LIST"
  kv target_entries "$(count_file "$LIST")"
  kv keybox_file "$ACTIVEKEY"
  kv keybox_exists "$([ -f "$ACTIVEKEY" ] && echo 1 || echo 0)"
  kv keybox_bytes "$([ -f "$ACTIVEKEY" ] && wc -c <"$ACTIVEKEY" || echo 0)"
  kv keybox_mtime "$(mtime_of "$ACTIVEKEY")"
  kv keybox_hash_algo sha256
  kv keybox_hash "$(sha_of "$ACTIVEKEY")"
  kv keybox_not_after "$not_after"
  kv keybox_days "$days"
}

props_rows() {
  prepare_tmp || return 1
  kl_props_expected >"$T/want"
  printf 'ro.build.type\tuser\nro.build.tags\trelease-keys\n' >>"$T/want"
  getprop >"$T/cur" 2>/dev/null
  awk -F'\t' '
    NR==FNR {
      line=$0; if (substr(line,1,1)!="[") next;
      p=index(line, "]: ["); if (!p) next;
      name=substr(line,2,p-2); val=substr(line,p+4); sub(/\]$/,"",val);
      cur[name]=val; next
    }
    {
      name=$1; want=$2; c=cur[name];
      st=(c==""?"missing":(c==want?"ok":"diff"));
      print name "\t" c "\t" want "\t" st
    }
  ' "$T/cur" "$T/want"
}

doctor_rows() {
  prepare_tmp || return 1
  rows=$T/doctor.tsv
  : >"$rows"
  add() { printf '%s\t%s\t%s\t%s\n' "$2" "$1" "$3" "$4" >>"$rows"; }

  if [ "$(id -u)" = 0 ]; then add ok 权限 "以 root 运行" ""; else add bad 权限 "当前不是 root" "从管理器打开 WebUI"; fi
  idv= modver=
  if [ -f "$MODDIR/module.prop" ]; then
    while IFS='=' read -r k v; do
      [ "$k" = id ] && idv=$v
      [ "$k" = version ] && modver=$v
    done <"$MODDIR/module.prop"
  fi
  if [ "$idv" = keylens ]; then add ok 模块身份 "id=keylens · $modver" ""; else add bad 模块身份 "id=${idv:-读不到}" "重装 KeyLens 模块"; fi
  sb=0
  if [ -f "$KL_HOME/boot.cache" ]; then
    while IFS='=' read -r k v; do [ "$k" = seedbytes ] && sb=$v; done <"$KL_HOME/boot.cache"
  fi
  if [ "$sb" -eq 0 ] && [ -f "$KL_SEED" ]; then sb=$(wc -c <"$KL_SEED"); fi
  if [ "$sb" -ge 32 ]; then add ok 种子 "$sb 字节" ""; else add bad 种子 "缺失或不足 32 字节" "重装模块或删除 /data/misc/keystore/.kl-seed 后运行 service"; fi
  ls=$(lib_state)
  case "$ls" in
    match) add ok 软件库 "模块库与正在使用的库一致" "" ;;
    stale) add warn 软件库 "当前库与模块库不一致" "重启 keystore2 或重启手机" ;;
    *) add bad 软件库 "库文件缺失" "重装模块" ;;
  esac
  halv= halos= halosp=
  if [ -f "$KL_HAL" ]; then
    while IFS='=' read -r k v; do
      case "$k" in
        attest_version) halv=$v ;;
        os_version) halos=$v ;;
        os_patch) halosp=$v ;;
        vendor_patch) halvp=$v ;;
        boot_patch) halbp=$v ;;
      esac
    done <"$KL_HAL"
  fi
  if [ -n "$halv" ]; then
    patch=$halosp
    if [ "${#patch}" -eq 6 ]; then patch="${patch%??}-${patch#????}"; fi
    tv=
    if [ -f "$STATUS" ]; then tv=$(grep '^attest_version=' "$STATUS" 2>/dev/null | cut -d= -f2); fi
    if [ -n "$tv" ] && [ "$tv" != "$halv" ]; then
      add warn 证词版本 "库 v$((tv / 100)) · 文件 v$((halv / 100))" "重启 keystore2 让新版本生效"
    else
      add ok 证词版本 "v$((halv / 100))${patch:+ · 补丁 $patch}" ""
    fi
  else add warn 证词版本 "未写入" "运行 service 或重启手机"; fi
  idsn=0
  if [ -f "$KL_IDS" ]; then idsn=$(grep -c . "$KL_IDS" 2>/dev/null); fi
  tids=
  if [ -f "$STATUS" ]; then tids=$(grep '^attest_ids=' "$STATUS" 2>/dev/null | cut -d= -f2); fi
  if [ "$idsn" -ge 6 ]; then
    if [ -n "$tids" ] && [ "$tids" -ne "$idsn" ]; then
      add warn 设备标识 "文件 $idsn 项 · TA 读到 $tids 项" "重启 keystore2 让新标识生效"
    elif [ -n "$tids" ]; then add ok 设备标识 "$idsn 项（含序列号）· TA 已读到" ""
    else add ok 设备标识 "$idsn 项（含序列号）" ""; fi
  elif [ "$idsn" -gt 0 ]; then add warn 设备标识 "$idsn 项" "序列号/IMEI 可能读不到"
  else add warn 设备标识 "未写入" "运行 service 或重启手机"; fi
  pid=$(pidof keystore2)
  maps=
  [ -n "$pid" ] && maps=$(grep -E 'kl-keylens|kl-keymint' "/proc/$pid/maps" 2>/dev/null)
  case "$maps" in
    *kl-keylens*) add ok keystore2 "pid=$pid · 已注入" "" ;;
    *) if [ -n "$pid" ]; then add bad keystore2 "pid=$pid · 未注入" "运行 service 或重启手机"
       else add bad keystore2 "进程不在" "检查 keystore2 是否正常"; fi ;;
  esac
  old=""
  [ -d /data/adb/modules/keylens_keymint ] && old="旧模块目录"
  [ -f /data/misc/keystore/.kl-keymint.so ] && old="$old 旧库文件"
  case "$maps" in *kl-keymint*) old="$old 旧注入" ;; esac
  if [ -n "$old" ]; then add warn 旧名残留 "$old" "重启后由 customize/service 清理"; else add ok 旧名残留 "clean" ""; fi
  if [ -f "$ACTIVEKEY" ]; then
    not_after=
    if [ -f "$STATUS" ]; then
      while IFS='=' read -r k v; do [ "$k" = not_after ] && not_after=$v; done <"$STATUS"
    fi
    if [ -n "$not_after" ]; then
      case ${#not_after} in 13) sec=${not_after%???} ;; *) sec=$not_after ;; esac
      days=$(( (sec - $(date +%s)) / 86400 ))
      if [ "$days" -lt 0 ]; then add bad keybox "已过期（$days 天）" "换一份 Google 根 keybox"
      elif [ "$days" -eq 0 ]; then
        hours=$(( (sec - $(date +%s)) / 3600 ))
        [ "$hours" -ge 1 ] || hours="<1"
        add warn keybox "还有 $hours 小时到期" "到期前换 keybox"
      elif [ "$days" -le 7 ]; then add warn keybox "还有 $days 天到期" "到期前换 keybox"
      else add ok keybox "还有 $days 天到期" ""
      fi
    else add warn keybox "有文件但没有状态" "确认 hook 已注入"; fi
  else add bad keybox "文件缺失" "到 keybox 页安装一份"; fi
  st=$MODDIR/bin/keylens-km-selftest
  if [ -x "$st" ] && [ -f "$ACTIVEKEY" ]; then
    so=$("$st" "$ACTIVEKEY" 2>&1)
    certs= linked= groot= root= selftest= idm= idr=
    while IFS='=' read -r k v; do
      case "$k" in
        chain_certs) certs=$v ;;
        chain_linked) linked=$v ;;
        google_root) groot=$v ;;
        root_cn) root=$v ;;
        selftest) selftest=$v ;;
        ids_match) idm=$v ;;
        ids_reject) idr=$v ;;
      esac
    done <<EOF
$so
EOF
    if [ "$selftest" = ok ]; then
      add ok keybox链 "$certs 张 · 根=${root:-?} · 链接完整" ""
    elif [ -n "$linked" ]; then
      add bad keybox链 "$certs 张 · linked=$linked · google=${groot:-?}" "换一份完整链的 Google 根 keybox"
    else
      add bad keybox链 "自检失败" "看 keylens.log 或换 keybox"
    fi
    if [ "$idm" = ok ] && [ "$idr" = ok ]; then
      add ok 标识校验 "匹配的请求通过 · 伪造品牌被拒" ""
    elif [ -n "$idm" ]; then
      add bad 标识校验 "match=${idm:-?} reject=${idr:-?}" "检查 .kl-attest-ids 或重启 keystore2"
    fi
  else
    add warn keybox链 "自检工具缺失" "重装模块"
  fi
  alog=/data/misc/keystore/.kl-attest.log
  if [ -f "$alog" ] && [ -f "$ACTIVEKEY" ]; then
    kcut=$(stat -c %Y "$ACTIVEKEY" 2>/dev/null || echo 0)
    if [ "${kcut:-0}" -gt 0 ]; then
      stale=$(awk -F'\t' -v cut="$kcut" '
        ($4 == "generate" || $4 == "import") {
          if ($1 < cut) old[$2] = 1; else new[$2] = 1
        }
        END { n = 0; for (u in old) if (!(u in new)) n++; print n + 0 }
      ' "$alog" 2>/dev/null)
      if [ "${stale:-0}" -gt 0 ]; then
        add warn 旧链 "$stale 个应用只有换 keybox 前的出证" "旧别名可能仍带旧链；重装该应用或清其数据可重建"
      else add ok 旧链 "没有换 keybox 前的残留" ""; fi
    fi
  fi
  pooln=0
  if [ -f "$POOL/manifest.tsv" ]; then
    while IFS= read -r l; do [ -n "$l" ] && pooln=$((pooln + 1)); done <"$POOL/manifest.tsv"
  fi
  if [ "$pooln" -gt 0 ]; then add ok keybox池 "$pooln 份" ""
  else add warn keybox池 "池子为空" "用 host 工具或本页安装 keybox"; fi
  n=0
  if [ -f "$LIST" ]; then
    while IFS= read -r l; do [ -n "$l" ] && n=$((n + 1)); done <"$LIST"
  fi
  if [ "$n" -gt 0 ]; then
    if grep -qx 'com.google.android.gms' "$LIST" 2>/dev/null; then add ok 目标名单 "$n 个包" ""
    else add warn 目标名单 "GMS 不在名单里" "到目标名单页加入 com.google.android.gms"; fi
  else add warn 目标名单 "名单为空" "到目标名单页加入应用"; fi
  boot_props_ok
  if [ "$pok" -eq 1 ]; then add ok 属性 "vbmeta/boot/locked 一致" ""
  else add warn 属性 "有属性与期望不符" "到属性伪装页立即应用"; fi
  idman= idsp= idmodel=
  if [ -f "$IDENTITY" ]; then
    while IFS='=' read -r k v; do
      case "$k" in
        MANUFACTURER) idman=$v ;;
        SECURITY_PATCH) idsp=$v ;;
        MODEL) idmodel=$v ;;
      esac
    done <"$IDENTITY"
  fi
  if [ -n "$idman" ] && [ -n "$prop_manufacturer" ] && [ "$idman" != "$prop_manufacturer" ]; then
    add warn 身份一致性 "身份 $idmodel / $idman · 真机 $prop_model / $prop_manufacturer ${prop_soc:+· $prop_soc}" "Play 可能不核对，检测方可交叉核对原生字段"
  else add ok 身份一致性 "与真机一致" ""; fi
  if [ -n "$idsp" ]; then
    sps=$(date -d "$idsp" +%s 2>/dev/null || echo 0)
    if [ "$sps" -gt 0 ]; then
      age=$(( ($(date +%s) - sps) / 86400 ))
      if [ "$age" -gt 180 ]; then add warn 补丁时效 "身份补丁 $idsp · 已 $age 天" "换一份更新的身份"
      else add ok 补丁时效 "$idsp · $age 天" ""; fi
    else add ok 补丁时效 "$idsp" ""; fi
  else add warn 补丁时效 "没有 SECURITY_PATCH" "在身份页补齐"; fi
  an=0
  if [ -f /data/misc/keystore/.kl-attest.log ]; then
    while IFS= read -r l; do [ -n "$l" ] && an=$((an + 1)); done </data/misc/keystore/.kl-attest.log
  fi
  add ok 审计 "$an 条出证记录" ""
  wpid=
  [ -f "$KL_PID" ] && read -r wpid <"$KL_PID" 2>/dev/null
  if [ -n "$wpid" ] && kill -0 "$wpid" 2>/dev/null; then add ok watchdog "pid=$wpid" ""
  else add warn watchdog "未运行" "重启手机或运行 service"; fi
  if pidof zygiskd64-keylens >/dev/null 2>&1; then add ok zygisk "keylens 进程在跑" ""
  elif pidof zygiskd64-keylens_keymint >/dev/null 2>&1; then add warn zygisk "还是旧 keylens_keymint 进程" "重启手机"
  else add warn zygisk "未运行" "确认 OnyxZygisk 已启用"
  fi
  add ok 版本 "$modver" ""
  read checks bad warn skip <<EOF
$(awk -F'\t' '{n++; if($2=="bad")b++; else if($2=="warn")w++; else if($2=="skip")s++} END{print n+0, b+0, w+0, s+0}' "$rows")
EOF
  kv checks "$checks"
  kv bad "$bad"
  kv warn "$warn"
  kv skip "$skip"
  cat "$rows"
}

keybox_wait_status() {
  i=0
  while [ "$i" -lt 25 ]; do
    sleep 1
    if [ -s "$STATUS" ]; then
      n=$(grep '^not_after=' "$STATUS" 2>/dev/null | cut -d= -f2)
      [ -n "$n" ] && echo "$n" && return 0
    fi
    i=$((i + 1))
  done
  return 1
}

write_active_key() {
  kl_write_keybox "$1"
}

keybox_save() {
  prepare_tmp || return 1
  src=$T/keybox.new.xml
  b64d "$1" >"$src" 2>/dev/null
  if [ ! -s "$src" ]; then echo "empty keybox" >&2; return 1; fi
  for tag in '<Key' '<PrivateKey' '<CertificateChain'; do
    grep -q "$tag" "$src" || { echo "keybox 缺少 $tag" >&2; return 1; }
  done
  had=0
  if [ -f "$ACTIVEKEY" ]; then
    cp -f "$ACTIVEKEY" "$T/keybox.old.xml" || return 1
    had=1
  fi
  rm -f "$STATUS"
  write_active_key "$src" || { echo "cannot write $ACTIVEKEY" >&2; return 1; }
  not_after=$(keybox_wait_status)
  if [ -z "$not_after" ]; then
    if [ "$had" = 1 ]; then write_active_key "$T/keybox.old.xml" >/dev/null 2>&1; else rm -f "$ACTIVEKEY"; fi
    echo "keybox 未被 hook 接受（结构/证书无效，或 hook 未注入）" >&2
    return 1
  fi
  sha=$(sha_of "$src")
  name=$(printf '%s' "$sha" | cut -c1-16).xml
  mkdir -p "$POOL" || return 1
  cp -f "$src" "$POOL/$name" || return 1
  chown root:root "$POOL/$name" 2>/dev/null
  chmod 600 "$POOL/$name"
  manifest=$POOL/manifest.tsv
  if [ -f "$manifest" ]; then
    awk -F'\t' -v s="$sha" -v f="$name" '!($1==s || $3==f)' "$manifest" >"$T/manifest.new" || return 1
  else : >"$T/manifest.new"; fi
  printf '%s\t%s\t%s\n' "$sha" "$not_after" "$name" >>"$T/manifest.new"
  mv "$T/manifest.new" "$manifest" || return 1
  chown root:root "$manifest" 2>/dev/null
  chmod 600 "$manifest"
  kl_keybox_remember "$name" || { echo "keybox 已启用，但无法保存开机选择" >&2; return 1; }
  kv saved 1
  kv keybox_file "$ACTIVEKEY"
  kv keybox_bytes "$(wc -c <"$src")"
  kv keybox_not_after "$not_after"
}

keybox_use() {
  name=$1
  case "$name" in ''|*/*|*..*) echo "bad name" >&2; return 1 ;; esac
  [ -f "$POOL/$name" ] || { echo "pool entry missing" >&2; return 1; }
  prepare_tmp || return 1
  had=0
  if [ -f "$ACTIVEKEY" ]; then
    cp -f "$ACTIVEKEY" "$T/keybox.old.xml" || return 1
    had=1
  fi
  rm -f "$STATUS"
  write_active_key "$POOL/$name" || return 1
  not_after=$(keybox_wait_status)
  if [ -z "$not_after" ]; then
    if [ "$had" = 1 ]; then write_active_key "$T/keybox.old.xml" >/dev/null 2>&1; else rm -f "$ACTIVEKEY"; fi
    echo "keybox 未被 hook 接受" >&2
    return 1
  fi
  kl_keybox_remember "$name" || { echo "keybox 已启用，但无法保存开机选择" >&2; return 1; }
  kv used 1
  kv file "$name"
  kv keybox_not_after "$not_after"
}

keybox_next() {
  manifest=$POOL/manifest.tsv
  [ -f "$manifest" ] || { echo "池子为空，没有可轮换的 keybox" >&2; return 1; }
  best=
  bestafter=0
  now=$(date +%s)
  while IFS="$(printf '\t')" read -r sha after file; do
    [ -n "$file" ] && [ -f "$POOL/$file" ] || continue
    cmp -s "$POOL/$file" "$ACTIVEKEY" 2>/dev/null && continue
    sec=
    [ -n "$after" ] && { case ${#after} in 13) sec=${after%???} ;; *) sec=$after ;; esac; }
    [ -n "$sec" ] || continue
    [ "$sec" -le "$now" ] && continue
    if [ "$sec" -gt "$bestafter" ]; then best=$file; bestafter=$sec; fi
  done <"$manifest"
  [ -n "$best" ] || { echo "没有未过期的备用 keybox" >&2; return 1; }
  keybox_use "$best"
}

keybox_delete() {
  name=$1
  case "$name" in ''|*/*|*..*) echo "bad name" >&2; return 1 ;; esac
  [ -f "$POOL/$name" ] || { echo "pool entry missing" >&2; return 1; }
  if cmp -s "$POOL/$name" "$ACTIVEKEY" 2>/dev/null; then
    echo "active keybox cannot be deleted" >&2
    return 1
  fi
  prepare_tmp || return 1
  rm -f "$POOL/$name" || return 1
  manifest=$POOL/manifest.tsv
  if [ -f "$manifest" ]; then
    awk -F'\t' -v f="$name" '$3!=f' "$manifest" >"$T/manifest.new"
    mv "$T/manifest.new" "$manifest"
    chown root:root "$manifest" 2>/dev/null
    chmod 600 "$manifest"
  fi
  kv deleted 1
  kv file "$name"
}

identity_save() {
  prepare_tmp || return 1
  b64d "$1" >"$T/identity.in" 2>/dev/null
  [ -s "$T/identity.in" ] || { echo "empty payload" >&2; return 1; }
  allowed="FINGERPRINT MANUFACTURER MODEL SECURITY_PATCH OS_VERSION OS_PATCH VENDOR_PATCH BOOT_PATCH DEVICE_INITIAL_SDK_INT PROP_OVERRIDES spoofBuild spoofProps spoofVendingBuild"
  : >"$T/identity.out"
  : >"$T/identity.keys"
  fields=0
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    key=${line%%=*}
    val=${line#*=}
    case " $allowed " in
      *" $key "*) ;;
      *) echo "unknown identity field: $key" >&2; return 1 ;;
    esac
    case "$val" in
      *[![:print:]]*) echo "control character in $key" >&2; return 1 ;;
    esac
    printf '%s=%s\n' "$key" "$val" >>"$T/identity.out"
    printf '%s\n' "$key" >>"$T/identity.keys"
    fields=$((fields + 1))
  done <"$T/identity.in"
  # 保留旧文件里这次没提交的键（spoofBuild 之类的身份层开关，以及未来新增项）。
  : >"$T/identity.keep"
  if [ -f "$IDENTITY" ]; then
    awk -v keys="$T/identity.keys" '
      BEGIN { while ((getline k < keys) > 0) seen[k] = 1 }
      { split($0, a, "="); if (!(a[1] in seen)) print }
    ' "$IDENTITY" >"$T/identity.keep"
  fi
  cat "$T/identity.keep" "$T/identity.out" >"$T/identity.new"
  fp=$(grep '^FINGERPRINT=' "$T/identity.new" | cut -d= -f2-)
  [ -n "$fp" ] || { echo "FINGERPRINT 不能为空" >&2; return 1; }
  [ -f "$IDENTITY" ] && cp -f "$IDENTITY" "$IDENTITY.bak" 2>/dev/null
  mv "$T/identity.new" "$IDENTITY"
  chown root:root "$IDENTITY" 2>/dev/null
  chmod 600 "$IDENTITY"
  # 当前开机里旧的 Zygisk companion 还读老路径；新库加载后由 service 删掉。
  if [ -f "$KL_OLD_IDENTITY" ]; then
    cp -f "$IDENTITY" "$KL_OLD_IDENTITY"
    chown root:root "$KL_OLD_IDENTITY" 2>/dev/null
    chmod 600 "$KL_OLD_IDENTITY"
  fi
  kl_write_hal_info
  restarted=
  for name in com.google.android.gms.unstable com.android.vending; do
    for x in $(pidof "$name" 2>/dev/null); do
      kill "$x" 2>/dev/null && restarted="$restarted $name"
    done
  done
  kv saved 1
  kv fields "$fields"
  kv restarted "${restarted# }"
}

backup_core() {
  [ -x "$CORE" ] || { echo '备份命令需要当前版本的 keylens-core' >&2; return 1; }
  core_run "$@"
}

backup_restore() {
  result=$(backup_core v4-backup-restore "$1") || return $?
  case "$result" in
    *'refresh_identity=write') kl_write_hal_info ;;
    *'refresh_identity=clear') rm -f "$KL_HAL" "$KL_IDS" ;;
  esac
  if [ -f "$LIST" ]; then
    kl_resolve_target_uids "$TARGETS" >/dev/null 2>&1
  else
    rm -f "$TARGETS"
  fi
  printf '%s\n' "$result"
}


cmd=${1:-}
[ $# -gt 0 ] && shift || true

case "$cmd" in
  contract)
    kv api 1
    kv commands "contract status env targets target-meta apps icons log clear-log props props-apply props-on props-off boot-hash restore-apps remove-apps backend-info identity identity-save attest-log keybox-pool keybox-save keybox-read keybox-use keybox-next keybox-delete autosync-on autosync-off backups backup-create backup-restore backup-delete doctor update-fetch update-install"
    ;;
  env)
    if [ -x "$CORE" ]; then
      KEYLENS_MODDIR="$MODDIR" KEYLENS_LOG="$KL_LOG" KL_ENV_CACHE="$KL_ENV_CACHE" "$CORE" env
    else
      kv resetprop "$(command -v resetprop >/dev/null 2>&1 && echo 1 || echo 0)"
      kv awk "$(command -v awk >/dev/null 2>&1 && echo 1 || echo 0)"
      kv root_user "$(id -u)"
      kv device "$(getprop ro.product.device)"
      kv android "$(getprop ro.build.version.release)"
      kv sdk "$(getprop ro.build.version.sdk)"
      kv build_type "$(getprop ro.build.type)"
      kv sys_dark "$(settings get secure ui_night_mode 2>/dev/null || echo 0)"
    fi
    ;;
  status)
    if [ -x "$CORE" ]; then core_run v4-status || status_line; else status_line; fi
    ;;
  backend-info) backend_info ;;
  targets)
    if [ -x "$CORE" ]; then core_run v4-targets || { [ -f "$LIST" ] && sort -u "$LIST"; }
    else [ -f "$LIST" ] && sort -u "$LIST" || true; fi
    ;;
  target-meta)
    if [ -x "$CORE" ] && [ -r /data/system/packages.list ] && core_run v4-target-meta; then
      :
    elif [ -f "$LIST" ]; then
      if [ -r /data/system/packages.list ]; then
        awk 'FILENAME==ARGV[1]{u[$1]=$2;next}{print $0 "\t" $0 "\tplain\t" u[$0]}' \
          /data/system/packages.list "$LIST"
      else
        pm_map || exit 1
        awk -F'\t' 'FILENAME==ARGV[1]{u[$1]=$2;next}{print $0 "\t" $0 "\tplain\t" u[$0]}' \
          "$T/pm.map" "$LIST"
      fi
    fi
    ;;
  apps|icons|log)
    if [ -x "$CORE" ]; then
      KEYLENS_MODDIR="$MODDIR" KEYLENS_LOG="$KL_LOG" KL_ENV_CACHE="$KL_ENV_CACHE" "$CORE" "$cmd" "$@"
    else
      case "$cmd" in
        apps)
          if [ "${1:-}" = system ]; then
            pm list packages 2>/dev/null | sed 's/^package://' | sort
          elif [ "${1:-}" = launchable ]; then
            cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER 2>/dev/null |
              sed -n 's/.*packageName=\([^ ]*\).*/\1/p' | sort -u
          else
            pm list packages -3 2>/dev/null | sed 's/^package://' | sort
          fi
          ;;
        log)
          if [ -e "$KL_LOG" ]; then
            [ -f "$KL_LOG" ] || { echo '日志路径不是普通文件' >&2; exit 1; }
            tail -n "${1:-60}" "$KL_LOG"
          elif [ -x "$(dirname "$KL_LOG")" ]; then
            prepare_tmp || exit 1
            logcat -d -s KeyLens >"$T/log" && tail -n "${1:-60}" "$T/log"
          else
            echo '无法访问日志目录' >&2
            exit 1
          fi
          ;;
        icons) : ;;
      esac
    fi
    ;;
  update-fetch|update-install)
    if [ -x "$CORE" ]; then
      KEYLENS_MODDIR="$MODDIR" KEYLENS_LOG="$KL_LOG" KL_ENV_CACHE="$KL_ENV_CACHE" "$CORE" "$cmd" "$@"
    else
      echo "更新命令需要包内的 keylens-core" >&2
      exit 2
    fi
    ;;
  clear-log)
    if ! ( : >"$KL_LOG" ); then
      echo '无法清空日志缓冲' >&2
      exit 1
    fi
    kv cleared 1
    ;;
  restore-apps)
    prepare_tmp || exit 1
    n=0
    for pkg in $(printf '%s' "$1" | tr ',' ' '); do
      [ -n "$pkg" ] || continue
      if target_add "$pkg"; then n=$((n + 1)); fi
    done
    kl_ever_init
    kl_resolve_target_uids "$TARGETS" >/dev/null 2>&1
    kv restored "$n"
    ;;
  remove-apps)
    prepare_tmp || exit 1
    n=0
    for pkg in $(printf '%s' "$1" | tr ',' ' '); do
      [ -n "$pkg" ] || continue
      if target_del "$pkg"; then n=$((n + 1)); fi
    done
    kl_resolve_target_uids "$TARGETS" >/dev/null 2>&1
    kv removed "$n"
    ;;
  autosync-on) rm -f "$KL_AUTOSYNC_OFF"; kv autosync on ;;
  autosync-off) : >"$KL_AUTOSYNC_OFF"; chmod 600 "$KL_AUTOSYNC_OFF"; kv autosync off ;;
  props)
    if [ -x "$CORE" ] && grep -q '^boothash=.' "$KL_HOME/boot.cache" 2>/dev/null; then
      core_run v4-props || props_rows
    else
      props_rows
    fi
    ;;
  props-apply)
    prepare_tmp || exit 1
    ensure_seed || { echo "seed missing" >&2; exit 1; }
    kl_apply_props
    props_rows >"$T/props.out"
    applied=$(grep -c . "$T/props.out")
    mismatch=$(awk -F'\t' '$4!="ok"{n++} END{print n+0}' "$T/props.out")
    kv applied "$applied"
    kv mismatch "$mismatch"
    ;;
  props-on) rm -f "$KL_PROPS_OFF"; kv props_masking on ;;
  props-off) : >"$KL_PROPS_OFF"; chmod 600 "$KL_PROPS_OFF"; kv props_masking off ;;
  boot-hash)
    if [ -x "$CORE" ] && [ -s "$KL_HOME/boot.cache" ]; then
      core_run v4-boot-hash || true
    else
      bh=$(kl_derive boothash)
      cur=$(getprop ro.boot.vbmeta.digest)
      st=ok; [ "$cur" = "$bh" ] || st=diff
      kv mode auto
      kv source seed
      kv configured ""
      kv effective "$bh"
      kv current "$cur"
      kv status "$st"
    fi
    ;;
  identity)
    if [ -x "$CORE" ]; then
      core_run v4-identity || true
    else
      keys="FINGERPRINT MANUFACTURER MODEL SECURITY_PATCH OS_VERSION OS_PATCH VENDOR_PATCH BOOT_PATCH DEVICE_INITIAL_SDK_INT PROP_OVERRIDES spoofBuild spoofProps spoofVendingBuild"
      if [ -f "$IDENTITY" ]; then
        awk -F= -v keys="$keys" '
          BEGIN { n=split(keys,k," "); for(i=1;i<=n;i++) want[k[i]]=1 }
          {
            key=$1; gsub(/^[ \t]+|[ \t]+$/,"",key);
            if (key in want) { val=substr($0,index($0,"=")+1); print key "=" val; seen[key]=1 }
          }
          END { for(i=1;i<=n;i++) if (!(k[i] in seen)) print k[i] "=" }
        ' "$IDENTITY"
      else
        for k in $keys; do kv "$k" ""; done
      fi
    fi
    ;;
  identity-save) identity_save "$1" ;;
  attest-log)
    alog=/data/misc/keystore/.kl-attest.log
    [ -f "$alog" ] || exit 0
    prepare_tmp || exit 1
    tail -n "${1:-80}" "$alog" >"$T/att.log" 2>/dev/null
    if [ -r /data/system/packages.list ]; then
      awk -F'\t' 'NR==FNR{u[$2]=$1;next}{print $0 "\t" u[$2]}' \
        /data/system/packages.list "$T/att.log"
    else
      cat "$T/att.log"
    fi
    ;;
  keybox-pool)
    manifest=$POOL/manifest.tsv
    [ -f "$manifest" ] || exit 0
    if [ -x "$CORE" ]; then
      core_run v4-keybox-pool && exit 0
    fi
    while IFS="$(printf '\t')" read -r sha after file; do
      [ -n "$file" ] && [ -f "$POOL/$file" ] || continue
      sec=
      [ -n "$after" ] && { case ${#after} in 13) sec=$(printf '%s' "$after" | cut -c1-10) ;; *) sec=$after ;; esac; }
      days=
      [ -n "$sec" ] && days=$(( (sec - $(date +%s)) / 86400 ))
      active=0; cmp -s "$POOL/$file" "$ACTIVEKEY" 2>/dev/null && active=1
      st=valid; [ -n "$days" ] && [ "$days" -lt 0 ] && st=expired
      printf '%s\t%s\t%s\t%s\t%s\n' "$file" "$after" "$days" "$active" "$st"
    done <"$manifest"
    ;;
  keybox-save) keybox_save "$1" ;;
  keybox-read)
    name=$1
    case "$name" in ''|*/*|*..*) echo "bad name" >&2; exit 1 ;; esac
    [ -f "$POOL/$name" ] || { echo "pool entry missing" >&2; exit 1; }
    cat "$POOL/$name"
    ;;
  keybox-use) keybox_use "$1" ;;
  keybox-next) keybox_next ;;
  keybox-delete) keybox_delete "$1" ;;
  backups) backup_core v4-backups ;;
  backup-create) backup_core v4-backup-create ;;
  backup-restore) backup_restore "$1" ;;
  backup-delete) backup_core v4-backup-delete "$1" ;;
  doctor) doctor_rows ;;
  *) echo "未知命令：$cmd" >&2; exit 2 ;;
esac
