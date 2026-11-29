//! 备份/恢复：快照的是 `home` 里的人工真源（名单、身份、手放 keybox、开关），
//! 不备份 keystore 目录里的派生物——恢复后按快照内容重算。

use std::fs;
use std::path::PathBuf;

use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;

fn dir(paths: &Paths) -> PathBuf {
    paths.file("backups_dir")
}

/// 快照里保存的 `home` 文件 id。
const SNAP: &[&str] = &["targets", "identity", "autosync_off", "props_off"];

fn entries(paths: &Paths) -> Vec<(String, i64, usize)> {
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(dir(paths)) else { return out };
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_dir() {
            continue;
        }
        let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
        let mtime = fs::metadata(&p)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let files = fs::read_dir(&p)
            .map(|rd| {
                rd.flatten()
                    .filter(|f| !f.file_name().to_string_lossy().starts_with('.'))
                    .count()
            })
            .unwrap_or(0);
        out.push((name, mtime, files));
    }
    out.sort_by(|a, b| b.1.cmp(&a.1));
    out
}

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "backups" => list(paths),
        "backup-create" => create(args, paths),
        "backup-restore" => restore(args, paths),
        "backup-delete" => delete(args, paths),
        other => unreachable!("backups::run {other}"),
    }
}

fn list(paths: &Paths) -> Result<J> {
    let all = entries(paths);
    let mut d = J::obj();
    d.uint("count", all.len() as u64);
    d.arr_with("rows", |arr| {
        for (name, mtime, files) in &all {
            let mut o = J::obj();
            o.str("name", name).int("mtime", *mtime).uint("files", *files as u64);
            arr.push_raw(&o.finish());
        }
    });
    Ok(d)
}

fn new_name() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("snapshot-{}-{}", now / 1_000_000_000, now % 1_000_000_000)
}

fn create(args: &Args, paths: &Paths) -> Result<J> {
    let name = args.get("name").map(str::to_string).unwrap_or_else(new_name);
    check_name(&name)?;
    let target = dir(paths).join(&name);
    if target.exists() {
        return Err(Error::Usage(format!("备份已存在：{name}")));
    }
    state::ensure_dir_private(&target).map_err(|e| Error::io("建备份目录", e))?;
    let mut copied = 0u32;
    for id in SNAP {
        let src = paths.file(id);
        if let Ok(bytes) = fs::read(&src) {
            let dst = target.join(id);
            // 进程 umask=0，裸 fs::write 会留 0644；备份里是身份/名单，没必要给别的应用读。
            state::write_atomic(&dst, &bytes, "root:root", 0o600, None)
                .map_err(|e| Error::io(format!("写备份 {id}"), e))?;
            copied += 1;
        }
    }
    // 手放 keybox 也进快照，否则恢复后可能落到池里的另一份。
    if let Ok(bytes) = fs::read(paths.home.join("keybox.xml")) {
        state::write_atomic(&target.join("keybox.xml"), &bytes, "root:root", 0o600, None)
            .map_err(|e| Error::io("写备份 keybox", e))?;
        copied += 1;
    }
    let mut d = J::obj();
    d.boolean("created", true)
        .str("name", &name)
        .uint("files", copied as u64)
        .str("dir", &target.to_string_lossy());
    Ok(d)
}

fn restore(args: &Args, paths: &Paths) -> Result<J> {
    let name = args.req("name")?;
    check_name(name)?;
    let src = dir(paths).join(name);
    if !src.is_dir() {
        return Err(Error::NotFound(format!("备份不存在：{name}")));
    }
    let mut restored = Vec::new();
    for id in SNAP {
        let from = src.join(id);
        let Ok(bytes) = fs::read(&from) else { continue };
        let to = paths.file(id);
        state::write_atomic(&to, &bytes, "root:root", 0o600, None)
            .map_err(|e| Error::io(format!("恢复 {id}"), e))?;
        restored.push(*id);
    }
    if let Ok(bytes) = fs::read(src.join("keybox.xml")) {
        state::write_atomic(&paths.home.join("keybox.xml"), &bytes, "root:root", 0o600, None)
            .map_err(|e| Error::io("恢复 keybox.xml", e))?;
        restored.push("keybox.xml");
    }
    let had_identity = restored.contains(&"identity");
    let refresh = if had_identity { "write" } else { "clear" };
    if had_identity {
        crate::identity::write_hal_info(paths)?;
    } else {
        let _ = fs::remove_file(paths.file("hal_info"));
        let _ = fs::remove_file(paths.file("attest_ids"));
    }
    let resolved = if paths.file("targets").exists() {
        crate::targets::resolve_uids(paths)?
    } else {
        let _ = fs::remove_file(paths.file("target_uids"));
        "no-list"
    };
    let mut d = J::obj();
    d.boolean("restored", true)
        .str("name", name)
        .str("refresh_identity", refresh)
        .str("resolve", resolved)
        .arr_str("files", &restored.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    Ok(d)
}

fn delete(args: &Args, paths: &Paths) -> Result<J> {
    let name = args.req("name")?;
    check_name(name)?;
    let target = dir(paths).join(name);
    if !target.is_dir() {
        return Err(Error::NotFound(format!("备份不存在：{name}")));
    }
    fs::remove_dir_all(&target).map_err(|e| Error::io("删备份", e))?;
    let mut d = J::obj();
    d.boolean("deleted", true).str("name", name);
    Ok(d)
}

fn check_name(name: &str) -> Result<()> {
    if name.is_empty() || name.contains('/') || name.contains("..") || name.starts_with('.') {
        return Err(Error::Usage(format!("非法备份名：{name:?}")));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn snapshot_files_are_private() {
        let root = std::env::temp_dir().join(format!("kl-backup-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("home")).unwrap();
        fs::create_dir_all(root.join("ks")).unwrap();
        let paths = Paths {
            moddir: root.join("mod"),
            home: root.join("home"),
            ks: root.join("ks"),
        };
        state::write_atomic(&paths.file("identity"), b"FINGERPRINT=a/b/c:1/x/y:user/release-keys\n", "root:root", 0o600, None).unwrap();
        let args = Args::parse(&["name=t1".to_string()]);
        create(&args, &paths).unwrap();
        let mode = fs::metadata(paths.home.join("backups/t1/identity")).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600, "备份文件不该给同组/其他读");
        let dmode = fs::metadata(paths.home.join("backups/t1")).unwrap().permissions().mode() & 0o777;
        assert_eq!(dmode, 0o700);
        let _ = fs::remove_dir_all(root);
    }
}