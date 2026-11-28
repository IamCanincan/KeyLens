#!/bin/sh
# 用 v4 遗留脚本采集 19 条只读命令的真机输出，作为 v5 legacy 渲染器的对照。
# 在设备上跑：sh capture-legacy.sh <outdir>
out=${1:-/data/local/tmp/golden}
mkdir -p "$out"
export KL_DIR=/data/misc/keystore KL_HOME=/data/adb/keylens
export MODDIR=/data/adb/modules/keylens
sh_web=/data/local/tmp/legacy/webui.sh
set -- contract env status targets target-meta apps icons log props boot-hash identity \
       attest-log keybox-pool backend-info backups doctor
for c in "$@"; do
    sh "$sh_web" "$c" >"$out/$c.txt" 2>"$out/$c.err"
    echo "rc=$? $c"
done
sh "$sh_web" targets --detail >"$out/targets-detail.txt" 2>&1
head -1 "$out"/*.txt | head -40
