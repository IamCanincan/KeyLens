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
    // 新的一次开机：清掉上一轮留下的「已离开直启」标记，直启阶段的 EARLY_BOOT_ONLY 密钥
    // 才能照常建。标记由 boot late 写、注入层读（见 late()）。
    let _ = fs::remove_file(paths.file("early_boot"));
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
    // boot late 已经在 sys.boot_completed 之后，整机已经离开直启阶段：把这个事实落到
    // keystore 私有目录，注入层（住 keystore2 进程里）重启后据此重放。keystore2 重启不会
    // 让框架再调一次 earlyBootEnded()，只靠进程内的 bool 会把状态丢掉。
    if let Err(e) = state::write_atomic(
        &paths.file("early_boot"),
        b"ended\n",
        "keystore:keystore",
        0o600,
        Some("keystore_data_file"),
    ) {
        log(paths, &format!("early boot marker failed: {e}"))?;
    }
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
    // 吊销名单：开机只认缓存，不联网（网络可能还没起来，curl 挂着只会拖慢开机）；
    // 缓存新鲜时命中就隔离，选箱下一行会换掉它。
    match crate::revoke::run_cached(paths) {
        Ok(j) => {
            let text = j.finish();
            if text.contains("\"revoked\":[\"") {
                log(paths, "keybox revoke: 命中吊销名单，已隔离")?;
            }
        }
        Err(_) => log(paths, "keybox revoke: 检查失败（下次管家再试）")?,
    }
    let _ = keybox::apply_selection(paths)?;
    // 生效的那份进入最后 24 小时就提前换掉，别等到下一次开机/管家才发现 STRONG 掉了。
    match keybox::proactive_rotate(paths, 24) {
        Ok(Some((name, _))) => log(paths, &format!("keybox rotate: switched to {name} before expiry"))?,
        Ok(None) => {}
        Err(e) => log(paths, &format!("keybox rotate failed: {e}"))?,
    }
    match crate::rot::sync(paths, now_ms()) {
        Ok(Some(src)) => log(paths, &format!("rot source={src}"))?,
        Ok(None) => log(paths, "rot source=seed (keybox 无 attestation 扩展)")?,
        Err(e) => log(paths, &format!("rot sync failed: {e}"))?,
    }
    match targets::refresh(paths) {
        Ok(state) => log(paths, &format!("targets refresh {state}"))?,
        Err(e) => log(paths, &format!("targets refresh failed: {e}"))?,
    }
    // 已经在跑且就是当前这份库：别再多写一次 keystore 目录下的副本（写完 inject 又立刻删，
    // 白白两次 chown/chcon + 一次写盘）。只有库变了才需要重新投放。
    let mapped_fresh = match sys::find_process("keystore2") {
        Some(pid) => injected_into(paths, pid) && !lib_mapped_stale(paths),
        None => false,
    };
    if !mapped_fresh {
        sync_lib(paths)?;
    }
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

/// 模块库的 (字节数, mtime 秒)。用来在「没变过」时跳过 2.4MB 的 sha256——
/// status / doctor 每次都要问一次「运行中的镜像是不是旧的」，不该每次都读整份库。
fn lib_stat(paths: &Paths) -> Option<(u64, i64, u64)> {
    use std::os::unix::fs::MetadataExt;
    let md = fs::metadata(paths.file("lib_keylens")).ok()?;
    Some((md.len(), md.mtime_nsec() + md.mtime() * 1_000_000_000, md.ino()))
}

fn lib_hash(paths: &Paths) -> Option<String> {
    let bytes = fs::read(paths.file("lib_keylens")).ok()?;
    if bytes.is_empty() {
        return None;
    }
    Some(crate::sha256::hex(&crate::sha256::sha256(&bytes)))
}

/// 注入时记下的那份库的 sha256（`lib_loaded` 的第一行，后面三行是 len/mtime/ino）。
fn lib_recorded_sha(paths: &Paths) -> Option<String> {
    state::read_text(&paths.file("lib_loaded"))
        .and_then(|s| s.lines().next().map(|l| l.trim().to_string()))
        .filter(|s| !s.is_empty())
}

/// 注入时记下的 keystore2 pid。库是 memfd 注入的，进程重启后 pid 会变，
/// 靠它判断「现在这具进程里到底有没有我们的镜像」。
fn lib_recorded_pid(paths: &Paths) -> Option<i32> {
    let record = state::read_text(&paths.file("lib_loaded"))?;
    record.lines().nth(4).and_then(|l| l.trim().parse().ok())
}

/// 这具 keystore2 里有没有加载过模块库。memfd 注入在 maps 里只留 "jit-cache"，
/// 所以除了看名字，还要认注入时记下的 pid（以及老版本留下的落盘名）。
pub(crate) fn staged_path(paths: &Paths) -> String {
    paths.file("keylens_so").to_string_lossy().to_string()
}

pub(crate) fn injected_into(paths: &Paths, pid: i32) -> bool {
    // 只认「keystore 私有目录下那一份」的完整路径：只比文件名会被系统里的同名库骗到
    // （keystore2 本来就映射着 /system/lib64/libbase.so 这类库）。
    sys::process_mapped(pid, &staged_path(paths))
        || sys::process_mapped(pid, "jit-cache")
        || lib_recorded_pid(paths) == Some(pid)
}

fn record_loaded(paths: &Paths, pid: i32) {
    if let Some(h) = lib_hash(paths) {
        let (len, mtime, ino) = lib_stat(paths).unwrap_or((0, 0, 0));
        let _ = state::write_atomic(
            &paths.file("lib_loaded"),
            format!("{h}\n{len}\n{mtime}\n{ino}\n{pid}\n").as_bytes(),
            "root:root",
            0o600,
            None,
        );
    }
}

/// 运行中的映射是否已经落后于模块库（升级后没重启 keystore2）。注入后磁盘副本会被删掉，
/// 光比文件看不出来，所以只认注入时记下的 sha256。
pub fn lib_mapped_stale(paths: &Paths) -> bool {
    // 记录里带 (len, mtime)：模块库没变过就不用读 2.4MB、不用算 sha。
    let record = state::read_text(&paths.file("lib_loaded")).unwrap_or_default();
    let mut lines = record.lines().map(str::trim);
    let have_sha = lines.next().filter(|s| !s.is_empty()).map(str::to_string);
    let rec_len: Option<u64> = lines.next().and_then(|s| s.parse().ok());
    let rec_mtime: Option<i64> = lines.next().and_then(|s| s.parse().ok());
    let rec_ino: Option<u64> = lines.next().and_then(|s| s.parse().ok());
    let stat = lib_stat(paths);
    if let (Some(have), Some((len, mtime, ino)), Some(rl), Some(rm), Some(ri)) =
        (&have_sha, stat, rec_len, rec_mtime, rec_ino)
    {
        // 长度、mtime（纳秒）、inode 都没变 ⇒ 一定是同一份文件，不必读 2.4MB 算 sha。
        if len == rl && mtime == rm && ino == ri {
            return false;
        }
        return lib_hash(paths).map(|want| *have != want).unwrap_or(false);
    }
    let Some(want) = lib_hash(paths) else {
        return false;
    };
    matches!(have_sha, Some(h) if h != want)
}

fn inject(paths: &Paths) -> Result<String> {
    let pid = sys::find_process("keystore2").ok_or_else(|| Error::BadState("keystore2 未运行".into()))?;
    let lib = paths.file("keylens_so");
    if injected_into(paths, pid) {
        // 已经映射过：把磁盘上那份删掉（内核仍持有 inode，maps 显示 "(deleted)"）。
        let _ = fs::remove_file(&lib);
        // 运行中的镜像是不是当前这份模块库？注入后 unlink 掉磁盘副本，光看文件比不出来，
        // 所以注入时把「装进去的那份」的 sha256 记下来。模块升级（不重启）后这里会不等，
        // 不处理的话 keystore2 会一直跑旧代码、而状态看着一切正常。
        let want = lib_hash(paths);
        let have = lib_recorded_sha(paths);
        let fresh = match (&want, &have) {
            (Some(w), Some(h)) => w == h,
            _ => true, // 没有记录（老版本注入的）就别折腾，等下次重启
        };
        if fresh {
            return Ok(format!("already injected pid={pid}"));
        }
        let _ = log(paths, "lib changed while mapped; restarting keystore2");
        let _ = Command::new("kill").arg("-9").arg(pid.to_string()).status();
        // keystore2 由 init 拉起，冷启动到能注入大概 1–3s，但刚被我们杀过一次时
        // init 会退避重试，5s 不够（实测会看到「未在重载后回来」然后靠看门狗再跑一遍）。
        let mut last = Error::BadState("keystore2 未在重载后回来".into());
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(20);
        while std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(200));
            let Some(new_pid) = sys::find_process("keystore2") else {
                continue;
            };
            if new_pid == pid {
                continue;
            }
            match inject_fresh(paths, new_pid) {
                Ok(msg) => {
                    // 杀 keystore2 会让所有已连着的应用握着死 binder（Duck Detector 就是这样
                    // 误报过「Bootloader 危险」），顺手把已知的重度使用者重开一次最省事。
                    let restarted = crate::identity::restart_consumers();
                    let _ = log(
                        paths,
                        &format!("keystore2 restarted; consumers restarted={}", restarted.len()),
                    );
                    return Ok(msg);
                }
                Err(e) => last = e,
            }
        }
        return Err(last);
    }
    inject_fresh(paths, pid)
}

fn inject_fresh(paths: &Paths, pid: i32) -> Result<String> {
    let lib = paths.file("keylens_so");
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
            record_loaded(paths, pid);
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn dirs(tag: &str) -> (std::path::PathBuf, Paths) {
        let root = std::env::temp_dir().join(format!("kl-boot-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("mod/lib")).unwrap();
        fs::create_dir_all(root.join("home")).unwrap();
        fs::create_dir_all(root.join("ks")).unwrap();
        let paths = Paths {
            moddir: root.join("mod"),
            home: root.join("home"),
            ks: root.join("ks"),
        };
        (root, paths)
    }

    #[test]
    fn mapped_lib_tracks_injection_hash() {
        let (root, paths) = dirs("lib");
        fs::write(paths.file("lib_keylens"), b"one").unwrap();
        assert!(!lib_mapped_stale(&paths), "没有注入记录时不该报旧");
        record_loaded(&paths, 1234);
        assert!(!lib_mapped_stale(&paths), "刚记过该等于当前库");
        assert_eq!(lib_recorded_pid(&paths), Some(1234), "pid 要写进记录");
        assert!(injected_into(&paths, 1234), "记过 pid 就算已注入");
        assert!(!injected_into(&paths, 9999), "换了进程就不算");
        fs::write(paths.file("lib_keylens"), b"two").unwrap();
        assert!(lib_mapped_stale(&paths), "模块库换了就该报旧");
        let _ = fs::remove_dir_all(root);
    }
}
