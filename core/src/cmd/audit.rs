//! 环境隐藏自查：模块自己在磁盘上留下了什么，别的应用能不能看到。
//!
//! 检测方能看到的面只有三类：能被读的文件、能被读的属性、能被枚举的进程。
//! 这个命令把前两类逐项查一遍（进程名交给内核 hidepid，不在本命令范围）。

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::Command;

const HOME_EXPECT_UID: u32 = 0;

/// 只允许属主访问（任何 group/other 位都算暴露）。
pub fn mode_is_private(mode: u32) -> bool {
    mode & 0o077 == 0
}

fn walk(dir: &Path, depth: u32, out: &mut Vec<(String, String)>, checked: &mut u32) {
    if depth > 3 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        out.push((dir.display().to_string(), "目录不可读".into()));
        return;
    };
    for entry in rd.flatten() {
        let path = entry.path();
        let Ok(md) = entry.metadata() else { continue };
        *checked += 1;
        let mode = md.permissions().mode() & 0o7777;
        if !mode_is_private(mode) {
            out.push((path.display().to_string(), format!("权限 {mode:o} 对同组/其他可访问")));
        }
        if md.uid() != HOME_EXPECT_UID {
            out.push((path.display().to_string(), format!("属主 uid={} 不是 root", md.uid())));
        }
        if md.is_dir() {
            walk(&path, depth + 1, out, checked);
        }
    }
}

fn keystore_files(paths: &Paths, out: &mut Vec<(String, String)>, checked: &mut u32) {
    let Ok(md) = fs::metadata(&paths.ks) else {
        out.push((paths.ks.display().to_string(), "keystore 目录不存在".into()));
        return;
    };
    *checked += 1;
    if !mode_is_private(md.permissions().mode() & 0o7777) {
        out.push((paths.ks.display().to_string(), "keystore 目录对同组/其他可访问".into()));
    }
    let ks_uid = md.uid();
    let Ok(rd) = fs::read_dir(&paths.ks) else { return };
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with(".kl-") {
            continue;
        }
        let Ok(md) = entry.metadata() else { continue };
        *checked += 1;
        let mode = md.permissions().mode() & 0o7777;
        if !mode_is_private(mode) {
            out.push((entry.path().display().to_string(), format!("权限 {mode:o} 对同组/其他可访问")));
        }
        if md.uid() != ks_uid {
            out.push((entry.path().display().to_string(), format!("属主 uid={} 与目录不一致", md.uid())));
        }
    }
}

fn leaked_props() -> Vec<String> {
    // 走进程内那张属性表（一次 getprop 全量 dump，与 props 页共用），不再单独 fork。
    let Some(table) = crate::sys::props_table() else {
        return Vec::new();
    };
    let mut leaks: Vec<String> = table
        .iter()
        .filter(|(k, v)| {
            let key = k.to_ascii_lowercase();
            let val = v.to_ascii_lowercase();
            key.contains("keylens") || val.contains("keylens")
        })
        .map(|(k, v)| format!("{k}={v}"))
        .collect();
    leaks.sort();
    leaks
}

pub fn run(paths: &Paths, _args: &Args) -> Result<J> {
    let mut issues: Vec<(String, String)> = Vec::new();
    let mut checked: u32 = 0;

    if !paths.home.exists() {
        return Err(Error::NotFound(format!("{} 不存在", paths.home.display())));
    }
    walk(&paths.home, 0, &mut issues, &mut checked);
    keystore_files(paths, &mut issues, &mut checked);

    // 模块目录本身是公开路径（/data/adb 通常 0700，但打包器可能放宽），
    // 只要求「不可写、无脚本被写坏」这两条。
    let moddir = &paths.moddir;
    if let Ok(md) = fs::metadata(moddir) {
        checked += 1;
        if md.permissions().mode() & 0o002 != 0 {
            issues.push((moddir.display().to_string(), "模块目录对所有人可写".into()));
        }
    }

    let props = leaked_props();
    for p in &props {
        issues.push((p.clone(), "存在可被 getprop 读到的模块线索".into()));
    }

    let ok = issues.is_empty();
    let mut j = J::obj();
    j.boolean("ok", ok).uint("checked", checked as u64);
    j.str(
        "summary",
        if ok {
            "没有可被其他应用读到的模块痕迹"
        } else {
            "发现可被读到的痕迹，见 issues"
        },
    );
    j.arr_with("issues", |a| {
        for (path, problem) in &issues {
            let mut row = J::obj();
            row.str("path", path).str("problem", problem);
            a.push_raw(&row.finish());
        }
    });
    Ok(j)
}

#[cfg(test)]
mod tests {
    use super::mode_is_private;

    #[test]
    fn only_owner_bits_are_private() {
        assert!(mode_is_private(0o600));
        assert!(mode_is_private(0o700));
        assert!(mode_is_private(0o400));
        assert!(!mode_is_private(0o640));
        assert!(!mode_is_private(0o604));
        assert!(!mode_is_private(0o755));
    }
}
