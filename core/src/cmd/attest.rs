//! 证词可观测：出证审计与 verified boot 取值来源。

use std::fs;

use crate::cmd::diag::{boot_source, boot_values};
use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "attest-log" => attest_log(args, paths),
        "boot-hash" => boot_hash(paths),
        other => unreachable!("attest::run {other}"),
    }
}

/// `.kl-attest.log`：`ts \t uid \t pid \t kind \t certs \t keyblob_bytes`。
/// 第 7 列（包名）在 v4 里恒空——这里真的按 uid 查 packages.list，属于有意的行为修复。
fn attest_log(args: &Args, paths: &Paths) -> Result<J> {
    let limit = args.int_or("limit", 50)?.clamp(1, 1000) as usize;
    let text = match fs::read_to_string(paths.file("attest_log")) {
        Ok(t) => t,
        Err(_) => {
            let mut d = J::obj();
            d.str("file", &paths.file("attest_log").to_string_lossy())
                .uint("count", 0)
                .arr_str("rows", &Vec::<String>::new());
            return Ok(d);
        }
    };
    let pkg_by_uid = packages_by_uid();
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    let start = lines.len().saturating_sub(limit);
    let mut rows = Vec::new();
    for line in &lines[start..] {
        let c: Vec<&str> = line.split('\t').collect();
        if c.len() < 6 {
            continue;
        }
        let mut o = J::obj();
        o.int("ts", c[0].trim().parse::<i64>().unwrap_or(0))
            .int("uid", c[1].trim().parse::<i64>().unwrap_or(-1))
            .int("pid", c[2].trim().parse::<i64>().unwrap_or(0))
            .str("kind", c[3].trim())
            .int("certs", c[4].trim().parse::<i64>().unwrap_or(0))
            .int("keyblob_bytes", c[5].trim().parse::<i64>().unwrap_or(0))
            .str("pkg", pkg_by_uid.get(&c[1].trim().parse::<i64>().unwrap_or(-1)).map(String::as_str).unwrap_or(""));
        rows.push(o.finish());
    }
    let mut d = J::obj();
    d.str("file", &paths.file("attest_log").to_string_lossy())
        .uint("count", rows.len() as u64);
    d.arr_with("rows", |arr| {
        for r in &rows {
            arr.push_raw(r);
        }
    });
    Ok(d)
}

fn packages_by_uid() -> std::collections::BTreeMap<i64, String> {
    let mut map = std::collections::BTreeMap::new();
    let Ok(text) = fs::read_to_string("/data/system/packages.list") else {
        return map;
    };
    // 每行：`<pkg> <uid> <flags…>`（空格分隔，v4 用 awk -F'\t' 才恒空）。
    for line in text.lines() {
        let mut it = line.split_whitespace();
        if let (Some(pkg), Some(uid)) = (it.next(), it.next()) {
            if let Ok(uid) = uid.parse::<i64>() {
                map.insert(uid, pkg.to_string());
            }
        }
    }
    map
}

fn boot_hash(paths: &Paths) -> Result<J> {
    let (_key, hash) = boot_values(paths);
    let source = boot_source(paths);
    let cache = crate::state::read_kv(&paths.file("boot_cache"));
    let configured = cache.get("boothash").cloned().unwrap_or_default();
    let current = crate::sys::read_prop_file("/system/build.prop", "ro.boot.vbmeta.digest")
        .or_else(|| getprop("ro.boot.vbmeta.digest"))
        .unwrap_or_default();
    let status = if !hash.is_empty() && hash == current {
        "ok"
    } else {
        "diff"
    };
    if hash.is_empty() {
        return Err(Error::BadState("seed 缺失，无法派生 boothash".into()));
    }
    let mut d = J::obj();
    d.str("mode", "auto")
        .str("source", source)
        .str("configured", &configured)
        .str("effective", &hash)
        .str("current", &current)
        .str("status", status);
    Ok(d)
}

fn getprop(name: &str) -> Option<String> {
    if let Some(t) = crate::sys::props_table() {
        return t
            .get(name)
            .filter(|v| !v.trim().is_empty())
            .cloned();
    }
    let out = std::process::Command::new("getprop").arg(name).output().ok()?;
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if v.is_empty() {
        None
    } else {
        Some(v)
    }
}
