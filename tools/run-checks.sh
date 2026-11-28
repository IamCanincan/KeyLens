#!/bin/sh
# 从仓库根目录执行完整的 Shell 测试或 Node 静态检查。
cd "$(dirname "$0")/.." || exit 99

case "${1-}" in
    shell)
        runner=sh
        label=suites
        set -- tests/*.sh
        ;;
    static)
        runner=node
        label=gates
        set -- tests/ui-shape.js tests/accent-theme.mjs tests/keylens-webui-runtime.mjs tests/keylens-diag.mjs \
            tools/kv-shape-check.mjs \
            tools/md3e-build/icon-gate.mjs tools/md3e-build/check-artifact.mjs \
            tools/json-flat-set-check.cjs tools/name-residue-check.mjs \
            tools/klpatch-init-check.cjs tools/module-scope-check.mjs \
            tools/doc-consistency.mjs tools/mutate-scope.cjs
        ;;
    *)
        printf 'usage: sh tools/run-checks.sh shell|static\n' >&2
        exit 2
        ;;
esac

command -v "$runner" >/dev/null || exit 127
failures=0
for check do
    printf '\n══ %s\n' "$check"
    if "$runner" "$check"; then
        printf 'ok    %s\n' "$check"
    else
        status=$?
        printf 'FAIL  %s (exit=%s)\n' "$check" "$status"
        failures=$((failures + 1))
    fi
done
printf '%s=%s failures=%s\n' "$label" "$#" "$failures"
[ "$failures" -eq 0 ]
