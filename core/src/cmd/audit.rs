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

/// 扫 /proc/<pid>/maps，找出映射了注入库的进程。普通应用读不到别的进程的 maps，
/// 所以这里不是「应用能看到」，而是回答「注入有没有漏到 keystore 域之外」。
fn mapped_by(needle: &str) -> Vec<(i32, u32, String)> {
    let mut out = Vec::new();
    let Ok(dir) = fs::read_dir("/proc") else {
        return out;
    };
    for entry in dir.flatten() {
        let name = entry.file_name();
        let Some(pid) = name.to_str().and_then(|s| s.parse::<i32>().ok()) else {
            continue;
        };
        let Ok(text) = fs::read_to_string(format!("/proc/{pid}/maps")) else {
            continue;
        };
        if !text.contains(needle) {
            continue;
        }
        let uid = fs::metadata(format!("/proc/{pid}")).map(|m| m.uid()).unwrap_or(0);
        let comm = fs::read_to_string(format!("/proc/{pid}/comm"))
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        out.push((pid, uid, comm));
    }
    out.sort_unstable();
    out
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

    // 注入库只应该出现在 keystore2 域；跑到别的 uid 里说明 GOT 补丁铺得太宽。
    let injected = mapped_by(".kl-keylens");
    let stray: Vec<String> = injected
        .iter()
        .filter(|(_, uid, comm)| *uid != 0 && !comm.starts_with("keystore"))
        .map(|(pid, uid, comm)| format!("{pid} uid={uid} {comm}"))
        .collect();
    for s in &stray {
        issues.push((s.clone(), "非 keystore 进程映射了注入库".into()));
    }

    // permissive 下任何隐藏都失效，单独提示（不算「痕迹」，但审计要说话）。
    let permissive = !crate::sys::selinux_enforcing().unwrap_or(true);

    // 注入完成后 inject 进程要 detach：keystore2 的 TracerPid 必须回到 0，否则任何
    // 读 /proc 的检测器都能看到「系统进程正被 ptrace」。
    let mut tracer_pid: Option<i64> = None;
    if let Some(pid) = crate::sys::find_process("keystore2") {
        checked += 1;
        let status = fs::read_to_string(format!("/proc/{pid}/status")).unwrap_or_default();
        if let Some(line) = status.lines().find(|l| l.starts_with("TracerPid:")) {
            let v = line["TracerPid:".len()..].trim().parse::<i64>().unwrap_or(-1);
            tracer_pid = Some(v);
            if v != 0 {
                issues.push((format!("keystore2 pid {pid}"), format!("TracerPid={v}（ptrace 未 detach）")));
            }
        }
    }

    // 注入库注入后应当立刻 unlink：maps 里只该出现「(deleted)」的匿名化路径，不该有
    // 真实文件名（那会让检测器直接看到 xxx.so 的路径）。
    let mut live_paths: Vec<String> = Vec::new();
    for (pid, _, _) in &injected {
        if let Ok(text) = fs::read_to_string(format!("/proc/{pid}/maps")) {
            for line in text.lines() {
                if !line.contains(".kl-keylens") {
                    continue;
                }
                if !line.contains("(deleted)") {
                    live_paths.push(format!("pid {pid}: {}", line.trim()));
                }
            }
        }
    }
    for l in &live_paths {
        issues.push((l.clone(), "注入库仍有未 unlink 的映射路径".into()));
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
    j.uint("injected_procs", injected.len() as u64);
    if let Some(v) = tracer_pid {
        j.int("tracer_pid", v);
    }
    j.boolean("selinux_enforcing", !permissive);
    if permissive {
        j.str("selinux_note", "SELinux 是 permissive，任何隐藏都会失效");
    }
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
