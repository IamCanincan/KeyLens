//! 按包名的身份配置：一个应用一套身份，覆盖全局 `identity.prop` 里同名的键。
//!
//! 真源是 `profiles/<包名>.prop`（一个 `KEY=VALUE` 文件），身份层的 companion 会把它们
//! 以 `profile.<包名>.<KEY>=<VALUE>` 的形式随配置一起下发给应用进程——应用进程读不到
//! `/data/adb`，只能靠 companion 代读。

use std::fs;
use std::path::Path;

use crate::error::{Error, Result};
use crate::identity;
use crate::json::J;
use crate::paths::Paths;
use crate::state;

/// 包名限制：必须是 `a.b` 形状，避免路径穿越。
pub fn check_pkg(pkg: &str) -> Result<String> {
    let ok = !pkg.is_empty()
        && pkg.len() <= 200
        && pkg.contains('.')
        && !pkg.starts_with('.')
        && pkg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_');
    if !ok {
        return Err(Error::Usage(format!("包名不合法：{pkg}")));
    }
    Ok(pkg.to_string())
}

fn path_of(paths: &Paths, pkg: &str) -> std::path::PathBuf {
    paths.file("profiles_dir").join(format!("{pkg}.prop"))
}

/// 目录里已有的配置文件名（去掉 `.prop`），按字典序。
pub fn list(paths: &Paths) -> Vec<String> {
    let dir = paths.file("profiles_dir");
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(&dir) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if let Some(pkg) = name.strip_suffix(".prop") {
                out.push(pkg.to_string());
            }
        }
    }
    out.sort();
    out
}

pub fn pairs(paths: &Paths, pkg: &str) -> Vec<(String, String)> {
    state::read_kv(&path_of(paths, pkg))
        .into_iter()
        .collect()
}

pub fn run_list(paths: &Paths) -> Result<J> {
    let mut out = J::obj();
    let names = list(paths);
    out.uint("count", names.len() as u64);
    out.arr_with("profiles", |arr| {
        for pkg in &names {
            let n = pairs(paths, pkg).len();
            let mut o = J::obj();
            o.str("pkg", pkg).uint("keys", n as u64);
            arr.push_raw(&o.finish());
        }
    });
    Ok(out)
}

pub fn run_show(paths: &Paths, pkg: &str) -> Result<J> {
    let pkg = check_pkg(pkg)?;
    let kv = pairs(paths, &pkg);
    let mut out = J::obj();
    out.str("pkg", &pkg).uint("keys", kv.len() as u64);
    out.arr_with("fields", |arr| {
        for (k, v) in &kv {
            let mut o = J::obj();
            o.str("key", k).str("value", v);
            arr.push_raw(&o.finish());
        }
    });
    Ok(out)
}

/// 保存：`data=<b64 的 KEY=VALUE 行>` 或直接 `FINGERPRINT=…`；只允许身份层认识的键。
pub fn run_save(paths: &Paths, pkg: &str, pairs: &[(String, String)]) -> Result<J> {
    let pkg = check_pkg(pkg)?;
    if pairs.is_empty() {
        return Err(Error::Usage(
            "profile-save 需要 data=<b64> 或至少一个 KEY=VALUE".into(),
        ));
    }
    let mut body = String::new();
    for (k, v) in pairs {
        if !identity::ALLOWED.contains(&k.as_str()) {
            return Err(Error::Usage(format!("不认识的键：{k}")));
        }
        body.push_str(&format!("{k}={v}\n"));
    }
    state::ensure_dir_private(&paths.file("profiles_dir"))
        .map_err(|e| Error::io("建 profiles 目录", e))?;
    let path = path_of(paths, &pkg);
    state::write_atomic(&path, body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 profile", e))?;
    let mut out = J::obj();
    out.boolean("saved", true)
        .str("pkg", &pkg)
        .uint("keys", pairs.len() as u64);
    Ok(out)
}

pub fn run_delete(paths: &Paths, pkg: &str) -> Result<J> {
    let pkg = check_pkg(pkg)?;
    let path = path_of(paths, &pkg);
    let existed = path.exists();
    if existed {
        fs::remove_file(&path).map_err(|e| Error::io("删 profile", e))?;
    }
    let mut out = J::obj();
    out.boolean("deleted", existed).str("pkg", &pkg);
    Ok(out)
}

/// 身份层下发用：把每个 profile 摊平成 `profile.<包名>.<KEY>=<VALUE>` 行。
pub fn companion_lines(paths: &Paths) -> String {
    let mut out = String::new();
    let dir = paths.file("profiles_dir");
    if !Path::new(&dir).is_dir() {
        return out;
    }
    for pkg in list(paths).iter().take(64) {
        for (k, v) in pairs(paths, pkg) {
            if v.is_empty() {
                continue;
            }
            out.push_str(&format!("profile.{pkg}.{k}={v}\n"));
            if out.len() > 64 * 1024 {
                return out;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal() {
        assert!(check_pkg("../etc/passwd").is_err());
        assert!(check_pkg("com..evil").is_ok());
        assert!(check_pkg("nodot").is_err());
    }

    #[test]
    fn companion_lines_flatten_profiles() {
        let tmp = std::env::temp_dir().join(format!("kl-prof-{}", std::process::id()));
        let paths = Paths {
            moddir: tmp.join("mod"),
            home: tmp.join("home"),
            ks: tmp.join("ks"),
        };
        state::ensure_dir_private(&paths.file("profiles_dir")).unwrap();
        state::write_atomic(
            &paths.file("profiles_dir").join("com.example.app.prop"),
            b"MODEL=Pixel 10\n",
            "root:root",
            0o600,
            None,
        )
        .unwrap();
        let lines = companion_lines(&paths);
        assert!(lines.contains("profile.com.example.app.MODEL=Pixel 10"), "{lines}");
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
