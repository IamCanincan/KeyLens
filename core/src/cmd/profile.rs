//! 按包名的身份配置命令：profile-list / profile-show / profile-save / profile-delete。
//!
//! 入参与 `identity-save` 一致：`data=<b64 的 KEY=VALUE 行>` 或直接 `MODEL=…`。

use crate::b64;
use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::profiles;

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "profile-list" => profiles::run_list(paths),
        "profile-show" => profiles::run_show(paths, &args.req("pkg")?),
        "profile-delete" => profiles::run_delete(paths, &args.req("pkg")?),
        "profile-save" => save(args, paths),
        other => unreachable!("profile::run {other}"),
    }
}

fn save(args: &Args, paths: &Paths) -> Result<J> {
    let pkg = args.req("pkg")?;
    let payload = args
        .get("data")
        .or_else(|| args.positional().get(1).map(String::as_str));
    if let Some(raw) = payload {
        if raw.is_empty() {
            return Err(Error::Usage("empty payload".into()));
        }
        let text = match b64::decode(raw) {
            Some(bytes) => String::from_utf8_lossy(&bytes).to_string(),
            None => raw.replace('|', "\n"),
        };
        let mut pairs: Vec<(String, String)> = Vec::new();
        for line in text.lines() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            if let Some((k, v)) = line.split_once('=') {
                pairs.push((k.trim().to_string(), v.trim().to_string()));
            }
        }
        return profiles::run_save(paths, &pkg, &pairs);
    }
    let pairs: Vec<(String, String)> = args
        .kv_pairs()
        .into_iter()
        .filter(|(k, _)| *k != "pkg" && *k != "data")
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    profiles::run_save(paths, &pkg, &pairs)
}
