#!/bin/sh
# KeyMint 侧 host 单测（离线可跑）。
#
# 背景：kmr-* 的 dev-dependencies 里有 `hex`（来自 crates.io），而本项目的
# 开发机没有直接外网（WSL 出网经过代理，crates.io 不可达）。这个脚本在临时
# 目录里补一个最小的 `hex` 替身，把工作区副本跑起来，不碰仓库里的文件。
#
#   sh tools/host-tests.sh                  # kmr-ta / kmr-common / kmr-wire
#   sh tools/host-tests.sh -p kmr-ta        # 只跑指定 crate
#
# 注意：native/keylens-km 的测试要系统 OpenSSL 头（pkg-config + libssl-dev），
# 这台机器上装不了，脚本不包含它；那层是 FFI 薄壳，主体逻辑由上面三个 crate 覆盖。
set -e

HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/.." && pwd)
SRC="$REPO/native/third_party/keymint"
WORK=${KL_HOST_TEST_DIR:-/tmp/keymint-hosttest}
SHIM="$WORK/.hex-shim"

if [ ! -d "$SRC" ]; then
    echo "找不到 $SRC" >&2
    exit 1
fi

echo "== 准备离线工作区 $WORK"
rm -rf "$WORK"
mkdir -p "$WORK"
cp -a "$SRC/." "$WORK/"
rm -rf "$WORK/target"

echo "== 生成 hex 替身（离线依赖）"
mkdir -p "$SHIM/src"
cat > "$SHIM/Cargo.toml" <<'TOML'
[package]
name = "hex"
version = "0.4.3"
edition = "2021"
TOML
cat > "$SHIM/src/lib.rs" <<'RS'
//! 最小 `hex` 实现，只为让 kmr-* 的 dev-dependencies 在离线环境下可解析。
use std::fmt;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FromHexError {
    InvalidHexCharacter { c: char, index: usize },
    OddLength,
}

impl fmt::Display for FromHexError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            FromHexError::InvalidHexCharacter { c, index } => {
                write!(f, "invalid hex character {c} at {index}")
            }
            FromHexError::OddLength => write!(f, "odd length"),
        }
    }
}

impl std::error::Error for FromHexError {}

pub fn decode<T: AsRef<[u8]>>(data: T) -> Result<Vec<u8>, FromHexError> {
    let data = data.as_ref();
    if data.len() % 2 != 0 {
        return Err(FromHexError::OddLength);
    }
    let mut out = Vec::with_capacity(data.len() / 2);
    for (i, pair) in data.chunks(2).enumerate() {
        let hi = nibble(pair[0], i * 2)?;
        let lo = nibble(pair[1], i * 2 + 1)?;
        out.push((hi << 4) | lo);
    }
    Ok(out)
}

fn nibble(b: u8, index: usize) -> Result<u8, FromHexError> {
    match b {
        b'0'..=b'9' => Ok(b - b'0'),
        b'a'..=b'f' => Ok(b - b'a' + 10),
        b'A'..=b'F' => Ok(b - b'A' + 10),
        _ => Err(FromHexError::InvalidHexCharacter { c: b as char, index }),
    }
}

pub fn encode<T: AsRef<[u8]>>(data: T) -> String {
    data.as_ref().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn encode_upper<T: AsRef<[u8]>>(data: T) -> String {
    data.as_ref().iter().map(|b| format!("{b:02X}")).collect()
}

pub trait ToHex {
    fn encode_hex<T: FromIterator<char>>(&self) -> T;
    fn to_hex(&self) -> String;
}

impl<T: AsRef<[u8]>> ToHex for T {
    fn encode_hex<U: FromIterator<char>>(&self) -> U {
        let s: String = self.as_ref().iter().map(|b| format!("{b:02x}")).collect();
        s.chars().collect()
    }
    fn to_hex(&self) -> String {
        self.as_ref().iter().map(|b| format!("{b:02x}")).collect()
    }
}

pub trait FromHex: Sized {
    type Error;
    fn from_hex<T: AsRef<[u8]>>(hex: T) -> Result<Self, Self::Error>;
}

impl FromHex for Vec<u8> {
    type Error = FromHexError;
    fn from_hex<T: AsRef<[u8]>>(hex: T) -> Result<Self, Self::Error> {
        decode(hex)
    }
}
RS

echo "== 把 hex 替身接进 [patch.crates-io]"
if ! grep -q '^hex = { path = ' "$WORK/Cargo.toml"; then
    sed -i '/^\[patch.crates-io\]/a hex = { path = "'"$SHIM"'" }' "$WORK/Cargo.toml"
fi
grep -A1 '^\[patch.crates-io\]' "$WORK/Cargo.toml"

echo "== cargo test --offline"
cd "$WORK"
if [ "$#" -gt 0 ]; then
    set -- "$@"
else
    set -- -p kmr-ta -p kmr-common -p kmr-wire
fi
cargo test --offline "$@"
