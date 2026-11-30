#!/bin/sh
# 在主机上把 35 条命令各跑一遍：只检查「不 panic、退出码在 0..3、输出是单行 JSON」。
# 用法：sh tools/dev-core-smoke.sh [二进制]
set -u
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=${1:-$ROOT/core/target/release/keylens-core}
[ -x "$BIN" ] || BIN=$ROOT/core/target/debug/keylens-core
[ -x "$BIN" ] || { echo "missing binary: $BIN" >&2; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' 0
export KEYLENS_MODDIR=$TMP/mod
export KEYLENS_HOME=$TMP/home
export KEYLENS_KS=$TMP/ks
mkdir -p "$TMP/mod/bin" "$TMP/home" "$TMP/ks"
printf 'id=keylens\nversion=v5.0.0-smoke\nversionCode=1\n' > "$TMP/mod/module.prop"

fail=0
run() {
  out=$("$BIN" "$@" 2>"$TMP/err")
  rc=$?
  lines=$(printf '%s\n' "$out" | wc -l)
  if [ "$rc" -lt 0 ] || [ "$rc" -gt 3 ]; then
    echo "FAIL rc=$rc: $*"; sed -n 1,3p "$TMP/err"; fail=1; return
  fi
  case $out in
    \{*) ;;
    *) echo "FAIL not-json: $*"; printf '%s\n' "$out" | head -2; fail=1; return ;;
  esac
  if [ "$lines" -ne 1 ]; then
    echo "FAIL multiline: $*"; fail=1; return
  fi
  printf 'ok  %-16s rc=%s %s\n' "$1" "$rc" "$(printf '%s' "$out" | cut -c1-90)"
}

run contract
run status
run env
run backend-info
run targets
run target-meta pkg=com.google.android.gms
run apps
run icons
run restore-apps com.google.android.gms
run remove-apps com.google.android.gms
run identity
run identity-save FINGERPRINT=google/frankel_beta/frankel:17/BP1A/1:user/release-keys MODEL=Pixel
run props
run props mode=off
run props mode=on
run props mode=apply
run keybox-pool
run keybox-save data=
run keybox-read name=none.xml
run keybox-use name=none.xml
run keybox-next
run keybox-delete name=none.xml
run attest-log
run boot-hash
run log
run clear-log
run backups
run backup-create
run backup-delete name=none
run autosync mode=off
run autosync mode=on
run autosync
run doctor
run update-fetch

[ "$fail" -eq 0 ] && echo "smoke: all commands answered" || { echo "smoke: failures"; exit 1; }
