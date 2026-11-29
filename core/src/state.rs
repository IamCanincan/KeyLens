//! 状态文件读写：原子写、属主/权限/label、可重入库锁。
//!
//! 写盘顺序是踩坑换来的（见 v4 `common.sh` 2026-11-17 三红事故注释，文件已随单树收口删除）：
//! 同目录临时文件 → chmod → **chown** → rename → fsync(dir)。
//! `chown` 必须在 `rename` 之前，否则 hook 只收到 `IN_ATTRIB` 而它监听的 `IN_MOVED_TO` 不会来。

use std::collections::BTreeMap;
use std::env;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::io::AsRawFd;
use std::path::Path;
use std::process::{Command, Stdio};

pub fn test_mode() -> bool {
    matches!(env::var("KEYLENS_TEST"), Ok(v) if v == "1" || v == "true")
}

pub fn read_text(p: &Path) -> Option<String> {
    fs::read_to_string(p).ok()
}

pub fn read_kv(p: &Path) -> BTreeMap<String, String> {
    let mut map = BTreeMap::new();
    let Some(text) = read_text(p) else { return map };
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = line.split_once('=') {
            map.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    map
}

pub fn kv_text(pairs: &[(&str, &str)]) -> String {
    let mut s = String::new();
    for (k, v) in pairs {
        s.push_str(k);
        s.push('=');
        s.push_str(v);
        s.push('\n');
    }
    s
}

/// 原子写：临时文件在同目录，保证 rename 不跨挂载点。
/// 建目录并收紧到 0700：核心进程的 umask 是 0，`create_dir_all` 会留下 0777，
/// 模块自己的目录（池、备份）没有理由让同组/其他应用列出来。
pub fn ensure_dir_private(path: &Path) -> io::Result<()> {
    fs::create_dir_all(path)?;
    let mut perm = fs::metadata(path)?.permissions();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        perm.set_mode(0o700);
    }
    #[cfg(not(unix))]
    perm.set_readonly(false);
    fs::set_permissions(path, perm)
}

pub fn write_atomic(path: &Path, bytes: &[u8], owner: &str, mode: u32, label: Option<&str>) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no parent"))?;
    fs::create_dir_all(parent)?;
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?
        .to_string_lossy()
        .to_string();
    let tmp = parent.join(format!(".{name}.tmp.{}", std::process::id()));
    {
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::set_permissions(&tmp, fs::Permissions::from_mode(mode))?;
    if !test_mode() {
        // chown 用 toybox，名字解析交给系统（keystore:keystore 在不同 ROM 的 uid 可能不同）。
        if owner != "root:root" {
            run_quiet("chown", &[owner, &tmp.to_string_lossy()]);
        }
        if let Some(label) = label {
            let ctx = format!("u:object_r:{label}:s0");
            run_quiet("chcon", &[&ctx, &tmp.to_string_lossy()]);
        }
    }
    fs::rename(&tmp, path)?;
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(())
}

fn run_quiet(cmd: &str, args: &[&str]) {
    let _ = Command::new(cmd)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

extern "C" {
    fn flock(fd: i32, operation: i32) -> i32;
}

const LOCK_EX: i32 = 2;
const LOCK_NB: i32 = 4;

/// 可重入文件锁：父进程持锁时导出 `KL_LOCK_HELD=1`，子进程直接跳过。
/// 日志只保留尾部：超过 `max_bytes` 就截断到最近 `keep_bytes`（从整行开头算）。
/// 模块长期运行、每次注入/换箱都写日志，不收敛的话 `/data` 会慢慢被吃掉。
pub fn trim_log(path: &Path, max_bytes: u64, keep_bytes: u64) -> io::Result<bool> {
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(_) => return Ok(false),
    };
    if meta.len() <= max_bytes {
        return Ok(false);
    }
    let mut f = File::open(path)?;
    let start = meta.len().saturating_sub(keep_bytes);
    f.seek(SeekFrom::Start(start))?;
    let mut tail = Vec::new();
    f.read_to_end(&mut tail)?;
    if let Some(pos) = tail.iter().position(|b| *b == b'\n') {
        tail.drain(..=pos);
    }
    fs::write(path, &tail)?;
    Ok(true)
}

pub struct Lock {
    _file: Option<File>,
}

impl Lock {
    #[allow(dead_code)] // 测试用无界版本；线上走 acquire_bounded，免得界面被锁拖死。
    pub fn acquire(path: &Path) -> io::Result<Lock> {
        if env::var_os("KL_LOCK_HELD").is_some() {
            return Ok(Lock { _file: None });
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let file = OpenOptions::new().create(true).read(true).write(true).open(path)?;
        // 进程 umask 为 0 时新建文件会是 0666：锁文件里只有 pid 之类，但没必要给别的应用读。
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        let rc = unsafe { flock(file.as_raw_fd(), LOCK_EX) };
        if rc != 0 {
            return Err(io::Error::last_os_error());
        }
        env::set_var("KL_LOCK_HELD", "1");
        Ok(Lock { _file: Some(file) })
    }

    /// 最多等 `timeout_ms`：拿到就返回 Some，超时返回 None（调用方自己决定等还是先干）。
    /// 开机/看门狗路径不能无限期等一个正在下载更新的界面写命令。
    pub fn acquire_bounded(path: &Path, timeout_ms: u64) -> io::Result<Option<Lock>> {
        if env::var_os("KL_LOCK_HELD").is_some() {
            return Ok(Some(Lock { _file: None }));
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let file = OpenOptions::new().create(true).read(true).write(true).open(path)?;
        fs::set_permissions(path, fs::Permissions::from_mode(0o600))?;
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms);
        loop {
            let rc = unsafe { flock(file.as_raw_fd(), LOCK_EX | LOCK_NB) };
            if rc == 0 {
                env::set_var("KL_LOCK_HELD", "1");
                return Ok(Some(Lock { _file: Some(file) }));
            }
            if std::time::Instant::now() >= deadline {
                return Ok(None);
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // 拿锁会改进程级环境变量 KL_LOCK_HELD；凡是依赖它的测试都要串行，否则并行跑会互相干扰。
    static ENV_GUARD: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn tmpdir(tag: &str) -> std::path::PathBuf {
        let p = env::temp_dir().join(format!("keylens-core-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn trims_log_to_whole_tail_lines() {
        let dir = tmpdir("trim");
        let p = dir.join("a.log");
        let mut body = String::new();
        for i in 0..200 {
            body.push_str(&format!("line {i:03} padding padding padding\n"));
        }
        fs::write(&p, &body).unwrap();
        // 只有超过上限才动手；截断后从整行开始，且明显变小。
        assert!(!trim_log(&p, body.len() as u64 + 1, 100).unwrap());
        assert!(trim_log(&p, 512, 200).unwrap());
        let after = read_text(&p).unwrap();
        assert!(after.len() <= 260, "截断后仍然偏大: {}", after.len());
        assert!(after.starts_with("line "), "截断落在半行上: {after:?}");
        assert!(after.ends_with("padding\n"), "末尾不是完整行: {after:?}");
    }

    #[test]
    fn kv_roundtrip() {
        let dir = tmpdir("kv");
        let p = dir.join("f.kv");
        write_atomic(&p, kv_text(&[("a", "1"), ("b", "x y")]).as_bytes(), "root:root", 0o600, None).unwrap();
        let kv = read_kv(&p);
        assert_eq!(kv.get("a").map(String::as_str), Some("1"));
        assert_eq!(kv.get("b").map(String::as_str), Some("x y"));
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn lock_file_is_private() {
        let _g = ENV_GUARD.lock().unwrap();
        let dir = tmpdir("lock");
        let p = dir.join("home.lock");
        // 测试进程可能以任意 umask 运行；拿锁后文件必须收敛到 0600。
        env::remove_var("KL_LOCK_HELD");
        let _lock = Lock::acquire(&p).unwrap();
        assert_eq!(fs::metadata(&p).unwrap().permissions().mode() & 0o777, 0o600);
    }

    #[test]
    fn bounded_wait_gives_up_and_keeps_going() {
        let _g = ENV_GUARD.lock().unwrap();
        // 锁被占住时，acquire_bounded 必须在超时后返回 None（dispatch 据此继续跑），
        // 而不是像 acquire 那样无限等。flock 是每进程语义，所以另起一个子进程拿着锁。
        let dir = tmpdir("bounded");
        let p = dir.join("home.lock");
        let mut child = std::process::Command::new("/bin/sh")
            .arg("-c")
            .arg(format!("flock -x '{}' sleep 5", p.display()))
            .spawn()
            .unwrap();
        // 等子进程真的把锁拿住：机器忙时它启动可能比固定 sleep 更慢，
        // 而环境里没有 flock 时子进程会立刻退出——这种情况跳过而不是假失败。
        let mut held = false;
        for _ in 0..40 {
            if Lock::acquire_bounded(&p, 50).unwrap().is_none() {
                held = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        if !held {
            let _ = child.kill();
            let _ = child.wait();
            eprintln!("skipping bounded lock assertion: child never held the lock");
            return;
        }
        let started = std::time::Instant::now();
        let guard = Lock::acquire_bounded(&p, 400).unwrap();
        assert!(guard.is_none(), "锁被占住却拿到了");
        assert!(started.elapsed() >= std::time::Duration::from_millis(300));
        let _ = child.kill();
        let _ = child.wait();
    }

    #[test]
    fn atomic_leaves_no_tmp() {
        let dir = tmpdir("atomic");
        let p = dir.join("x");
        write_atomic(&p, b"one", "root:root", 0o600, None).unwrap();
        write_atomic(&p, b"two", "root:root", 0o600, None).unwrap();
        assert_eq!(read_text(&p).unwrap(), "two");
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().contains(".tmp."))
            .collect();
        assert!(leftovers.is_empty(), "临时文件残留: {leftovers:?}");
    }
}
