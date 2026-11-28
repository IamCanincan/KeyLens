#!/bin/sh
# 宿主机（WSL）开发用：跑 core 的单测与构建。CI 与 build.mjs 也复用这里的参数。
# 用法：sh tools/dev-core.sh [test|build|fmt|clippy] [额外参数…]
set -eu
cd "$(dirname "$0")/.."
mode=${1:-test}
[ $# -gt 0 ] && shift
case "$mode" in
  test)  exec cargo test  --manifest-path core/Cargo.toml "$@" ;;
  build) exec cargo build --release --manifest-path core/Cargo.toml "$@" ;;
  fmt)   exec cargo fmt   --manifest-path core/Cargo.toml "$@" ;;
  clippy) exec cargo clippy --manifest-path core/Cargo.toml --all-targets -- -D warnings "$@" ;;
  *) echo "用法: sh tools/dev-core.sh [test|build|fmt|clippy]" >&2; exit 2 ;;
esac
