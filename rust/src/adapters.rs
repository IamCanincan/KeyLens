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
use crate::read_cmds::{
    commit_target, keybox_path_for, omk_scoop, omk_scoop_rewrite, teesim_apps, teesim_apps_rewrite,
};

/// 一个后端的最小读写面。P3.1/P3.2 是名单，P3.4 补 keybox；补丁与身份留给后面。
pub trait BackendAdapter {
    fn id(&self) -> BackendId;
    /// 名单文件路径（界面展示用）。
    fn target_path(&self) -> PathBuf;
    /// 原样读出名单条目（已去掉空行与注释）。
    fn read_targets(&self) -> std::io::Result<Vec<String>>;
    /// 覆盖写名单；内容没变返回 `Ok(false)`。
    fn write_targets(&self, entries: &[String]) -> std::io::Result<bool>;
    /// 这个后端实际会读的 keybox 路径（TEESim 要看 config 里的 default.keybox）。
    fn keybox_path(&self) -> PathBuf;
    /// 原样读 keybox；文件不存在返回 `Ok(None)`（不是错误：迁移残留、还没换过）。
    fn read_keybox(&self) -> std::io::Result<Option<Vec<u8>>> {
        match std::fs::read(self.keybox_path()) {
            Ok(v) => Ok(Some(v)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e),
        }
    }
    /// 备份后原子替换 keybox，成功时钉 0600；返回是否写入（`false` = 失败）。
    ///
    /// 三家只有路径不同，落盘语义共用：与命令层的 `commit_target` 完全一致
    /// （先 copy 旧文件到 `.bak`，再同目录临时文件 rename），校验/加锁/日志留在命令层。
    fn write_keybox(&self, xml: &[u8], backup: Option<&Path>) -> bool {
        let path = self.keybox_path();
        let ok = commit_target(&path, xml, backup);
        if ok {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
            }
        }
        ok
    }
}

/// 按 id 取适配器。三家名单都走同一套接口；`None` 留给以后可能不支持写适配的后端。
pub fn adapter(p: &Paths, id: BackendId) -> Option<Box<dyn BackendAdapter + '_>> {
    match id {
        BackendId::Tricky => Some(Box::new(TrickyAdapter { p })),
        BackendId::Teesim => Some(Box::new(TeesimAdapter { p })),
        BackendId::Omk => Some(Box::new(OmkAdapter { p })),
    }
}

/// 结构认识、但不该改写时统一用这个错误；文案要能直接展示给用户。
fn unrecognized(what: &str) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, format!("{} 结构不认识，拒绝改写", what))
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

    fn keybox_path(&self) -> PathBuf {
        self.p.tstore_dir.join("keybox.xml")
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
        write_atomic(&path, body.as_bytes())?;
        Ok(true)
    }
}

/// TEESim 的名单藏在 `config.json` 的 `profiles.default.apps` 里，只做保序替换，
/// 不整份重排 JSON；结构认不出就报错，绝不落盘。
struct TeesimAdapter<'a> {
    p: &'a Paths,
}

impl BackendAdapter for TeesimAdapter<'_> {
    fn id(&self) -> BackendId {
        BackendId::Teesim
    }

    fn target_path(&self) -> PathBuf {
        self.p.teesim_config.clone()
    }

    /// 与 `read_cmds::keybox_path_for` 同一份解析：config 的 `default.keybox` 是文件名时
    /// 相对 teesim 目录，绝对路径原样用，没有这个键就退回 `keybox.xml`。
    fn keybox_path(&self) -> PathBuf {
        keybox_path_for(self.p, BackendId::Teesim)
    }

    fn read_targets(&self) -> std::io::Result<Vec<String>> {
        match std::fs::read(self.target_path()) {
            Ok(buf) => teesim_apps(&buf).ok_or_else(|| unrecognized("config.json")),
            // 配置文件不存在等于空名单（迁移残留由探测层负责）。
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e),
        }
    }

    fn write_targets(&self, entries: &[String]) -> std::io::Result<bool> {
        let path = self.target_path();
        let old = match std::fs::read(&path) {
            Ok(buf) => buf,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    format!("配置不存在：{}", path.display()),
                ))
            }
            Err(e) => return Err(e),
        };
        let new = teesim_apps_rewrite(&old, entries).ok_or_else(|| unrecognized("config.json"))?;
        if new == old {
            return Ok(false);
        }
        write_atomic(&path, &new)?;
        Ok(true)
    }
}

/// OMK 的名单是 `injector.toml` 里行首的 `scoop = [...]`；同样只换数组元素，
/// 保留注释与其它键。
struct OmkAdapter<'a> {
    p: &'a Paths,
}

impl BackendAdapter for OmkAdapter<'_> {
    fn id(&self) -> BackendId {
        BackendId::Omk
    }

    fn target_path(&self) -> PathBuf {
        self.p.omk_injector.clone()
    }

    fn keybox_path(&self) -> PathBuf {
        self.p.omk_dir.join("keybox.xml")
    }

    fn read_targets(&self) -> std::io::Result<Vec<String>> {
        match std::fs::read(self.target_path()) {
            Ok(buf) => omk_scoop(&buf).ok_or_else(|| unrecognized("injector.toml")),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(e) => Err(e),
        }
    }

    fn write_targets(&self, entries: &[String]) -> std::io::Result<bool> {
        let path = self.target_path();
        let old = match std::fs::read(&path) {
            Ok(buf) => buf,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    format!("配置不存在：{}", path.display()),
                ))
            }
            Err(e) => return Err(e),
        };
        let new = omk_scoop_rewrite(&old, entries).ok_or_else(|| unrecognized("injector.toml"))?;
        if new == old {
            return Ok(false);
        }
        write_atomic(&path, &new)?;
        Ok(true)
    }
}

/// 同目录临时文件 + rename；权限沿用 0600（模块的名单文件约定）。
fn write_atomic(path: &Path, body: &[u8]) -> std::io::Result<()> {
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

    fn v(xs: &[&str]) -> Vec<String> {
        xs.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn teesim_roundtrip_preserves_other_keys() {
        let root = tmp("teesim-roundtrip");
        let p = paths(&root);
        fs::create_dir_all(p.teesim_config.parent().unwrap()).unwrap();
        let src = r#"{"version":1,"profiles":{"default":{"apps":["com.a","com.b@10"],"enabled":true}},"x":2}"#;
        fs::write(&p.teesim_config, src).unwrap();

        let a = adapter(&p, BackendId::Teesim).unwrap();
        assert_eq!(a.read_targets().unwrap(), ["com.a", "com.b@10"]);
        assert!(a.write_targets(&v(&["com.b@10", "com.c"])).unwrap());
        assert_eq!(a.read_targets().unwrap(), ["com.b@10", "com.c"]);

        let text = fs::read_to_string(&p.teesim_config).unwrap();
        assert!(text.contains("\"version\":1"), "{}", text);
        assert!(text.contains("\"enabled\":true"), "{}", text);
        assert!(text.contains("\"x\":2"), "{}", text);

        // 同样的内容再写一次不落盘。
        assert!(!a.write_targets(&v(&["com.b@10", "com.c"])).unwrap());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn omk_roundtrip_keeps_comments_and_other_keys() {
        let root = tmp("omk-roundtrip");
        let p = paths(&root);
        fs::create_dir_all(p.omk_injector.parent().unwrap()).unwrap();
        let src = "# 头部注释\nblock_android_package = true\n\nscoop = [\n  \"com.a\",\n]\n\n[scoop.com.keep]\ndeny = true\n";
        fs::write(&p.omk_injector, src).unwrap();

        let a = adapter(&p, BackendId::Omk).unwrap();
        assert_eq!(a.read_targets().unwrap(), ["com.a"]);
        assert!(a.write_targets(&v(&["com.a", "com.b"])).unwrap());
        assert_eq!(a.read_targets().unwrap(), ["com.a", "com.b"]);

        let text = fs::read_to_string(&p.omk_injector).unwrap();
        assert!(text.contains("# 头部注释"), "{}", text);
        assert!(text.contains("block_android_package = true"), "{}", text);
        assert!(text.contains("[scoop.com.keep]"), "{}", text);

        assert!(!a.write_targets(&v(&["com.a", "com.b"])).unwrap());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn unrecognized_config_is_rejected_without_writing() {
        let root = tmp("unrecognized");
        let p = paths(&root);
        fs::create_dir_all(p.teesim_config.parent().unwrap()).unwrap();
        fs::create_dir_all(p.omk_injector.parent().unwrap()).unwrap();
        fs::write(&p.teesim_config, r#"{"profiles":{"default":{}}}"#).unwrap();
        fs::write(&p.omk_injector, "scoop = \"x\"\n").unwrap();

        let t = adapter(&p, BackendId::Teesim).unwrap();
        let err = t.write_targets(&v(&["com.a"])).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
        assert_eq!(ts(&p.teesim_config), r#"{"profiles":{"default":{}}}"#);

        let o = adapter(&p, BackendId::Omk).unwrap();
        let err = o.write_targets(&v(&["com.a"])).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
        assert_eq!(ts(&p.omk_injector), "scoop = \"x\"\n");
        let _ = fs::remove_dir_all(&root);
    }

    fn ts(p: &Path) -> String {
        fs::read_to_string(p).unwrap()
    }

    #[test]
    fn factory_exposes_all_three_targets() {
        let root = tmp("factory");
        let p = paths(&root);
        assert_eq!(
            adapter(&p, BackendId::Tricky).unwrap().target_path(),
            p.tstore_dir.join("target.txt")
        );
        assert_eq!(adapter(&p, BackendId::Teesim).unwrap().target_path(), p.teesim_config);
        assert_eq!(adapter(&p, BackendId::Omk).unwrap().target_path(), p.omk_injector);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn teesim_keybox_path_follows_config_default() {
        let root = tmp("teesim-kb");
        let p = paths(&root);
        fs::create_dir_all(p.teesim_config.parent().unwrap()).unwrap();
        fs::write(
            &p.teesim_config,
            r#"{"profiles":{"default":{"keybox":"kb-teesim.xml","apps":[]}}}"#,
        )
        .unwrap();
        let a = adapter(&p, BackendId::Teesim).unwrap();
        assert_eq!(a.keybox_path(), p.teesim_dir.join("kb-teesim.xml"));

        // 没有 default.keybox 时退回 keybox.xml（与 shell 的 backend_keybox_path 一致）。
        fs::write(&p.teesim_config, r#"{"profiles":{"default":{"apps":[]}}}"#).unwrap();
        assert_eq!(adapter(&p, BackendId::Teesim).unwrap().keybox_path(), p.teesim_dir.join("keybox.xml"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn keybox_roundtrip_uses_backend_path_and_writes_backup() {
        let root = tmp("kb-write");
        let p = paths(&root);
        fs::create_dir_all(&p.tstore_dir).unwrap();
        let a = adapter(&p, BackendId::Tricky).unwrap();
        // 文件不存在 = 还没换过，不是错误。
        assert_eq!(a.read_keybox().unwrap(), None);

        let bak = p.tstore_dir.join("keybox.xml.bak");
        // 替换前就存在的文件才会进备份：先放一份旧的，确认备份拿的是旧内容。
        fs::write(a.keybox_path(), b"OLD").unwrap();
        assert!(a.write_keybox(b"<kb>new</kb>", Some(&bak)));
        assert_eq!(a.read_keybox().unwrap().unwrap(), b"<kb>new</kb>");
        assert_eq!(fs::read(&bak).unwrap(), b"OLD");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(a.keybox_path()).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "keybox 必须钉 0600");
        }
        let _ = fs::remove_dir_all(&root);
    }
}
