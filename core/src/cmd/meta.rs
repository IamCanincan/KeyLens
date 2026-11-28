//! backend-info：一眼看清「模块是谁、名单多少、keybox 是哪份、还剩多久」。

use std::fs;

use crate::cmd::status::{module_version, now_ms};
use crate::error::Result;
use crate::json::J;
use crate::paths::Paths;
use crate::sha256;
use crate::state;

pub fn backend_info(paths: &Paths) -> Result<J> {
    let (version, _code) = module_version(paths);
    let targets = state::read_text(&paths.file("targets")).unwrap_or_default();
    let entries = targets.lines().filter(|l| !l.trim().is_empty()).count();
    let keybox = paths.file("keybox");
    let bytes = fs::read(&keybox).ok();
    let mtime = fs::metadata(&keybox)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let not_after = state::read_kv(&paths.file("status"))
        .get("not_after")
        .and_then(|s| s.parse::<i64>().ok());
    let days = not_after.map(|ms| (ms / 1000 - now_ms() / 1000).div_euclid(86_400));

    let mut d = J::obj();
    d.str("backend", "keylens")
        .str("backend_name", "KeyMint")
        .str("module_dir", &paths.moddir.to_string_lossy())
        .str("module_version", &version)
        .str("target_file", &paths.file("targets").to_string_lossy())
        .uint("target_entries", entries as u64)
        .str("keybox_file", &keybox.to_string_lossy())
        .boolean("keybox_exists", keybox.exists())
        .uint("keybox_bytes", bytes.as_ref().map(|b| b.len()).unwrap_or(0) as u64)
        .int("keybox_mtime", mtime)
        .str("keybox_hash_algo", "sha256")
        .str(
            "keybox_hash",
            &bytes
                .as_ref()
                .map(|b| sha256::digest_hex(b))
                .unwrap_or_default(),
        )
        .opt_int("keybox_not_after", not_after)
        .opt_int("keybox_days", days);
    Ok(d)
}
