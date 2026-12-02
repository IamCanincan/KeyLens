//! identity / identity-save：身份真源是 `identity.prop`，写入后同步派生物。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::fingerprints;
use crate::identity;
use crate::json::J;
use crate::paths::Paths;

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "identity" => identity::run(paths),
        "identity-save" => save(args, paths),
        "identity-refresh" => fingerprints::run(
            paths,
            args.get("url"),
            args.get("file"),
            args.get("data"),
            args.flag("force"),
            args.flag("dry_run"),
        ),
        other => unreachable!("identity::run {other}"),
    }
}

/// 两种入参都接受：
///   * `data=<b64 的 KEY=VALUE 行>`（v4 WebUI 的形态，位置参数亦可）
///   * 直接 `FINGERPRINT=… MODEL=…`（脚本/命令行更方便）
fn save(args: &Args, paths: &Paths) -> Result<J> {
    let payload = args
        .get("data")
        .or_else(|| args.positional().first().map(String::as_str));
    if let Some(b64) = payload {
        if b64.is_empty() {
            return Err(Error::Usage("empty payload".into()));
        }
        return identity::save(paths, b64);
    }
    let mut lines = String::new();
    for (k, v) in args.kv_pairs() {
        lines.push_str(&format!("{k}={v}\n"));
    }
    if lines.is_empty() {
        return Err(Error::Usage(
            "identity-save 需要 data=<b64> 或至少一个 KEY=VALUE".into(),
        ));
    }
    let b64 = crate::b64::encode(lines.as_bytes());
    identity::save(paths, &b64)
}
