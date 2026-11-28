#!/bin/sh
# 采集 v5 core 的 JSON 输出，作为 UI 兼容层的输入夹具。
# 设备上跑：sh capture-core.sh <outdir>
out=${1:-/data/local/tmp/corejson}
mkdir -p "$out"
C=/data/adb/modules/keylens/bin/keylens-core
for c in status env targets target-meta apps log props boot-hash identity attest-log \
         keybox-pool backend-info backups doctor contract; do
    "$C" "$c" >"$out/$c.json" 2>"$out/$c.err"
    echo "rc=$? $c"
done
"$C" target-meta com.google.android.gms >"$out/target-meta.json" 2>/dev/null
"$C" keybox-read >"$out/keybox-read.json" 2>/dev/null
