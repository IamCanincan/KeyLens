//! 开机阶段：`boot early`（post-fs-data）与 `boot late`（service）。
//!
//! P0 只做「无风险的准备」：目录、种子、日志。注入与名单刷新等在 P1 迁进来，
//! 在那之前由 `lib/legacy.sh` 的 v4 流程继续负责。

use std::fs::{self, OpenOptions};
use std::io::Write;

use crate::cmd::status::now_ms;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;

pub fn run(args: &crate::cmd::Args, paths: &Paths) -> Result<J> {
    let stage = args
        .positional()
        .first()
        .map(String::as_str)
        .unwrap_or_default();
    match stage {
        "early" => early(paths)?,
        "late" => late(paths)?,
        other => {
            return Err(Error::Usage(format!(
                "boot 需要 early|late，收到 {other:?}"
            )))
        }
    }
    let mut d = J::obj();
    d.str("stage", stage);
    Ok(d)
}

fn early(paths: &Paths) -> Result<()> {
    for id in ["pool_dir", "backups_dir", "home"] {
        let p = if id == "home" {
            paths.home.clone()
        } else {
            paths.file(id)
        };
        fs::create_dir_all(&p).map_err(|e| Error::Io(format!("建目录 {id}: {e}")))?;
    }
    ensure_seed(paths)?;
    log(paths, "boot early")
}

fn late(paths: &Paths) -> Result<()> {
    log(paths, "boot late")
}

/// 32 字节随机种子，keystore:keystore / 0600 / keystore_data_file。
/// 丢失会让 keyblob magic 变化、旧密钥静默回落真 TEE，所以这里只补不写。
fn ensure_seed(paths: &Paths) -> Result<()> {
    let seed = paths.file("seed");
    if fs::metadata(&seed).map(|m| m.len() >= 32).unwrap_or(false) {
        return Ok(());
    }
    let mut buf = [0u8; 32];
    use std::io::Read;
    fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut buf))
        .map_err(|e| Error::Io(format!("读 /dev/urandom: {e}")))?;
    state::write_atomic(&seed, &buf, "keystore:keystore", 0o600, Some("keystore_data_file"))
        .map_err(|e| Error::Io(format!("写种子: {e}")))
}

fn log(paths: &Paths, msg: &str) -> Result<()> {
    let path = paths.file("log");
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let line = format!("[{}] core: {msg}\n", now_ms());
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .and_then(|mut f| f.write_all(line.as_bytes()))
        .map_err(|e| Error::Io(format!("写日志: {e}")))
}
