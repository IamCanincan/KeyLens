#!/system/bin/sh
# WebUI 的唯一入口：全部命令都落到 core（单进程、JSON 信封）。
# 壳只负责把参数原样传过去，不做解析、不吞错误。
MODDIR=${0%/*}
exec "$MODDIR/bin/keylens-core" "$@"
