//! `status`：一屏健康状态。只读 /proc、/data 下的状态文件，不写任何东西。

use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::error::Result;
use crate::json::J;
use crate::keybox;
use crate::paths::Paths;
use crate::state;
use crate::sys;

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn run(paths: &Paths) -> Result<J> {
    let mut d = J::obj();
    let (ver, code) = module_version(paths);
    d.str("version", &ver).uint("version_code", code);

    let status_kv = state::read_kv(&paths.file("status"));
    let pid_hint = status_kv.get("pid").and_then(|s| s.parse::<i32>().ok());

    let ks_pid = sys::find_process("keystore2").or(pid_hint);
    let injected = ks_pid
        .map(|p| sys::process_mapped(p, &crate::boot::staged_path(paths)))
        .unwrap_or(false);
    d.obj_with("keystore", |o| {
        o.boolean("running", ks_pid.is_some())
            .opt_int("pid", ks_pid.map(|p| p as i64))
            .boolean("injected", injected);
    });

    let watchdog = state::read_text(&paths.file("watchdog_pid"))
        .and_then(|s| s.trim().parse::<i32>().ok())
        .filter(|p| std::path::Path::new(&format!("/proc/{p}")).exists());
    d.obj_with("watchdog", |o| {
        o.boolean("running", watchdog.is_some())
            .opt_int("pid", watchdog.map(|p| p as i64));
    });

    let seed = paths.file("seed");
    let seed_len = fs::metadata(&seed).map(|m| m.len()).unwrap_or(0);
    d.obj_with("seed", |o| {
        o.boolean("present", seed_len >= 32).uint("bytes", seed_len);
    });

    let uids_text = state::read_text(&paths.file("target_uids")).unwrap_or_default();
    let uids: Vec<&str> = uids_text.lines().filter(|l| !l.trim().is_empty()).collect();
    d.obj_with("targets", |o| {
        o.uint("count", uids.len() as u64)
            .boolean("root", uids.iter().any(|u| u.trim() == "0"))
            .boolean("autosync", !paths.file("autosync_off").exists());
    });
    if let Some(err) = status_kv.get("targets_error") {
        d.str("targets_error", err);
    }

    let hal = state::read_kv(&paths.file("hal_info"));
    let ids_text = state::read_text(&paths.file("attest_ids")).unwrap_or_default();
    let ids = ids_text.lines().filter(|l| l.contains('=')).count();
    let not_after = status_kv.get("not_after").and_then(|s| s.parse::<i64>().ok());
    let entries = keybox::pool(paths);
    let selected_name = entries
        .iter()
        .find(|e| e.selected)
        .map(|e| e.name.clone())
        .unwrap_or_default();
    let chain = std::fs::read(paths.file("keybox"))
        .ok()
        .map(|b| crate::x509::analyze_xml(&String::from_utf8_lossy(&b)));
    d.obj_with("keybox", |o| {
        o.str("selected", &selected_name)
            .opt_int("not_after", not_after)
            .opt_int(
                "days_left",
                not_after.map(|t| (t - now_ms()).div_euclid(86_400_000)),
            )
            .uint("pool", entries.len() as u64)
            .uint("certs", chain.as_ref().map(|c| c.certs).unwrap_or(0) as u64)
            .boolean("linked", chain.as_ref().map(|c| c.linked).unwrap_or(false))
            .boolean("google_root", chain.as_ref().map(|c| c.google_root).unwrap_or(false))
            .str(
                "root_cn",
                chain
                    .as_ref()
                    .map(|c| c.root_cn.as_str())
                    .unwrap_or(""),
            )
            .boolean(
                "expired",
                chain
                    .as_ref()
                    .map(|c| c.not_after * 1000 <= now_ms())
                    .unwrap_or(false),
            )
            .boolean(
                "strong_ready",
                chain
                    .as_ref()
                    .map(|c| crate::keybox::chain_ready(c, now_ms()))
                    .unwrap_or(false),
            );
    });

    d.obj_with("attest", |o| {
        o.int(
            "version",
            hal.get("attest_version")
                .and_then(|s| s.parse::<i64>().ok())
                .unwrap_or(0),
        )
        .uint("ids", ids as u64)
        .str(
            "rot",
            status_kv
                .get("rot")
                .map(String::as_str)
                .unwrap_or_else(|| crate::cmd::diag::boot_source(paths)),
        )
        .str("stage", status_kv.get("stage").map(String::as_str).unwrap_or("ok"));
        o.boolean("props", !paths.file("props_off").exists());
    });

    // hook 的 HAL 版本门禁结论（它跑在 keystore2 进程里，只能靠这个文件带出来）。
    let hook = state::read_kv(&paths.file("hook_state"));
    d.obj_with("hook", |o| {
        let version = hook.get("hal_version").and_then(|s| s.parse::<i64>().ok());
        o.opt_int("hal_version", version)
            .boolean(
                "supported",
                hook.get("supported").map(|s| s == "1").unwrap_or(true),
            )
            .boolean("present", !hook.is_empty());
    });

    let mut errors: Vec<String> = Vec::new();
    if let Some(v) = status_kv.get("hal_unsupported") {
        errors.push(format!("hal_unsupported={v}"));
    }
    if let Some(v) = status_kv.get("targets_error") {
        errors.push(format!("targets_error={v}"));
    }
    d.arr_str("errors", &errors);

    // 旧界面（以及排障）要用的路径与库同步状态。lib_state：synced=模块库与
    // keystore2 用的那份一致，stale=内容不同（下次 boot late 会同步），
    // loaded=已注入但磁盘副本已删（注入后 unlink，只剩映射），
    // missing=keystore 侧没有且未注入，absent=模块侧没有。
    let lib_mod = paths.file("lib_keylens");
    let lib_ks = paths.file("keylens_so");
    // 注入后 keystore 侧副本会被删掉，这时只需要模块库的大小，不必把 2.4MB 读进来。
    let (mut lib_state, lib_bytes) = if lib_ks.exists() {
        match (fs::read(&lib_mod), fs::read(&lib_ks)) {
            (Ok(a), Ok(b)) if !a.is_empty() && a == b => ("synced", a.len()),
            (Ok(a), Ok(_)) => ("stale", a.len()),
            _ => ("missing", 0),
        }
    } else {
        match fs::metadata(&lib_mod) {
            Ok(md) if md.len() > 0 && injected => ("loaded", md.len() as usize),
            Ok(md) if md.len() > 0 => ("missing", md.len() as usize),
            _ => ("absent", 0),
        }
    };
    // 注入后磁盘副本已删，光比文件看不出「升级了但没重启 keystore2」；比注入记录。
    if lib_state == "loaded" && injected && crate::boot::lib_mapped_stale(paths) {
        lib_state = "stale";
    }
    d.str("lib_state", lib_state)
        .uint("lib_bytes", lib_bytes as u64)
        .str("target_file", &paths.file("targets").display().to_string())
        .str("keybox_file", &paths.file("keybox").display().to_string())
        .str("log_file", &paths.file("log").display().to_string())
        .boolean("props_masking", !paths.file("props_off").exists())
        .boolean(
            "pif",
            std::path::Path::new("/data/adb/modules/playintegrityfix").exists(),
        );
    Ok(d)
}

pub fn module_version(paths: &Paths) -> (String, u64) {
    let text = state::read_text(&paths.moddir.join("module.prop")).unwrap_or_default();
    let mut ver = String::from("unknown");
    let mut code = 0u64;
    for line in text.lines() {
        if let Some((k, v)) = line.split_once('=') {
            match k.trim() {
                "version" => ver = v.trim().to_string(),
                "versionCode" => code = v.trim().parse().unwrap_or(0),
                _ => {}
            }
        }
    }
    (ver, code)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn now_ms_is_plausible() {
        // 2024-01-01 之后、2100 之前：防止单位写错（秒 vs 毫秒）。
        let t = now_ms();
        assert!(t > 1_704_067_200_000);
        assert!(t < 4_102_444_800_000);
    }

    #[test]
    fn module_version_parses_prop() {
        let dir = std::env::temp_dir().join(format!("kl-mv-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("module.prop"),
            "id=keylens\nversion=v5.0.0\nversionCode=2026112800\n",
        )
        .unwrap();
        let p = Paths { moddir: dir.clone(), home: dir.clone(), ks: dir.clone() };
        assert_eq!(module_version(&p), ("v5.0.0".to_string(), 2026112800));
    }
}
