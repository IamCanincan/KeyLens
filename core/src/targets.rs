//! 目标名单：包名真源在 `home/targets`，UID 快照在 `ks/.kl-target-uids`（hook 只认 UID）。
//!
//! 与 v4 的差异：解析/写盘都是纯函数，`pm` 只在 `installed()` 里出现一次，
//! 单测用文本注入，不需要真机。

use std::collections::BTreeSet;
use std::fs;
use std::process::Command;

use crate::error::{Error, Result};
use crate::paths::Paths;
use crate::state;

/// 永远纳入的目标（Play Integrity 三件套 + 两个检测器）。
pub const FIXED: &[&str] = &[
    "com.google.android.gms",
    "com.android.vending",
    "com.google.android.gsf",
    "com.google.android.gms.supervision",
    "com.eltavine.duckdetector",
];

/// `pm list packages -U` 的一行 → (包名, uid)。解析失败返回 None。
pub fn parse_pm_line(line: &str) -> Option<(String, i32)> {
    let mut pkg = None;
    let mut uid = None;
    for field in line.split_whitespace() {
        if let Some(v) = field.strip_prefix("package:") {
            pkg = Some(v.to_string());
        } else if let Some(v) = field.strip_prefix("uid:") {
            uid = v.parse::<i32>().ok();
        }
    }
    match (pkg, uid) {
        (Some(p), Some(u)) => Some((p, u)),
        _ => None,
    }
}

pub fn parse_installed(text: &str) -> Vec<(String, i32)> {
    text.lines().filter_map(parse_pm_line).collect()
}

/// 已安装包 → uid。`pm` 失败或输出为空时返回 None（调用方保留旧快照）。
pub fn installed(third_party_only: bool) -> Option<Vec<(String, i32)>> {
    let mut cmd = Command::new("pm");
    cmd.arg("list").arg("packages");
    if third_party_only {
        cmd.arg("-3");
    }
    cmd.arg("-U");
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let list = parse_installed(&String::from_utf8_lossy(&out.stdout));
    if list.is_empty() {
        None
    } else {
        Some(list)
    }
}

/// 某个包当前安装的 uid（没装返回 None）。给 `pi` 这类自检判断「名单里有没有 GMS」用。
/// 先读 `/data/system/packages.list`（一次读全表），读不到才回落 `pm list packages -U`。
pub fn uid_of(pkg: &str) -> Option<i32> {
    if let Some(uid) = crate::sys::uid_from_packages_list(pkg) {
        return Some(uid);
    }
    installed(false)?
        .into_iter()
        .find(|(name, _)| name == pkg)
        .map(|(_, uid)| uid)
}

pub fn read_list(paths: &Paths) -> Vec<String> {
    state::read_text(&paths.file("targets"))
        .unwrap_or_default()
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

fn write_list(paths: &Paths, list: &[String]) -> Result<()> {
    let mut body = list.join("\n");
    body.push('\n');
    state::write_atomic(&paths.file("targets"), body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 targets", e))
}

fn write_ever(paths: &Paths, list: &[String]) -> Result<()> {
    let mut body = list.join("\n");
    body.push('\n');
    state::write_atomic(&paths.file("ever"), body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 ever", e))
}

fn write_installed_last(paths: &Paths, list: &[String]) -> Result<()> {
    let mut body = list.join("\n");
    body.push('\n');
    state::write_atomic(
        &paths.file("installed_last"),
        body.as_bytes(),
        "root:root",
        0o600,
        None,
    )
    .map_err(|e| Error::io("写 installed-last", e))
}

/// 首次安装：固定目标 + 旧 UID 快照反推出来的包名。
pub fn seed_list(paths: &Paths) -> Result<bool> {
    if paths.file("targets").exists() {
        return Ok(false);
    }
    let Some(installed) = installed(false) else {
        return Ok(false);
    };
    let old: BTreeSet<i32> = state::read_text(&paths.file("target_uids"))
        .unwrap_or_default()
        .lines()
        .filter_map(|l| l.trim().parse::<i32>().ok())
        .collect();
    let mut set = BTreeSet::new();
    for (pkg, uid) in installed {
        if FIXED.contains(&pkg.as_str()) || old.contains(&uid) {
            set.insert(pkg);
        }
    }
    if set.is_empty() {
        return Ok(false);
    }
    write_list(paths, &set.into_iter().collect::<Vec<_>>())?;
    Ok(true)
}

/// 把包名真源解析成 UID 快照；返回 rewritten/unchanged/no-list/no-pm/no-match。
pub fn resolve_uids(paths: &Paths) -> Result<&'static str> {
    let all = installed_index().or_else(|| installed(false));
    resolve_with(paths, all.as_deref())
}

/// 已安装包 → uid 的全表。优先 `/data/system/packages.list`（一次读文件，0 fork）；
/// 读不到才回落 `pm list packages -U`（~75ms/次）。一次刷新里要解析多轮，别重复 fork。
fn installed_index() -> Option<Vec<(String, i32)>> {
    crate::sys::packages_index().map(|m| m.iter().map(|(k, v)| (k.clone(), *v)).collect())
}

fn resolve_with(paths: &Paths, installed: Option<&[(String, i32)]>) -> Result<&'static str> {
    let want = read_list(paths);
    if want.is_empty() {
        return Ok("no-list");
    }
    let Some(installed) = installed else {
        return Ok("no-pm");
    };
    let mut uids: Vec<i32> = Vec::new();
    let mut seen = BTreeSet::new();
    for pkg in &want {
        for (p, uid) in installed {
            if p == pkg && seen.insert(*uid) {
                uids.push(*uid);
            }
        }
    }
    if uids.is_empty() {
        return Ok("no-match");
    }
    uids.sort_unstable();
    let mut body = String::from("0\n");
    for u in uids {
        body.push_str(&u.to_string());
        body.push('\n');
    }
    let path = paths.file("target_uids");
    let same = fs::read_to_string(&path).map(|t| t == body).unwrap_or(false);
    // 内容相同也写：触发一次干净重载，自愈已卡在 fallback 的 hook。
    state::write_atomic(&path, body.as_bytes(), "keystore:keystore", 0o600, Some("keystore_data_file"))
        .map_err(|e| Error::io("写 .kl-target-uids", e))?;
    Ok(if same { "unchanged" } else { "rewritten" })
}

/// 自动纳入新装第三方应用、移出已卸载的；`ever` 只增不减。
pub fn autosync(paths: &Paths) -> Result<()> {
    if paths.file("autosync_off").exists() {
        return Ok(());
    }
    let Some(now) = installed(true) else {
        return Ok(());
    };
    let mut list = read_list(paths);
    let mut ever = read_list_opt(paths, "ever");
    let last = read_list_opt(paths, "installed_last");
    let now_pkgs: BTreeSet<String> = now.iter().map(|(p, _)| p.clone()).collect();
    if !last.is_empty() {
        let gone: BTreeSet<String> = last.iter().filter(|p| !now_pkgs.contains(*p)).cloned().collect();
        let new: Vec<String> = now_pkgs.iter().filter(|p| !last.contains(p)).cloned().collect();
        if !gone.is_empty() {
            list.retain(|p| !gone.contains(p));
        }
        for pkg in new {
            if !list.contains(&pkg) {
                list.push(pkg.clone());
            }
            if !ever.contains(&pkg) {
                ever.push(pkg);
            }
        }
    }
    list.sort();
    list.dedup();
    ever.sort();
    ever.dedup();
    let installed_now: Vec<String> = now_pkgs.into_iter().collect();
    write_list(paths, &list)?;
    write_ever(paths, &ever)?;
    write_installed_last(paths, &installed_now)?;
    Ok(())
}

fn read_list_opt(paths: &Paths, id: &str) -> Vec<String> {
    state::read_text(&paths.file(id))
        .unwrap_or_default()
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

/// 名单刷新的唯一入口（service / watcher / WebUI 都走这里）。
pub fn refresh(paths: &Paths) -> Result<&'static str> {
    seed_list(paths)?;
    // 一次读全表，ensure_fixed / resolve 共用；只有 autosync 需要第三方标记，仍走 pm -3。
    let all = installed_index().or_else(|| installed(false));
    if let Some(all) = all.as_deref() {
        ensure_fixed_with(paths, all)?;
    }
    if !paths.file("ever").exists() {
        let l = read_list(paths);
        if !l.is_empty() {
            write_ever(paths, &l)?;
        }
    }
    autosync(paths)?;
    resolve_with(paths, all.as_deref())
}

/// 固定目标永远在名单里：GMS/Vending/GSF 被用户手滑删掉、或 v4 的 autosync
/// 把系统应用移出去之后，三绿会直接掉。已装的固定目标每轮都补回来。
fn ensure_fixed_with(paths: &Paths, installed: &[(String, i32)]) -> Result<()> {
    let mut list = read_list(paths);
    let mut changed = false;
    for (pkg, _) in installed {
        if FIXED.contains(&pkg.as_str()) && !list.contains(pkg) {
            list.push(pkg.clone());
            changed = true;
        }
    }
    if changed {
        list.sort();
        list.dedup();
        write_list(paths, &list)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_pm_lines() {
        let text = "package:com.android.vending uid:10123\npackage:org.example.app uid:10456\n";
        let v = parse_installed(text);
        assert_eq!(v.len(), 2);
        assert_eq!(v[0], ("com.android.vending".to_string(), 10123));
        assert_eq!(parse_pm_line("garbage"), None);
    }
}
