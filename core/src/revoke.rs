//! keybox 吊销名单：拉 Google 的 attestation 状态表，把池里命中吊销的箱子隔离。
//!
//! 名单本身是一份 JSON：`{"entries":{"<serial hex>":{"reason":"KEY_COMPROMISE"}}}`。
//! 我们只关心「序列号命中」这件事——命中就说明这份 keybox 的某张证书已被 Google 废掉，
//! 继续用它出证会让 STRONG 直接掉，而且不会自愈。

use crate::error::Result;
use crate::json::J;
use crate::paths::Paths;
use crate::state;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const URL: &str = "https://android.googleapis.com/attestation/status";
/// 名单缓存新鲜度；管家六小时一轮，12 小时意味着每两轮拉一次。
const MAX_AGE_MS: i64 = 12 * 3600 * 1000;

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// 名单里的键是 hex 序列号；统一成小写、去前导零。
pub fn normalize_serial(s: &str) -> String {
    let t: String = s.chars().filter(|c| c.is_ascii_hexdigit()).collect::<String>().to_ascii_lowercase();
    let t = t.trim_start_matches('0').to_string();
    if t.is_empty() {
        "0".into()
    } else {
        t
    }
}

/// 从状态表文本里抠出所有序列号（只认 `"<hex>":` 这种键的位置）。
pub fn parse_status_keys(text: &str) -> std::collections::BTreeSet<String> {
    let mut out = std::collections::BTreeSet::new();
    let bytes: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] != '"' {
            i += 1;
            continue;
        }
        let start = i + 1;
        let mut j = start;
        while j < bytes.len() && bytes[j] != '"' {
            j += 1;
        }
        if j >= bytes.len() {
            break;
        }
        let token: String = bytes[start..j].iter().collect();
        let mut k = j + 1;
        while k < bytes.len() && bytes[k].is_whitespace() {
            k += 1;
        }
        let looks_hex = token.len() >= 4 && token.chars().all(|c| c.is_ascii_hexdigit());
        if looks_hex && k < bytes.len() && bytes[k] == ':' {
            out.insert(normalize_serial(&token));
        }
        i = j + 1;
    }
    out
}

fn millis_of(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn cache_is_fresh(p: &Path, now: i64) -> bool {
    let Ok(md) = fs::metadata(p) else { return false };
    let Ok(m) = md.modified() else { return false };

    now.saturating_sub(millis_of(m)) < MAX_AGE_MS
}

/// 拉一次名单进缓存；返回是否成功。
pub fn fetch(paths: &Paths) -> bool {
    let p = paths.file("revoke_cache");
    let tmp = p.with_extension("tmp");
    let ok = crate::net::command()
        .args(["--max-time", "20", "-o"])
        .arg(&tmp)
        .arg(URL)
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !ok || !tmp.exists() {
        let _ = fs::remove_file(&tmp);
        return false;
    }
    let ok = state::write_atomic(&p, &fs::read(&tmp).unwrap_or_default(), "root:root", 0o600, None).is_ok();
    let _ = fs::remove_file(&tmp);
    ok
}

/// 开机路径用：只用缓存、不联网。缓存过期就跳过——开机时网络可能还没起来，
/// curl 挂着只会把 boot late 拖慢；管家（6h）会在有条件时刷新。
pub fn run_cached(paths: &Paths) -> Result<J> {
    if !cache_is_fresh(&paths.file("revoke_cache"), now_ms()) {
        let mut d = J::obj();
        d.boolean("skipped", true)
            .str("reason", "吊销名单缓存过期，等管家刷新");
        return Ok(d);
    }
    run(paths, false)
}

pub fn run(paths: &Paths, force: bool) -> Result<J> {
    let now = now_ms();
    let cache = paths.file("revoke_cache");
    let mut network = "cache";
    if force || !cache_is_fresh(&cache, now) {
        network = if fetch(paths) { "fetched" } else if cache.exists() { "cache-fallback" } else { "unavailable" };
    }
    let text = fs::read_to_string(&cache).unwrap_or_default();
    let keys = parse_status_keys(&text);

    let dir = paths.file("pool_dir");
    let dead = dir.join("revoked");
    let active = crate::keybox::active_name_public(paths);
    let mut revoked = Vec::new();
    let mut checked = 0usize;
    let mut active_revoked = false;
    if !keys.is_empty() {
        let mut rest = Vec::new();
        let mut dirty = false;
        for e in crate::keybox::pool(paths) {
            let path = dir.join(&e.name);
            let Ok(bytes) = fs::read(&path) else {
                rest.push(e);
                continue;
            };
            checked += 1;
            let chain = crate::x509::analyze_xml(&String::from_utf8_lossy(&bytes));
            // 根证书自己的序列号也可能在名单里，命中同样算废。
            let hit = chain.serials.iter().any(|s| keys.contains(s));
            if !hit {
                rest.push(e);
                continue;
            }
            if active.as_deref() == Some(e.name.as_str()) {
                // 生效中的那份不挪：先留着当「当前箱」，下面立刻换箱；换不掉才等下次 boot late。
                active_revoked = true;
                revoked.push(format!("{}(active)", e.name));
                rest.push(e);
                continue;
            }
            if fs::create_dir_all(&dead).is_ok() {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&dead, fs::Permissions::from_mode(0o700));
                if fs::rename(&path, dead.join(&e.name)).is_ok() {
                    revoked.push(e.name.clone());
                    dirty = true;
                    continue;
                }
            }
            rest.push(e);
        }
        if dirty {
            if let Err(e) = crate::keybox::write_manifest_public(paths, &rest) {
                let _ = crate::boot::log(paths, &format!("revoke: 重写 manifest 失败：{}", e.code()));
            }
        }
    }

    // 生效中的箱子已被吊销：别等下一次 boot late（最长 6 小时），池里有备用的就现在换。
    // 换箱会重启 GMS/Vending，下一次出证就用新链；没有备用就把话说清楚。
    let mut rotated: Option<String> = None;
    let mut rotate_error: Option<String> = None;
    if active_revoked {
        match crate::keybox::rotate_to_best(paths) {
            Ok(name) => rotated = name,
            Err(e) => rotate_error = Some(e.code().to_string()),
        }
    }

    let mut j = J::obj();
    j.str("network", network).uint("checked", checked as u64).uint("list", keys.len() as u64);
    j.arr_with("revoked", |a| {
        for n in &revoked {
            a.push_str(n);
        }
    });
    if let Some(name) = &rotated {
        j.str("rotated", name);
    }
    if let Some(code) = &rotate_error {
        j.str("rotate_error", code);
    }
    let summary = if rotated.is_some() {
        "生效中的箱子已吊销，已立刻换到备用箱（GMS/商店已重启）"
    } else if active_revoked && rotate_error.is_some() {
        "生效中的箱子已吊销，换箱失败，去放一份新 keybox"
    } else if active_revoked {
        "生效中的箱子已吊销，池里没有可换的箱子，去放一份新 keybox"
    } else if revoked.is_empty() {
        "池里没有命中吊销的证书"
    } else {
        "命中吊销的箱子已隔离到 keyboxes/revoked/"
    };
    j.str("summary", summary);
    Ok(j)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serials_are_normalized() {
        assert_eq!(normalize_serial("00AB"), "ab");
        assert_eq!(normalize_serial("0000"), "0");
        assert_eq!(normalize_serial("7f:3a"), "7f3a");
    }

    #[test]
    fn status_keys_only_from_key_positions() {
        let text = r#"{"entries":{"9a0b1c":{"reason":"KEY_COMPROMISE","status":"REVOKED"},"00ff":{"reason":"UNSPECIFIED"}},"entries2":{}}"#;
        let keys = parse_status_keys(text);
        assert!(keys.contains("9a0b1c"));
        assert!(keys.contains("ff"));
        assert!(!keys.contains("reason"));
        assert_eq!(keys.len(), 2);
    }
}
