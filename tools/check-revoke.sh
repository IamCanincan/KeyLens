#!/bin/sh
# 吊销名单自检（WSL/主机跑）：造一份自签 keybox，把它的序列号写进吊销名单缓存，
# 断言 keybox-revoke-check 会把它隔离到 keyboxes/revoked/ 并从 manifest 里去掉；
# 再断言「缓存新鲜时不联网」与「生效中的那份只标记、不挪走」。
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
BIN=${1:-$ROOT/core/target/release/keylens-core}
[ -x "$BIN" ] || BIN=$ROOT/core/target/debug/keylens-core
[ -x "$BIN" ] || { echo "missing binary: $BIN" >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || { echo "need openssl" >&2; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' 0
export KEYLENS_MODDIR=$TMP/mod KEYLENS_HOME=$TMP/home KEYLENS_KS=$TMP/ks
mkdir -p "$TMP/mod/bin" "$TMP/home/keyboxes" "$TMP/ks"
printf 'id=keylens\nversion=v5-test\nversionCode=1\n' > "$TMP/mod/module.prop"

fail=0
check() {
  case $2 in
    *"$3"*) printf 'ok   %s\n' "$1" ;;
    *) printf 'FAIL %s\n  got: %s\n' "$1" "$2"; fail=1 ;;
  esac
}

mk_cert() {
  # $1 = 输出名, $2 = serial
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TMP/$1.key" -out "$TMP/$1.crt" \
    -days 30 -subj "/CN=$1 CA" -set_serial "$2" >/dev/null 2>&1
  PEM=$(sed -n '/BEGIN CERTIFICATE/,/END CERTIFICATE/p' "$TMP/$1.crt")
  cat > "$TMP/home/keyboxes/$1.xml" <<EOF
<?xml version="1.0"?>
<Keybox>
  <Certificate format="pem">
$PEM
  </Certificate>
</Keybox>
EOF
  printf '%s\t0\t%s.xml\n' "$(sha256sum "$TMP/home/keyboxes/$1.xml" | cut -d' ' -f1)" "$1" >> "$TMP/home/keyboxes/manifest.tsv"
}

mk_cert dead 0xAABBCCDD
mk_cert good 0x11223344
printf '{"entries":{"aabbccdd":{"reason":"KEY_COMPROMISE"}}}\n' > "$TMP/home/revocation.cache"
touch "$TMP/home/revocation.cache"

out=$("$BIN" keybox-revoke-check)
check "命中吊销的箱子被隔离" "$out" '"revoked":["dead.xml"]'
check "缓存新鲜时不联网" "$out" '"network":"cache"'
[ -f "$TMP/home/keyboxes/revoked/dead.xml" ] && printf 'ok   %s\n' "文件已进 keyboxes/revoked/" || { echo "FAIL 文件没进 revoked/"; fail=1; }
[ -f "$TMP/home/keyboxes/good.xml" ] && printf 'ok   %s\n' "未命中的箱子还在池里" || { echo "FAIL good.xml 被误删"; fail=1; }

# 生效中的那份：把它做成 active，再跑一次（名单里也放它的序列号）。
cp "$TMP/home/keyboxes/good.xml" "$TMP/ks/.kl-keybox.xml"
printf '{"entries":{"aabbccdd":{},"11223344":{}}}\n' > "$TMP/home/revocation.cache"
out=$("$BIN" keybox-revoke-check)
check "生效中的只标记不挪走" "$out" '"revoked":["good.xml(active)"]'
[ -f "$TMP/home/keyboxes/good.xml" ] && printf 'ok   %s\n' "生效文件仍在池里" || { echo "FAIL 生效文件被挪走"; fail=1; }

[ "$fail" -eq 0 ] && echo "吊销名单自检通过" || { echo "吊销名单自检失败" >&2; exit 1; }
