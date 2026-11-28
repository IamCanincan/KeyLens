//! V4 configuration snapshots. Shell owns the Android refresh after a successful restore.
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const FIELDS: [&str; 4] = ["identity.prop", "targets", "ever", "props_off"];
const EXACT: &str = ".exact-v1";
const HOME: &str = "/data/adb/keylens";
static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

type Config = [Option<Vec<u8>>; FIELDS.len()];

struct Store<'a> {
    home: &'a Path,
    legacy: &'a Path,
}

fn exists_as(path: &Path, directory: bool) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta)
            if if directory {
                meta.is_dir()
            } else {
                meta.is_file()
            } =>
        {
            Ok(true)
        }
        Ok(_) => Err(io::Error::new(io::ErrorKind::InvalidData, "文件类型无效")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn read_config(dir: &Path) -> Result<Config, String> {
    let mut values = Config::default();
    for (field, value) in FIELDS.iter().zip(&mut values) {
        let path = dir.join(field);
        *value = (|| {
            if exists_as(&path, false)? {
                fs::read(&path).map(Some)
            } else {
                Ok(None)
            }
        })()
        .map_err(|e: io::Error| format!("无法读取配置项 {field}：{e}"))?;
    }
    Ok(values)
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && !name.contains("..")
        && !name.contains('/')
        && !name.chars().any(char::is_control)
}

fn temp_path(dir: &Path) -> PathBuf {
    let sequence = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
    dir.join(format!(".pending.{}.{sequence}", std::process::id()))
}

fn replace(path: &Path, value: Option<&[u8]>) -> io::Result<()> {
    let exists = exists_as(path, false)?;
    let Some(value) = value else {
        return if exists {
            fs::remove_file(path)
        } else {
            Ok(())
        };
    };
    let (temp, mut file) = loop {
        let temp = temp_path(path.parent().unwrap());
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&temp)
        {
            Ok(file) => break (temp, file),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };
    let result = file.write_all(value).and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

impl Store<'_> {
    fn root(&self) -> PathBuf {
        self.home.join("backups")
    }

    fn lock(&self) -> Result<File, String> {
        let root = self.root();
        let lock = (|| {
            if !exists_as(&root, true)? {
                DirBuilder::new()
                    .mode(0o700)
                    .recursive(true)
                    .create(&root)?;
            }
            fs::set_permissions(&root, fs::Permissions::from_mode(0o700))?;
            let path = root.join(".lock");
            exists_as(&path, false)?;
            OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(false)
                .mode(0o600)
                .open(path)
        })()
        .map_err(|e| format!("无法准备备份目录：{e}"))?;
        lock.try_lock()
            .map_err(|e| format!("无法锁定备份目录：{e}"))?;
        Ok(lock)
    }

    fn named(&self, name: &str) -> Result<PathBuf, String> {
        if !valid_name(name) {
            return Err("备份名称无效".into());
        }
        let path = self.root().join(name);
        match exists_as(&path, true) {
            Ok(true) => Ok(path),
            Ok(false) => Err("备份不存在".into()),
            Err(e) => Err(format!("无法打开备份：{e}")),
        }
    }

    fn list(&self) -> io::Result<String> {
        let root = self.root();
        if !exists_as(&root, true)? {
            return Ok(String::new());
        }
        let mut rows = Vec::new();
        for entry in fs::read_dir(&root)? {
            let entry = entry?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if !valid_name(&name) || !entry.file_type()?.is_dir() {
                continue;
            }
            let result: io::Result<_> = (|| {
                let modified = entry.metadata()?.modified()?;
                let time = modified.duration_since(UNIX_EPOCH).unwrap_or_default();
                let count = fs::read_dir(entry.path())?.try_fold(0, |count, item| {
                    item.map(|item| {
                        count + usize::from(!item.file_name().to_string_lossy().starts_with('.'))
                    })
                })?;
                Ok((time, name, count))
            })();
            match result {
                Ok(row) => rows.push(row),
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue, // Concurrent deletion.
                Err(e) => return Err(e),
            }
        }
        rows.sort_unstable_by(|a, b| b.cmp(a));
        let mut output = String::new();
        for (time, name, count) in rows {
            use std::fmt::Write;
            let _ = writeln!(output, "{name}\t{}\t{count}", time.as_secs());
        }
        Ok(output)
    }

    fn save(&self, values: &Config, exact: bool) -> io::Result<String> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let suffix = if exact { "-pre-restore" } else { "" };
        let name = format!(
            "snapshot-{}-{:09}{suffix}",
            now.as_secs(),
            now.subsec_nanos()
        );
        let root = self.root();
        let final_path = root.join(&name);
        if exists_as(&final_path, true)? {
            return Err(io::Error::new(io::ErrorKind::AlreadyExists, "备份名称冲突"));
        }
        let staged = loop {
            let path = temp_path(&root);
            match DirBuilder::new().mode(0o700).create(&path) {
                Ok(()) => break path,
                Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            }
        };
        let result = (|| {
            for (field, value) in FIELDS.iter().zip(values) {
                if let Some(value) = value {
                    write_new(&staged.join(field), value)?;
                }
            }
            if exact {
                write_new(&staged.join(EXACT), b"")?;
            }
            fs::rename(&staged, final_path)
        })();
        if result.is_err() {
            let _ = fs::remove_dir_all(staged);
        }
        result.map(|()| name)
    }

    fn restore(
        &self,
        name: &str,
        mut apply: impl FnMut(&Path, Option<&[u8]>) -> io::Result<()>,
    ) -> Result<(String, &'static str), String> {
        let source = self.named(name)?;
        let desired = read_config(&source)?;
        let exact =
            exists_as(&source.join(EXACT), false).map_err(|e| format!("无法读取快照标记：{e}"))?;
        let before = read_config(self.home).map_err(|e| format!("无法创建恢复前快照：{e}"))?;
        let legacy =
            exists_as(self.legacy, false).map_err(|e| format!("无法读取旧版配置副本：{e}"))?;
        let snapshot = self
            .save(&before, true)
            .map_err(|e| format!("无法创建恢复前快照，配置未更改：{e}"))?;

        let mut applied = Vec::new();
        let result = (|| {
            for (i, field) in FIELDS.iter().enumerate() {
                if !exact && desired[i].is_none() && *field != "props_off" {
                    continue;
                }
                // Old readers may observe a rename even when the submitted bytes match.
                apply(&self.home.join(field), desired[i].as_deref()).map_err(|e| (*field, e))?;
                applied.push(i);
            }
            if legacy && (exact || desired[0].is_some()) {
                apply(self.legacy, desired[0].as_deref()).map_err(|e| ("旧版配置副本", e))?;
            }
            Ok(())
        })();
        if let Err((field, cause)) = result {
            let stuck: Vec<_> = applied
                .into_iter()
                .rev()
                .filter_map(|i| {
                    apply(&self.home.join(FIELDS[i]), before[i].as_deref())
                        .err()
                        .map(|_| FIELDS[i])
                })
                .collect();
            let state = if stuck.is_empty() {
                "配置已保留".into()
            } else {
                format!("以下项未能回退：{}", stuck.join("、"))
            };
            return Err(format!(
                "恢复 {field} 失败：{cause}。{state}。恢复前快照：{snapshot}"
            ));
        }
        let refresh_identity = match (exact, desired[0].is_some()) {
            (_, true) => "write",
            (true, false) => "clear",
            (false, false) => "keep",
        };
        Ok((snapshot, refresh_identity))
    }

    fn run(&self, action: &str, arg: &str) -> Result<String, String> {
        if action == "v4-backups" {
            return self.list().map_err(|e| format!("无法读取备份目录：{e}"));
        }
        let _lock = self.lock()?;
        match action {
            "v4-backup-create" => {
                let values = read_config(self.home)?;
                let name = self
                    .save(&values, false)
                    .map_err(|e| format!("创建备份失败：{e}"))?;
                Ok(format!(
                    "created=1\nname={name}\nfiles={}\n",
                    values.iter().flatten().count()
                ))
            }
            "v4-backup-restore" => {
                let (snapshot, refresh_identity) = self.restore(arg, replace)?;
                Ok(format!(
                    "restored=1\nname={arg}\npre_restore={snapshot}\nrefresh_identity={refresh_identity}\n"
                ))
            }
            "v4-backup-delete" => {
                fs::remove_dir_all(self.named(arg)?).map_err(|e| format!("删除备份失败：{e}"))?;
                Ok(format!("deleted=1\nname={arg}\n"))
            }
            _ => unreachable!(),
        }
    }
}

fn write_new(path: &Path, bytes: &[u8]) -> io::Result<()> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?
        .write_all(bytes)
}

pub fn run(action: &str, arg: &str) {
    let store = Store {
        home: Path::new(HOME),
        legacy: Path::new("/data/adb/keylens-identity.prop"),
    };
    match store.run(action, arg) {
        Ok(output) => super::emit(&output),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let root = loop {
                let path = temp_path(&std::env::temp_dir());
                match DirBuilder::new().mode(0o700).create(&path) {
                    Ok(()) => break path,
                    Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
                    Err(e) => panic!("{e}"),
                }
            };
            fs::create_dir_all(root.join("backups/20261128-120001")).unwrap();
            for (path, contents) in [
                ("identity.prop", "before"),
                ("targets", "before-targets"),
                ("props_off", ""),
                ("backups/20261128-120001/identity.prop", "after"),
                ("backups/20261128-120001/targets", "after-targets"),
                ("backups/20261128-120001/ever", "after-ever"),
            ] {
                fs::write(root.join(path), contents).unwrap();
            }
            Self(root)
        }

        fn runtime<'a>(&'a self, legacy: &'a Path) -> Store<'a> {
            Store {
                home: &self.0,
                legacy,
            }
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const OLD: &str = "20261128-120001";

    #[test]
    fn legacy_backup_restores_and_undo_removes_new_files() {
        let fixture = Fixture::new();
        let legacy = fixture.0.join("legacy.prop");
        fs::write(&legacy, b"before").unwrap();
        let store = fixture.runtime(&legacy);
        let created = store.run("v4-backup-create", "").unwrap();
        assert!(created.ends_with("files=3\n"));
        let restored = store.run("v4-backup-restore", OLD).unwrap();
        let pre = restored
            .lines()
            .find_map(|line| line.strip_prefix("pre_restore="))
            .unwrap();
        assert_eq!(fs::read(&legacy).unwrap(), b"after");
        assert!(!fixture.0.join("props_off").exists());
        assert_eq!(fs::read(fixture.0.join("ever")).unwrap(), b"after-ever");
        assert!(store
            .list()
            .unwrap()
            .lines()
            .any(|line| line.starts_with(pre) && line.ends_with("\t3")));
        store.run("v4-backup-restore", pre).unwrap();
        assert_eq!(fs::read(&legacy).unwrap(), b"before");
        assert!(fixture.0.join("props_off").exists());
        assert!(!fixture.0.join("ever").exists());
        store.run("v4-backup-delete", pre).unwrap();
        assert!(!store.root().join(pre).exists());
    }

    #[test]
    fn malformed_snapshot_and_live_files_stop_before_writes() {
        let fixture = Fixture::new();
        let legacy = fixture.0.join("legacy.prop");
        let store = fixture.runtime(&legacy);
        let invalid = store.root().join(OLD).join("targets");
        fs::remove_file(&invalid).unwrap();
        fs::create_dir(&invalid).unwrap();
        let err = store.run("v4-backup-restore", OLD).unwrap_err();
        assert!(err.contains("无法读取配置项 targets"));
        fs::remove_dir(&invalid).unwrap();
        fs::create_dir(fixture.0.join("ever")).unwrap();
        let err = store.run("v4-backup-restore", OLD).unwrap_err();
        assert!(err.contains("无法创建恢复前快照"));
        assert_eq!(
            fs::read(fixture.0.join("identity.prop")).unwrap(),
            b"before"
        );
        assert_eq!(store.list().unwrap().lines().count(), 1);
    }

    #[test]
    fn failed_apply_rolls_back_and_reports_failed_rollback() {
        for fail_rollback in [false, true] {
            let fixture = Fixture::new();
            let legacy = fixture.0.join("legacy.prop");
            let store = fixture.runtime(&legacy);
            let _lock = store.lock().unwrap();
            let err = store
                .restore(OLD, |path, bytes| {
                    if path.ends_with("targets") || (fail_rollback && bytes == Some(b"before")) {
                        return Err(io::Error::other("injected failure"));
                    }
                    replace(path, bytes)
                })
                .unwrap_err();
            let snapshot = err.split_once("恢复前快照：").unwrap().1;
            assert_eq!(
                fs::read(store.root().join(snapshot).join("identity.prop")).unwrap(),
                b"before"
            );
            assert_eq!(
                fs::read(fixture.0.join("targets")).unwrap(),
                b"before-targets"
            );
            let identity = fs::read(fixture.0.join("identity.prop")).unwrap();
            if fail_rollback {
                assert_eq!(identity, b"after");
                assert!(err.contains("未能回退：identity.prop"));
            } else {
                assert_eq!(identity, b"before");
                assert!(err.contains("配置已保留"));
            }
        }
    }

    #[test]
    fn deletion_respects_writer_lock_and_hidden_dirs_stay_hidden() {
        let fixture = Fixture::new();
        let legacy = fixture.0.join("legacy.prop");
        let store = fixture.runtime(&legacy);
        let lock = store.lock().unwrap();
        fs::create_dir(store.root().join(".pending.abandoned")).unwrap();
        assert!(store
            .run("v4-backup-delete", OLD)
            .unwrap_err()
            .contains("无法锁定"));
        assert_eq!(store.list().unwrap().lines().count(), 1);
        drop(lock);
        store.run("v4-backup-delete", OLD).unwrap();
        assert_eq!(store.list().unwrap(), "");
    }
}
