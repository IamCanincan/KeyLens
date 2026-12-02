//! 三家后端的写适配器（P3）。
//!
//! 目标：命令层不再知道「当前后端是谁」，只把 `backend=` 交给适配器。P3 先做名单
//! （`read_targets` / `write_targets`），keybox 与补丁随后按同样形状补。
//!
//! 约定：
//!   - 读出来的名单是**原样 token**（Tricky 保留 `pkg?` / `pkg!`、TEESim 保留 `pkg@10`），
//!     解析成「包名 + 修饰」由调用方决定，适配器不猜。
//!   - 写是原子的：同目录临时文件 → rename，保留原文件的属主/权限由调用方负责（P3 里沿用
//!     模块既有的 `chmod 600` 约定，root 运行时 chown 会在命令层补）。
//!   - 写之前先读、内容相同就不落盘，返回 `false`，让上层能做幂等。

use std::path::{Path, PathBuf};

use crate::backend::{BackendId, Paths};

/// 一个后端的最小读写面。P3 只要求名单；其余方法留给 P3.2。
pub trait BackendAdapter {
    fn id(&self) -> BackendId;
    /// 名单文件路径（界面展示用）。
    fn target_path(&self) -> PathBuf;
    /// 原样读出名单条目（已去掉空行与注释）。
    fn read_targets(&self) -> std::io::Result<Vec<String>>;
    /// 覆盖写名单；内容没变返回 `Ok(false)`。
    fn write_targets(&self, entries: &[String]) -> std::io::Result<bool>;
}

/// 按 id 取适配器；`None` 表示这家没装（或还没实现写适配）。
pub fn adapter(p: &Paths, id: BackendId) -> Option<Box<dyn BackendAdapter + '_>> {
    match id {
        BackendId::Tricky => Some(Box::new(TrickyAdapter { p })),
        // TEESim / OMK 的保序改写（JSON 数组、TOML 数组）在 P3.2 接。
        BackendId::Teesim | BackendId::Omk => None,
    }
}

struct TrickyAdapter<'a> {
    p: &'a Paths,
}

impl TrickyAdapter<'_> {
    fn path(&self) -> PathBuf {
        self.p.tstore_dir.join("target.txt")
    }
}

impl BackendAdapter for TrickyAdapter<'_> {
    fn id(&self) -> BackendId {
        BackendId::Tricky
    }

    fn target_path(&self) -> PathBuf {
        self.path()
    }

    fn read_targets(&self) -> std::io::Result<Vec<String>> {
        match std::fs::read_to_string(self.path()) {
            Ok(text) => Ok(text
                .lines()
                .map(|l| l.trim())
                .filter(|l| !l.is_empty() && !l.starts_with('#'))
                .map(|l| l.to_string())
                .collect()),
            // 文件不存在等于空名单，不是错误。
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e),
        }
    }

    fn write_targets(&self, entries: &[String]) -> std::io::Result<bool> {
        let mut want: Vec<&str> = entries
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        want.sort_unstable();
        want.dedup();
        let body = if want.is_empty() { String::new() } else { format!("{}\n", want.join("\n")) };
        let path = self.path();
        if let Ok(cur) = std::fs::read_to_string(&path) {
            if cur == body {
                return Ok(false);
            }
        }
        write_atomic(&path, &body)?;
        Ok(true)
    }
}

/// 同目录临时文件 + rename；权限沿用 0600（模块的名单文件约定）。
fn write_atomic(path: &Path, body: &str) -> std::io::Result<()> {
    let dir = path.parent().unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{}.tmp", path.file_name().and_then(|s| s.to_str()).unwrap_or("targets")));
    std::fs::write(&tmp, body)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::Root;
    use std::fs;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("keylens-adapters-{}-{}", tag, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn paths(root: &Path) -> Paths {
        Paths::new(&Root::at(root.to_path_buf()))
    }

    #[test]
    fn tricky_reads_tokens_verbatim_and_skips_noise() {
        let root = tmp("tricky-read");
        let p = paths(&root);
        fs::create_dir_all(&p.tstore_dir).unwrap();
        fs::write(
            p.tstore_dir.join("target.txt"),
            "# 注释\ncom.a\n\n  com.b?  \ncom.c!\n",
        )
        .unwrap();
        let a = adapter(&p, BackendId::Tricky).unwrap();
        assert_eq!(a.read_targets().unwrap(), ["com.a", "com.b?", "com.c!"]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tricky_missing_file_is_empty_list() {
        let root = tmp("tricky-missing");
        let p = paths(&root);
        let a = adapter(&p, BackendId::Tricky).unwrap();
        assert!(a.read_targets().unwrap().is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tricky_write_is_sorted_deduped_and_idempotent() {
        let root = tmp("tricky-write");
        let p = paths(&root);
        let a = adapter(&p, BackendId::Tricky).unwrap();
        let changed = a
            .write_targets(&["com.b".into(), "com.a".into(), "com.b".into()])
            .unwrap();
        assert!(changed);
        assert_eq!(a.read_targets().unwrap(), ["com.a", "com.b"]);
        assert_eq!(fs::read_to_string(a.target_path()).unwrap(), "com.a\ncom.b\n");
        // 同样的内容再写一次不落盘。
        assert!(!a.write_targets(&["com.a".into(), "com.b".into()]).unwrap());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn tricky_write_empty_clears_file() {
        let root = tmp("tricky-empty");
        let p = paths(&root);
        let a = adapter(&p, BackendId::Tricky).unwrap();
        a.write_targets(&["com.a".into()]).unwrap();
        assert!(a.write_targets(&[]).unwrap());
        assert_eq!(fs::read_to_string(a.target_path()).unwrap(), "");
        let _ = fs::remove_dir_all(&root);
    }
}
