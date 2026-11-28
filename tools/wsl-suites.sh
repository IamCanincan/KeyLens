#!/bin/sh
# WSL 入口。末行仍是 suites=N failures=M，完整日志写到仓库根目录。
cd "$(dirname "$0")/.." || exit 99
log=$(mktemp ./tests-wsl.log.XXXXXX) || exit 99
trap 'rm -f "$log"' EXIT
trap 'exit 99' HUP INT TERM

sh tools/run-checks.sh shell >"$log" 2>&1
status=$?
tail -n 1 "$log" || exit 99
mv -f "$log" tests-wsl.log || exit 99
exit "$status"
