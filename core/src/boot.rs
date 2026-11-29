//! 开机阶段：`boot early`（post-fs-data）与 `boot late`（service）。
//!
//! 两个阶段都只调 core 自己的模块，shell 里不再有业务逻辑：
//! early = 目录 + 种子 + 属性；late = 身份产物 + keybox + 名单 + 同步库 + 注入。

use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::process::Command;

use crate::cmd::status::now_ms;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;
use crate::{identity, keybox, props, sys, targets};

pub fn run(args: &crate::cmd::Args, paths: &Paths) -> Result<J> {
    let stage = args
        .positional()
        .first()
        .map(String::as_str)
        .unwrap_or_default();
    match stage {
        "early" => early(paths)?,
        "late" => late(paths)?,
        other => {
            return Err(Error::Usage(format!(
                "boot 需要 early|late，收到 {other:?}"
            )))
        }
    }
    let mut d = J::obj();
    d.str("stage", stage);
    Ok(d)
}

fn early(paths: &Paths) -> Result<()> {
    for id in ["pool_dir", "backups_dir", "home"] {
        let p = if id == "home" {
            paths.home.clone()
        } else {
            paths.file(id)
        };
        state::ensure_dir_private(&p).map_err(|e| Error::Io(format!("建目录 {id}: {e}")))?;
    }
    ensure_seed(paths)?;
    if !paths.file("props_off").exists() {
        // 属性在 post-fs-data 里就要就位：晚于 zygote 启动的 resetprop 对已缓存
        // SystemProperties 的进程无效，而三绿看的是这些进程读到的值。
        props::apply(paths)?;
        // apply 已经把「应用后与期望不符的项数」写进 props.cache，这里别再 fork 一次 getprop。
        let bad = props::cached_mismatch(paths, 60_000).unwrap_or(0);
        log(paths, &format!("props applied mismatch={bad}"))?;
    }
    log(paths, "boot early")?;
    Ok(())
}

fn late(paths: &Paths) -> Result<()> {
    log(paths, "boot late start")?;
    // 热更新（不重启）时也走这里，顺手把目录权限收一遍：旧版本留下的 0777 会被 audit 抓到。
    for id in ["pool_dir", "backups_dir", "home"] {
        let p = if id == "home" {
            paths.home.clone()
        } else {
            paths.file(id)
        };
        state::ensure_dir_private(&p).map_err(|e| Error::Io(format!("建目录 {id}: {e}")))?;
    }
    seed_identity(paths)?;
    identity::write_hal_info(paths)?;
    let pruned = keybox::prune(paths);
    if !pruned.is_empty() {
        log(paths, &format!("keybox prune moved={}", pruned.len()))?;
    }
    // 吊销名单：缓存还新鲜就不联网，命中就把池里那份隔离，选箱下一行会换掉它。
    match crate::revoke::run(paths, false) {
        Ok(j) => {
            let text = j.finish();
            if text.contains("\"revoked\":[\"") {
                log(paths, "keybox revoke: 命中吊销名单，已隔离")?;
            }
        }
        Err(_) => log(paths, "keybox revoke: 检查失败（下次管家再试）")?,
    }
    let _ = keybox::apply_selection(paths)?;
    match crate::rot::sync(paths, now_ms()) {
        Ok(Some(src)) => log(paths, &format!("rot source={src}"))?,
        Ok(None) => log(paths, "rot source=seed (keybox 无 attestation 扩展)")?,
        Err(e) => log(paths, &format!("rot sync failed: {e}"))?,
    }
    match targets::refresh(paths) {
        Ok(state) => log(paths, &format!("targets refresh {state}"))?,
        Err(e) => log(paths, &format!("targets refresh failed: {e}"))?,
    }
    sync_lib(paths)?;
    match inject(paths) {
        Ok(msg) => log(paths, &msg)?,
        Err(e) => log(paths, &format!("inject: {e}"))?,
    }
    log(paths, "boot late done")?;
    // 日志收敛：出证审计与运行日志都不该无限长（长期运行会吃掉 /data）。
    let _ = state::trim_log(&paths.file("attest_log"), 512 * 1024, 128 * 1024);
    let _ = state::trim_log(&paths.file("log"), 512 * 1024, 128 * 1024);
    Ok(())
}

/// 32 字节随机种子，keystore:keystore / 0600 / keystore_data_file。
/// 丢失会让 keyblob magic 变化、旧密钥静默回落真 TEE，所以这里只补不写。
fn ensure_seed(paths: &Paths) -> Result<()> {
    let seed = paths.file("seed");
    if fs::metadata(&seed).map(|m| m.len() >= 32).unwrap_or(false) {
        return Ok(());
    }
    let mut buf = [0u8; 32];
    fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut buf))
        .map_err(|e| Error::Io(format!("读 /dev/urandom: {e}")))?;
    state::write_atomic(&seed, &buf, "keystore:keystore", 0o600, Some("keystore_data_file"))
        .map_err(|e| Error::Io(format!("写种子: {e}")))
}

/// 模块里带一份默认身份；用户改过的文件不覆盖。
fn seed_identity(paths: &Paths) -> Result<()> {
    let dst = paths.file("identity");
    if dst.exists() {
        return Ok(());
    }
    let src = paths.moddir.join("identity.prop");
    let bytes = match fs::read(&src) {
        Ok(b) => b,
        Err(_) => return Ok(()),
    };
    state::write_atomic(&dst, &bytes, "root:root", 0o600, None)
        .map_err(|e| Error::Io(format!("种 identity: {e}")))
}

/// 把模块里的库同步到 keystore2 私有目录：tmp + rename，避免正在映射旧 inode 的
/// keystore2 读到半写文件。
fn sync_lib(paths: &Paths) -> Result<()> {
    let src = paths.file("lib_keylens");
    let bytes = fs::read(&src).map_err(|e| Error::Io(format!("读 {}: {e}", src.display())))?;
    let dst = paths.file("keylens_so");
    if fs::read(&dst).map(|b| b == bytes).unwrap_or(false) {
        return Ok(());
    }
    let spec = crate::paths::spec("keylens_so").expect("schema 缺 keylens_so");
    state::write_atomic(&dst, &bytes, &spec.owner, spec.mode, spec.label)
        .map_err(|e| Error::Io(format!("同步库: {e}")))?;
    log(paths, "lib synced")?;
    Ok(())
}

fn inject(paths: &Paths) -> Result<String> {
    let pid = sys::find_process("keystore2").ok_or_else(|| Error::BadState("keystore2 未运行".into()))?;
    let lib = paths.file("keylens_so");
    if sys::process_mapped(pid, ".kl-keylens.so") {
        // 已经映射过：把磁盘上那份删掉（内核仍持有 inode，maps 显示 "(deleted)"）。
        let _ = fs::remove_file(&lib);
        return Ok(format!("already injected pid={pid}"));
    }
    let injector = paths.file("bin_inject");
    if !injector.exists() {
        return Err(Error::NotFound(format!("注入器缺失 {}", injector.display())));
    }
    let mut last = String::new();
    for attempt in 1..=3 {
        let out = Command::new(&injector)
            .arg(pid.to_string())
            .arg(&lib)
            .arg("entry")
            .output()
            .map_err(|e| Error::Io(format!("执行注入器: {e}")))?;
        if out.status.success() {
            // 加载成功即删掉落盘副本：keystore2 已按 fd 映射完，目录里不再留可读的 SO。
            // 代价是 keystore2 每次重启都要重新写一次（boot late 会做），换来「磁盘上没有常驻库文件」。
            match fs::remove_file(&lib) {
                Ok(()) => {
                    let _ = log(paths, "lib unlinked (mapped image only)");
                }
                Err(e) => {
                    let _ = log(paths, &format!("lib unlink failed: {e}"));
                }
            }
            return Ok(format!("injected pid={pid} try={attempt}"));
        }
        last = String::from_utf8_lossy(&out.stderr).trim().to_string();
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
    Err(Error::BadState(format!("注入失败 pid={pid}: {last}")))
}

pub fn log(paths: &Paths, msg: &str) -> Result<()> {
    let path = paths.file("log");
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let line = format!("[{}] core: {msg}\n", now_ms());
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .and_then(|mut f| f.write_all(line.as_bytes()))
        .map_err(|e| Error::Io(format!("写日志: {e}")))
}
