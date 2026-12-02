//! 按应用身份覆盖：`profiles/<包名>.prop`。
//!
//! 只影响身份层（Build / 属性）看到的机型，不影响证词：TA 永远用全局身份。
//! 覆盖优先级：profile > 全局 identity.prop > 身份层作用域。

use std::fs;
use std::path::PathBuf;

use crate::error::{Error, Result};
use crate::paths::Paths;
use crate::state;

/// 能写进 profile 的键：身份展示键 + 伪装开关 + 由指纹派生的 build 键。
pub const ALLOWED: &[&str] = &[
    "FINGERPRINT",
    "MANUFACTURER",
    "MODEL",
    "SECURITY_PATCH",
    "OS_VERSION",
    "OS_PATCH",
    "VENDOR_PATCH",
    "BOOT_PATCH",
    "DEVICE_INITIAL_SDK_INT",
    "PROP_OVERRIDES",
    "spoofBuild",
    "spoofProps",
    "spoofVendingBuild",
    "spoofVendingSdk",
    "spoofVendingFinger",
    "spoofSignature",
    "BRAND",
    "PRODUCT",
    "DEVICE",
    "RELEASE",
    "ID",
    "INCREMENTAL",
    "TYPE",
    "TAGS",
];

/// 包名只允许字母数字、点、下划线：既挡目录穿越，也挡 shell 里不该出现的字符。
/// 至少两段（`com.foo`），不允许首尾点或连续点。
pub fn valid_pkg(pkg: &str) -> bool {
    if pkg.is_empty() || pkg.len() > 128 || !pkg.contains('.') {
        return false;
    }
    if pkg.starts_with('.') || pkg.ends_with('.') || pkg.contains("..") {
        return false;
    }
    pkg.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
}

fn dir(paths: &Paths) -> PathBuf {
    paths.file("profiles_dir")
}

fn path(paths: &Paths, pkg: &str) -> PathBuf {
    dir(paths).join(format!("{pkg}.prop"))
}

fn check(pkg: &str) -> Result<()> {
    if valid_pkg(pkg) {
        Ok(())
    } else {
        Err(Error::Usage(format!(
            "包名不合法：{pkg:?}（只接受 com.example.app 这种字母数字点下划线）"
        )))
    }
}

/// 读一个应用的覆盖键值（没有文件就是空）。
pub fn get(paths: &Paths, pkg: &str) -> Vec<(String, String)> {
    let map = state::read_kv(&path(paths, pkg));
    let mut out: Vec<(String, String)> = map
        .into_iter()
        .filter(|(k, _)| ALLOWED.contains(&k.as_str()))
        .collect();
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// 列出全部覆盖（按包名排序）。文件读不出来就跳过，不让一个坏文件拖垮整页。
pub fn list(paths: &Paths) -> Vec<(String, Vec<(String, String)>)> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(dir(paths)) else {
        return out;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(pkg) = name.strip_suffix(".prop") else {
            continue;
        };
        if !valid_pkg(pkg) {
            continue;
        }
        let fields = get(paths, pkg);
        if !fields.is_empty() {
            out.push((pkg.to_string(), fields));
        }
    }
    out.sort_by(|a, b| a.0.cmp(&b.0));
    out
}

/// 写覆盖：`text` 是 KEY=VALUE 行。返回写入的字段数。
///
/// 带 FINGERPRINT 时顺带补派生键（BRAND/PRODUCT/DEVICE/…），否则 native 侧
/// 会沿用全局身份的派生值，指纹和 brand 对不上，检测器一眼看穿。
pub fn save(paths: &Paths, pkg: &str, text: &str) -> Result<usize> {
    check(pkg)?;
    let mut pairs: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        let line = line.trim_end_matches('\r').trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (key, val) = line
            .split_once('=')
            .ok_or_else(|| Error::Usage(format!("profile 行缺少 =：{line:?}")))?;
        if !ALLOWED.contains(&key) {
            return Err(Error::Usage(format!("profile 不支持的键：{key}")));
        }
        if val.chars().any(|c| c.is_control()) {
            return Err(Error::Usage(format!("{key} 里有控制字符")));
        }
        if pairs.iter().any(|(k, _)| k == key) {
            continue;
        }
        pairs.push((key.to_string(), val.trim().to_string()));
    }
    if pairs.is_empty() {
        return Err(Error::Usage("profile 内容是空的".into()));
    }
    if let Some((_, fp)) = pairs.iter().find(|(k, _)| k == "FINGERPRINT") {
        if fp.is_empty() {
            return Err(Error::Usage("FINGERPRINT 不能为空".into()));
        }
        for (key, val) in derive(fp) {
            if !pairs.iter().any(|(k, _)| k == key) {
                pairs.push((key.to_string(), val));
            }
        }
    }
    pairs.sort_by(|a, b| a.0.cmp(&b.0));
    let body: String = pairs.iter().map(|(k, v)| format!("{k}={v}\n")).collect();
    state::ensure_dir_private(&dir(paths)).map_err(|e| Error::io("创建 profiles 目录", e))?;
    let target = path(paths, pkg);
    if target.exists() {
        let _ = fs::copy(&target, target.with_extension("prop.bak"));
    }
    state::write_atomic(&target, body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 profile", e))?;
    Ok(pairs.len())
}

/// 删掉一个覆盖，返回是否真的删了。
pub fn remove(paths: &Paths, pkg: &str) -> Result<bool> {
    check(pkg)?;
    let target = path(paths, pkg);
    if !target.exists() {
        return Ok(false);
    }
    fs::remove_file(&target).map_err(|e| Error::io("删 profile", e))?;
    Ok(true)
}

/// 由指纹拆出 build 派生键（与 native 的 `derive_from_fingerprint` 同构）：
/// `brand/product/device:release/id/incremental:type/tags`。
fn derive(fp: &str) -> Vec<(&'static str, String)> {
    inner(fp).unwrap_or_default()
}

fn inner(fp: &str) -> Option<Vec<(&'static str, String)>> {
    let c = fp.find(':')?;
    let mut head = fp[..c].split('/');
    let brand = head.next()?;
    let product = head.next()?;
    let device = head.next()?;
    let d = fp[c + 1..].find('/').map(|i| i + c + 1)?;
    let e = fp[d + 1..].find('/').map(|i| i + d + 1)?;
    let f = fp[e + 1..].find(':').map(|i| i + e + 1)?;
    let g = fp[f + 1..].find('/').map(|i| i + f + 1)?;
    Some(vec![
        ("BRAND", brand.to_string()),
        ("PRODUCT", product.to_string()),
        ("DEVICE", device.to_string()),
        ("RELEASE", fp[c + 1..d].to_string()),
        ("ID", fp[d + 1..e].to_string()),
        ("INCREMENTAL", fp[e + 1..f].to_string()),
        ("TYPE", fp[f + 1..g].to_string()),
        ("TAGS", fp[g + 1..].to_string()),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sandbox() -> Paths {
        let base = std::env::temp_dir().join(format!(
            "keylens-profiles-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .subsec_nanos()
        ));
        let _ = fs::remove_dir_all(&base);
        Paths {
            moddir: base.join("mod"),
            home: base.join("home"),
            ks: base.join("ks"),
        }
    }

    #[test]
    fn save_then_get_roundtrip() {
        let p = sandbox();
        let n = save(&p, "com.example.app", "MODEL=Pixel 10\nSECURITY_PATCH=2026-11-05\n").unwrap();
        assert_eq!(n, 2);
        let got = get(&p, "com.example.app");
        assert!(got.iter().any(|(k, v)| k == "MODEL" && v == "Pixel 10"));
        assert_eq!(list(&p).len(), 1);
        assert!(remove(&p, "com.example.app").unwrap());
        assert!(get(&p, "com.example.app").is_empty());
        assert!(!remove(&p, "com.example.app").unwrap());
    }

    #[test]
    fn fingerprint_gets_derived_fields() {
        let p = sandbox();
        save(
            &p,
            "com.example.app",
            "FINGERPRINT=google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys\n",
        )
        .unwrap();
        let got = get(&p, "com.example.app");
        assert!(got.iter().any(|(k, v)| k == "BRAND" && v == "google"));
        assert!(got.iter().any(|(k, v)| k == "PRODUCT" && v == "frankel_beta"));
        assert!(got.iter().any(|(k, v)| k == "DEVICE" && v == "frankel"));
        assert!(got.iter().any(|(k, v)| k == "ID" && v == "ZP11.261016.008"));
        assert!(got.iter().any(|(k, v)| k == "INCREMENTAL" && v == "16754936"));
        assert!(got.iter().any(|(k, v)| k == "TYPE" && v == "user"));
        assert!(got.iter().any(|(k, v)| k == "TAGS" && v == "release-keys"));
    }

    #[test]
    fn rejects_paths_and_unknown_keys() {
        let p = sandbox();
        assert!(!valid_pkg("../etc/passwd"));
        assert!(!valid_pkg("com..example"));
        assert!(!valid_pkg("nodot"));
        assert!(save(&p, "../evil", "MODEL=x\n").is_err());
        assert!(save(&p, "com.example.app", "IDENTITY_SCOPE=all\n").is_err());
        assert!(save(&p, "com.example.app", "MODEL=a\nMODEL=b\n").is_ok());
        assert_eq!(get(&p, "com.example.app").len(), 1);
    }
}
