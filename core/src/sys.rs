//! 系统探测：进程、注入态、build.prop、SELinux。全部走 /proc 与 /sys，不调外部命令。

use std::collections::HashMap;
use std::fs;
use std::sync::OnceLock;

/// 进程表：一次命令执行内只扫一遍 /proc（doctor 里有 4-5 处 find_process 调用）。
fn proc_table() -> &'static HashMap<String, i32> {
    static TABLE: OnceLock<HashMap<String, i32>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut map: HashMap<String, i32> = HashMap::new();
        let Ok(dir) = fs::read_dir("/proc") else { return map };
        for entry in dir.flatten() {
            let s = entry.file_name().to_string_lossy().into_owned();
            let Ok(pid) = s.parse::<i32>() else { continue };
            let Ok(cmdline) = fs::read(format!("/proc/{pid}/cmdline")) else { continue };
            if cmdline.is_empty() {
                continue;
            }
            let first = cmdline.split(|b| *b == 0).next().unwrap_or(&[]);
            let arg0 = String::from_utf8_lossy(first);
            let base = arg0.rsplit('/').next().unwrap_or("");
            if base.is_empty() {
                continue;
            }
            map.entry(base.to_string())
                .and_modify(|p| {
                    if pid < *p {
                        *p = pid;
                    }
                })
                .or_insert(pid);
        }
        map
    })
}

/// 按进程名（cmdline 第一个词的 basename）找 pid，返回最小 pid（与 init 一致）。
/// 第一次调用扫 /proc，之后走进程内缓存。
pub fn find_process(name: &str) -> Option<i32> {
    proc_table().get(name).copied()
}

/// 包名 → uid，读 `/data/system/packages.list`（一次读全表，比 `pm list packages` 快得多）。
fn packages_table() -> &'static HashMap<String, i32> {
    static TABLE: OnceLock<HashMap<String, i32>> = OnceLock::new();
    TABLE.get_or_init(|| {
        let Ok(text) = fs::read_to_string("/data/system/packages.list") else {
            return HashMap::new();
        };
        parse_packages_list(&text)
    })
}

fn parse_packages_list(text: &str) -> HashMap<String, i32> {
    let mut map: HashMap<String, i32> = HashMap::new();
    for line in text.lines() {
        let mut it = line.split_whitespace();
        let Some(name) = it.next() else { continue };
        let Some(uid) = it.next().and_then(|u| u.parse::<i32>().ok()) else {
            continue;
        };
        map.entry(name.to_string()).or_insert(uid);
    }
    map
}

pub fn uid_from_packages_list(pkg: &str) -> Option<i32> {
    packages_table().get(pkg).copied()
}

/// 全量「包名 → uid」表（读不到 `/data/system/packages.list` 时返回 None）。
/// 比 `pm list packages -U` 快一个数量级，目标名单这类只读页面走这条。
pub fn packages_index() -> Option<&'static HashMap<String, i32>> {
    let table = packages_table();
    if table.is_empty() {
        None
    } else {
        Some(table)
    }
}

/// 一次 `getprop` 全表，进程内复用：doctor 里属性行与身份行都要查属性，
/// 每次 fork 一个 getprop 要 50ms 上下，合并成一次就够。
pub fn props_table() -> Option<&'static HashMap<String, String>> {
    static TABLE: OnceLock<Option<HashMap<String, String>>> = OnceLock::new();
    TABLE.get_or_init(read_props).as_ref()
}

/// 现读一次全表，不缓存。写属性之后要立刻复核结果时用它（缓存表是应用前的快照）。
pub fn read_props() -> Option<HashMap<String, String>> {
    let out = std::process::Command::new("getprop").output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut map = HashMap::new();
    collect_props(&text, &mut map);
    if map.is_empty() {
        None
    } else {
        Some(map)
    }
}

fn collect_props(text: &str, out: &mut HashMap<String, String>) {
    for line in text.lines() {
        let line = line.trim();
        let Some(rest) = line.strip_prefix('[') else {
            continue;
        };
        let Some((name, rest)) = rest.split_once("]: [") else {
            continue;
        };
        out.insert(name.to_string(), rest.strip_suffix(']').unwrap_or(rest).to_string());
    }
}

/// 读单个系统属性（走进程内那张表）。
pub fn getprop(name: &str) -> Option<String> {
    props_table()?
        .get(name)
        .filter(|v| !v.trim().is_empty())
        .cloned()
}

/// 读单个系统属性：优先进程内那张表，表里没有就退回外部 `getprop`。
///
/// 表只在容器/异常环境里读不出来，此时多 fork 一次总比读不到好。
pub fn getprop_any(name: &str) -> Option<String> {
    if let Some(v) = getprop(name) {
        return Some(v);
    }
    let out = std::process::Command::new("getprop").arg(name).output().ok()?;
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if v.is_empty() {
        None
    } else {
        Some(v)
    }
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

    #[test]
    fn packages_list_first_uid_wins() {
        let text = "com.android.vending 10099 0 /data/user/0/com.android.vending default:targetSdkVersion=34\n\
                    com.google.android.gms 10101 0 /data/user/0/com.google.android.gms default:targetSdkVersion=34\n\
                    com.android.vending 10099 10 /data/user/10/com.android.vending default:targetSdkVersion=34\n\
                    broken-line\n\
                    \n";
        let map = parse_packages_list(text);
        assert_eq!(map.get("com.android.vending"), Some(&10099));
        assert_eq!(map.get("com.google.android.gms"), Some(&10101));
        assert_eq!(map.len(), 2);
    }

    #[test]
    fn props_are_parsed_from_getprop_output() {
        let text = "[ro.build.type]: [user]\n\
                    [ro.build.tags]: [release-keys]\n\
                    [ro.empty]: []\n\
                    noise line\n";
        let mut map = HashMap::new();
        collect_props(text, &mut map);
        assert_eq!(map.get("ro.build.type").map(|v| v.as_str()), Some("user"));
        assert_eq!(map.get("ro.build.tags").map(|v| v.as_str()), Some("release-keys"));
        assert_eq!(map.get("ro.empty").map(|v| v.as_str()), Some(""));
        assert_eq!(map.len(), 3);
    }
}
