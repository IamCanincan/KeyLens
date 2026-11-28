//! 系统探测：进程、注入态、build.prop、SELinux。全部走 /proc 与 /sys，不调外部命令。

use std::fs;

/// 按进程名（cmdline 第一个词的 basename）找 pid，返回最小 pid（与 init 一致）。
pub fn find_process(name: &str) -> Option<i32> {
    let mut found: Option<i32> = None;
    let dir = fs::read_dir("/proc").ok()?;
    for entry in dir.flatten() {
        let fname = entry.file_name();
        let s = fname.to_string_lossy();
        let Ok(pid) = s.parse::<i32>() else { continue };
        let Ok(cmdline) = fs::read(format!("/proc/{pid}/cmdline")) else { continue };
        if cmdline.is_empty() {
            continue;
        }
        let first = cmdline.split(|b| *b == 0).next().unwrap_or(&[]);
        let arg0 = String::from_utf8_lossy(first);
        let base = arg0.rsplit('/').next().unwrap_or("");
        if base == name {
            found = Some(match found {
                Some(p) => p.min(pid),
                None => pid,
            });
        }
    }
    found
}

/// 目标进程是否已加载指定 so（按 maps 里的路径子串判断）。
pub fn process_mapped(pid: i32, needle: &str) -> bool {
    match fs::read_to_string(format!("/proc/{pid}/maps")) {
        Ok(maps) => maps.contains(needle),
        Err(_) => false,
    }
}

/// 读 `key=value` 形式的属性文件（build.prop / identity.prop 等），key 允许带前缀。
pub fn read_prop_file(path: &str, key: &str) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    for line in text.lines() {
        let line = line.trim();
        if let Some((k, v)) = line.split_once('=') {
            if k.trim() == key {
                return Some(v.trim().to_string());
            }
        }
    }
    None
}

pub fn selinux_enforcing() -> Option<bool> {
    fs::read_to_string("/sys/fs/selinux/enforce")
        .ok()
        .map(|s| s.trim() == "1")
}

pub fn kernel_version() -> Option<String> {
    let text = fs::read_to_string("/proc/version").ok()?;
    let mut it = text.split_whitespace();
    let _ = it.next()?;
    it.next().map(|s| s.to_string())
}

/// /proc/self/status 里的有效 uid。
pub fn self_uid() -> Option<u32> {
    let text = fs::read_to_string("/proc/self/status").ok()?;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("Uid:") {
            return rest.split_whitespace().nth(1).and_then(|s| s.parse().ok());
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn self_process_is_findable_or_none() {
        // 主机测试环境里 /proc/self/cmdline 的第一段是测试二进制名；
        // 这里只验证不 panic、且找不到时返回 None。
        let _ = find_process("definitely-not-a-real-process-name");
        assert_eq!(find_process("definitely-not-a-real-process-name"), None);
    }

    #[test]
    fn self_uid_is_some_on_linux() {
        assert!(self_uid().is_some());
    }
}
