//! 身份指纹源：拉取候选清单、挑一份可用身份、写回 `identity.prop`。
//!
//! 主流方案（PIF 一类）靠云端指纹库让机型与安全补丁不过期；这里的对应实现是
//! `identity-refresh`：候选清单进 `identity.cache`，按「系统大版本一致、补丁不晚于
//! 今天、不与指纹自身矛盾」筛掉明显不可用的，再挑补丁最新的那份写回。
//! 网络失败时退回缓存（结果里标 `stale`），连缓存都没有就保持现状——
//! 身份写错比写旧更糟。

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;

/// 默认刷新周期；`IDENTITY_REFRESH_DAYS` 为 0 表示只在手动调用时刷新。
pub const DEFAULT_DAYS: i64 = 7;

/// 缓存文件第一行记下来源，换了 URL 就不会误用旧来源的清单。
const CACHE_HEADER: &str = "# keylens identity source: ";

/// 写回身份时只认这些键（与 `identity::ALLOWED` 对齐）。机型与补丁级别由
/// 指纹和 SECURITY_PATCH 推导，不再单独落盘。
const WRITE_KEYS: &[&str] = &["FINGERPRINT", "SECURITY_PATCH"];

/// 身份指纹拆出来的字段：brand/product/device 与系统版本段。
///
/// 版本段不总是数字：正式包是 `:17/`，预览包是 `:CANARY/`。数字的能直接对系统
/// 大版本；代号只能跟「当前身份同一列车」比，否则无从判断，一律不收。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FpParts {
    pub brand: String,
    pub product: String,
    pub device: String,
    pub release: Option<u32>,
    pub release_name: String,
}

/// `google/frankel_beta/frankel:17/BP1A/1:user/release-keys` → 四段。
pub fn parse_fp(fp: &str) -> Option<FpParts> {
    let parts: Vec<&str> = fp.split('/').collect();
    // brand/product/device:release/id/incremental:type/tags —— 正好六段
    if parts.len() != 6 {
        return None;
    }
    let (device, version) = parts[2].split_once(':')?;
    let (incremental, kind) = parts[4].split_once(':')?;
    let release_name = version.trim().to_string();
    if parts[0].is_empty()
        || parts[1].is_empty()
        || device.is_empty()
        || release_name.is_empty()
        || parts[3].is_empty()
        || incremental.is_empty()
        || kind.is_empty()
        || parts[5].is_empty()
    {
        return None;
    }
    let release = if release_name.chars().all(|c| c.is_ascii_digit()) {
        Some(release_name.parse::<u32>().ok()?)
    } else {
        None
    };
    Some(FpParts {
        brand: parts[0].to_string(),
        product: parts[1].to_string(),
        device: device.to_string(),
        release,
        release_name,
    })
}

/// 解析候选清单：PIF 风格 JSON（对象 / 数组 / `{"fingerprints":[…]}` 都认）
/// 或「KEY=VALUE 行、空行分段」的 prop 风格。键统一转大写。
pub fn parse_entries(body: &str) -> Vec<BTreeMap<String, String>> {
    let mut entries = if body.as_bytes().contains(&b'{') {
        scan_json(body)
    } else {
        parse_blocks(body)
    };
    entries.retain(|m| m.get("FINGERPRINT").map(|v| !v.trim().is_empty()).unwrap_or(false));
    for m in &mut entries {
        if let Some(v) = m.remove("FIRST_API_LEVEL") {
            m.entry("DEVICE_INITIAL_SDK_INT".to_string()).or_insert(v);
        }
    }
    entries
}

fn skip_ws(b: &[u8], mut i: usize) -> usize {
    while i < b.len() && (b[i] == b' ' || b[i] == b'\t' || b[i] == b'\n' || b[i] == b'\r') {
        i += 1;
    }
    i
}

fn read_string(b: &[u8], start: usize) -> Option<(String, usize)> {
    let mut out: Vec<u8> = Vec::new();
    let mut i = start + 1;
    while i < b.len() {
        match b[i] {
            b'\\' if i + 1 < b.len() => {
                let c = b[i + 1];
                out.push(match c {
                    b'n' => b'\n',
                    b't' => b'\t',
                    b'r' => b'\r',
                    other => other,
                });
                i += 2;
            }
            b'"' => return Some((String::from_utf8_lossy(&out).into_owned(), i + 1)),
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    None
}

fn skip_scalar(b: &[u8], start: usize) -> usize {
    let mut i = start;
    while i < b.len() && b[i] != b',' && b[i] != b'}' && b[i] != b']' {
        i += 1;
    }
    i
}

/// 递归扫 JSON：对象收本层字符串键值并继续走进嵌套值，数组逐个元素扫。
/// 这样 `[{…}]`、`{"fingerprints":[{…}]}`、`{"a":{"b":1}}` 里该收的条目都能收到。
fn walk_value(b: &[u8], start: usize, out: &mut Vec<BTreeMap<String, String>>) -> usize {
    if start >= b.len() {
        return b.len();
    }
    match b[start] {
        b'{' => {
            let mut map = BTreeMap::new();
            let mut i = start + 1;
            while i < b.len() {
                match b[i] {
                    b'}' => {
                        i += 1;
                        break;
                    }
                    b'"' => {
                        let Some((key, after_key)) = read_string(b, i) else {
                            return b.len();
                        };
                        let j = skip_ws(b, after_key);
                        if j < b.len() && b[j] == b':' {
                            let k = skip_ws(b, j + 1);
                            if k < b.len() {
                                if b[k] == b'"' {
                                    if let Some((val, after_val)) = read_string(b, k) {
                                        map.insert(key.to_ascii_uppercase(), val);
                                        i = after_val;
                                        continue;
                                    }
                                    return b.len();
                                }
                                if b[k] == b'{' || b[k] == b'[' {
                                    i = walk_value(b, k, out);
                                    continue;
                                }
                                // 数字/布尔（`"DEVICE_INITIAL_SDK_INT": 36`）也收成字符串，
                                // 指纹目录里首次 API 就是数字。
                                let end = skip_scalar(b, k);
                                let raw = String::from_utf8_lossy(&b[k..end]).trim().to_string();
                                if !raw.is_empty() && raw != "null" {
                                    map.insert(key.to_ascii_uppercase(), raw);
                                }
                                i = end;
                                continue;
                            }
                        }
                        i = after_key;
                    }
                    _ => i += 1,
                }
            }
            if !map.is_empty() {
                out.push(map);
            }
            i
        }
        b'[' => {
            let mut i = start + 1;
            while i < b.len() {
                match b[i] {
                    b']' => return i + 1,
                    b',' | b' ' | b'\t' | b'\n' | b'\r' => i += 1,
                    _ => {
                        let next = walk_value(b, i, out);
                        i = if next > i { next } else { i + 1 };
                    }
                }
            }
            b.len()
        }
        b'"' => read_string(b, start).map(|(_, next)| next).unwrap_or(b.len()),
        _ => skip_scalar(b, start),
    }
}

fn scan_json(body: &str) -> Vec<BTreeMap<String, String>> {
    let b = body.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let next = walk_value(b, i, &mut out);
        i = if next > i { next } else { i + 1 };
    }
    out
}

fn parse_blocks(body: &str) -> Vec<BTreeMap<String, String>> {
    let mut out = Vec::new();
    let mut cur: BTreeMap<String, String> = BTreeMap::new();
    for raw in body.lines() {
        let line = raw.trim().trim_start_matches('\u{feff}');
        if line.is_empty() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        let k = k.trim().to_ascii_uppercase();
        if k.is_empty() {
            continue;
        }
        cur.insert(k, v.trim().trim_matches('"').to_string());
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b[..4].iter().all(|c| c.is_ascii_digit())
        && b[5..7].iter().all(|c| c.is_ascii_digit())
        && b[8..].iter().all(|c| c.is_ascii_digit())
}

struct Valid {
    fp: String,
    parts: FpParts,
    sp: String,
}

/// 单条候选能不能用：指纹自洽、大版本对得上、补丁日期不像伪造。
fn valid_entry(
    m: &BTreeMap<String, String>,
    os_major: Option<u32>,
    current: Option<&FpParts>,
    today: &str,
) -> Option<Valid> {
    let fp = m.get("FINGERPRINT")?.trim();
    let parts = parse_fp(fp)?;
    match (parts.release, os_major) {
        // 正式包：版本段就是大版本，必须一致。
        (Some(have), Some(want)) if have != want => return None,
        // 预览包（:CANARY/）：只能跟当前身份同一列车才可信。
        (None, _) => {
            let same_train = current
                .map(|c| {
                    c.release.is_none()
                        && c.release_name.eq_ignore_ascii_case(&parts.release_name)
                })
                .unwrap_or(false);
            if !same_train {
                return None;
            }
        }
        _ => {}
    }
    // 清单里若另外标了品牌/产品/设备，必须和指纹本身一致（防止拼接出来的怪条目）。
    for (key, want) in [
        ("BRAND", &parts.brand),
        ("PRODUCT", &parts.product),
        ("DEVICE", &parts.device),
    ] {
        if let Some(v) = m.get(key) {
            if !v.trim().eq_ignore_ascii_case(want) {
                return None;
            }
        }
    }
    let sp = m
        .get("SECURITY_PATCH")
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    if !sp.is_empty() && (!is_date(&sp) || sp.as_str() > today) {
        return None;
    }
    Some(Valid {
        fp: fp.to_string(),
        parts,
        sp,
    })
}

/// 选身份：补丁最新的优先，同设备其次，最后按指纹字典序保证结果稳定。
/// 返回（选中的字段表，可用候选数）。
pub fn select(
    entries: &[BTreeMap<String, String>],
    current_fp: Option<&str>,
    os_major: Option<u32>,
    today: &str,
) -> Option<(BTreeMap<String, String>, usize)> {
    let current = current_fp.and_then(parse_fp);
    let current_device = current.as_ref().map(|p| p.device.clone());
    let mut usable: Vec<(BTreeMap<String, String>, String, bool)> = Vec::new();
    for m in entries {
        let Some(v) = valid_entry(m, os_major, current.as_ref(), today) else { continue };
        let same_device = current_device.as_deref() == Some(v.parts.device.as_str());
        let mut fields = m.clone();
        fields.insert("FINGERPRINT".to_string(), v.fp.clone());
        // 清单没给 OS_VERSION 就按指纹的大版本补（17 → 170000）；预览包不补。
        let has_osv = fields
            .get("OS_VERSION")
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        if !has_osv {
            if let Some(rel) = v.parts.release {
                fields.insert("OS_VERSION".to_string(), format!("{rel}0000"));
            }
        }
        usable.push((fields, v.sp, same_device));
    }
    if usable.is_empty() {
        return None;
    }
    let count = usable.len();
    usable.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then(b.2.cmp(&a.2))
            .then_with(|| a.0.get("FINGERPRINT").cmp(&b.0.get("FINGERPRINT")))
    });
    Some((usable[0].0.clone(), count))
}

fn curl(url: &str) -> Result<String> {
    let out = crate::net::command()
        .args(["--max-time", "25", url])
        .output()
        .map_err(|e| Error::BadState(format!("curl 不可用：{e}")))?;
    if !out.status.success() {
        let err: String = String::from_utf8_lossy(&out.stderr)
            .trim()
            .chars()
            .take(200)
            .collect();
        return Err(Error::BadState(format!("拉取指纹清单失败：{err}")));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn age_secs(p: &Path) -> Option<i64> {
    let md = fs::metadata(p).ok()?;
    let m = md.modified().ok()?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs() as i64;
    let then = m.duration_since(UNIX_EPOCH).ok()?.as_secs() as i64;
    Some(now.saturating_sub(then))
}

fn read_cache(p: &Path) -> Option<(String, String, i64)> {
    let text = state::read_text(p)?;
    let (first, rest) = text.split_once('\n')?;
    let url = first.trim().strip_prefix(CACHE_HEADER)?.trim().to_string();
    if url.is_empty() {
        return None;
    }
    Some((url, rest.to_string(), age_secs(p).unwrap_or(i64::MAX)))
}

fn write_cache(p: &Path, url: &str, body: &str) -> Result<()> {
    let text = format!("{CACHE_HEADER}{url}\n{body}");
    state::write_atomic(p, text.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写指纹缓存", e))
}

/// 当前身份里的指纹与系统大版本（17 → 170000 取前两位）。
fn current_identity(paths: &Paths) -> (Option<String>, Option<u32>) {
    let fp = crate::identity::get(paths, "FINGERPRINT");
    let osv = crate::identity::get(paths, "OS_VERSION").and_then(|s| s.parse::<u32>().ok());
    let major = match osv {
        Some(v) if v >= 10000 => Some(v / 10000),
        Some(v) if v > 0 => Some(v),
        _ => fp.as_deref().and_then(parse_fp).and_then(|p| p.release),
    };
    (fp, major)
}

fn changed_fields(paths: &Paths, chosen: &BTreeMap<String, String>) -> Vec<String> {
    let mut out = Vec::new();
    for key in WRITE_KEYS {
        let Some(want) = chosen.get(*key).map(|s| s.trim()) else { continue };
        if want.is_empty() {
            continue;
        }
        let cur = crate::identity::get(paths, key).unwrap_or_default();
        if cur != want {
            out.push(key.to_string());
        }
    }
    out
}

/// 设备上已有的 PIF / PIFork 清单位置（按优先级）。
/// 只看 `/data/adb` 下的模块目录，只读不写、不软链、不共用路径。
fn local_candidates(root: &Path) -> Vec<std::path::PathBuf> {
    let mut out: Vec<std::path::PathBuf> = Vec::new();
    let mut push = |p: std::path::PathBuf| {
        if p.is_file() && !out.contains(&p) {
            out.push(p);
        }
    };
    push(root.join("modules/playintegrityfix/pif.json"));
    push(root.join("pif.json"));
    let modules = root.join("modules");
    if let Ok(rd) = fs::read_dir(&modules) {
        let mut dirs: Vec<std::path::PathBuf> = rd.flatten().map(|e| e.path()).collect();
        dirs.sort();
        for d in dirs {
            push(d.join("pif.json"));
            push(d.join("pif.prop"));
        }
    }
    out
}

fn find_local_source() -> Option<(std::path::PathBuf, String)> {
    for root in ["/data/adb"] {
        for p in local_candidates(Path::new(root)) {
            if let Ok(text) = fs::read_to_string(&p) {
                if text.contains("FINGERPRINT") {
                    return Some((p, text));
                }
            }
        }
    }
    None
}

/// `identity-refresh [url=] [force=1] [dry_run=1]`。
pub fn run(
    paths: &Paths,
    url: Option<&str>,
    file: Option<&str>,
    data: Option<&str>,
    force: bool,
    dry_run: bool,
) -> Result<J> {
    let cfg_url = crate::identity::get(paths, "IDENTITY_REFRESH_URL").unwrap_or_default();
    let url = url
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(cfg_url);
    if !url.is_empty() && !url.starts_with("https://") && !url.starts_with("http://") {
        return Err(Error::Usage("指纹来源必须是 http(s) 链接".into()));
    }
    let days = crate::identity::get(paths, "IDENTITY_REFRESH_DAYS")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(DEFAULT_DAYS);
    let cache_path = paths.file("identity_cache");
    let cached = read_cache(&cache_path).filter(|(u, _, _)| *u == url);

    let mut source = "cache";
    let mut cache_age: i64 = 0;
    let mut stale = false;
    let mut source_path: Option<String> = None;
    let mut body: Option<String> = None;

    // 直接给内容或给设备上的文件时，优先级最高：不碰网络、也不读缓存。
    if let Some(b64) = data.map(str::trim).filter(|s| !s.is_empty()) {
        let bytes = crate::b64::decode(b64)
            .ok_or_else(|| Error::Usage("data 不是合法 base64".into()))?;
        body = Some(String::from_utf8_lossy(&bytes).into_owned());
        source = "file";
    } else if let Some(p) = file.map(str::trim).filter(|s| !s.is_empty()) {
        body = Some(
            fs::read_to_string(p).map_err(|e| Error::Io(format!("读指纹文件 {p}: {e}")))?,
        );
        source = "file";
        source_path = Some(p.to_string());
    }

    if body.is_none() && url.is_empty() {
        // 没配远程来源时，先看设备上已有的 PIF / PIFork 清单：那本来就是最新的 Pixel 指纹，
        // 只读不写、不共用路径，和 import-ts 一个思路。
        match find_local_source() {
            Some((path, text)) => {
                source = "local";
                source_path = Some(path.display().to_string());
                body = Some(text);
            }
            None => {
                return Err(Error::Usage(
                    "没有可用的指纹来源：配置 IDENTITY_REFRESH_URL=<https 链接>，\
                     或在设备上装着 PIF / PIFork（会读 /data/adb/modules/*/pif.json）"
                        .into(),
                ))
            }
        }
    }
    if body.is_none() && !force {
        if let Some((_, text, age)) = cached.clone() {
            if days <= 0 || age < days * 86_400 {
                cache_age = age;
                body = Some(text);
            }
        }
    }
    if body.is_none() {
        match curl(&url) {
            Ok(text) => {
                write_cache(&cache_path, &url, &text)?;
                source = "net";
                cache_age = 0;
                body = Some(text);
            }
            Err(e) => match cached {
                // 有旧缓存就用旧的：清单偶尔拉不到不该让身份停在半路。
                Some((_, text, age)) => {
                    source = "cache-stale";
                    stale = true;
                    cache_age = age;
                    body = Some(text);
                }
                None => return Err(e),
            },
        }
    }
    let body = body.unwrap_or_default();
    let entries = parse_entries(&body);
    let (current_fp, os_major) = current_identity(paths);
    let today = today_utc();

    let mut out = J::obj();
    out.str("source", source)
        .str("url", &url)
        .int("days", days)
        .uint("cache_age_secs", cache_age.max(0) as u64)
        .uint("entries", entries.len() as u64)
        .opt_int("release", os_major.map(|v| v as i64));
    if stale {
        out.boolean("stale", true);
    }
    if let Some(p) = &source_path {
        out.str("path", p);
    }
    let Some((chosen, eligible)) = select(&entries, current_fp.as_deref(), os_major, &today) else {
        out.uint("eligible", 0)
            .boolean("applied", false)
            .str("reason", "没有符合当前系统大版本与日期的候选");
        return Ok(out);
    };
    let fp = chosen.get("FINGERPRINT").cloned().unwrap_or_default();
    let sp = chosen.get("SECURITY_PATCH").cloned().unwrap_or_default();
    let changed = changed_fields(paths, &chosen);
    out.uint("eligible", eligible as u64)
        .str("fingerprint", &fp)
        .str("security_patch", &sp)
        .boolean("same_device", {
            let now = current_fp.as_deref().and_then(parse_fp).map(|p| p.device);
            now.as_deref() == parse_fp(&fp).map(|p| p.device).as_deref()
        })
        .arr_with("changed", |a| {
            for k in &changed {
                a.push_str(k);
            }
        });
    if changed.is_empty() {
        out.boolean("applied", false).str("reason", "身份已是最新");
        return Ok(out);
    }
    if dry_run {
        out.boolean("applied", false).boolean("dry_run", true);
        return Ok(out);
    }
    let mut payload = String::new();
    for key in WRITE_KEYS {
        if let Some(v) = chosen.get(*key).map(|s| s.trim()) {
            if !v.is_empty() {
                payload.push_str(&format!("{key}={v}\n"));
            }
        }
    }
    crate::identity::save(paths, &crate::b64::encode(payload.as_bytes()))?;
    out.boolean("applied", true)
        .str("note", "新启动的应用立即用新身份；GMS 与商店已重启");
    Ok(out)
}

/// 身份页展示用：来源、周期、缓存年龄、候选数。
pub struct Status {
    pub url: String,
    pub days: i64,
    pub cache_age_hours: Option<i64>,
    pub entries: usize,
}

pub fn status(paths: &Paths) -> Status {
    let url = crate::identity::get(paths, "IDENTITY_REFRESH_URL").unwrap_or_default();
    let days = crate::identity::get(paths, "IDENTITY_REFRESH_DAYS")
        .and_then(|v| v.parse::<i64>().ok())
        .unwrap_or(DEFAULT_DAYS);
    let cache_path = paths.file("identity_cache");
    let age = age_secs(&cache_path).map(|s| s / 3600);
    let entries = read_cache(&cache_path)
        .map(|(_, text, _)| parse_entries(&text).len())
        .unwrap_or(0);
    Status {
        url,
        days,
        cache_age_hours: age,
        entries,
    }
}

fn civil_from_days(z: i64) -> String {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}")
}

/// 今天的 UTC 日期（YYYY-MM-DD）。补丁级别是 UTC 日期，用本地时区会差一天。
pub fn today_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    civil_from_days(secs.div_euclid(86_400))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    /// 测试用：把公历年月日换算成 1970-01-01 起的天数（Howard Hinnant 算法的反向）。
    fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
        let y = if m <= 2 { y - 1 } else { y };
        let era = if y >= 0 { y } else { y - 399 } / 400;
        let yoe = y - era * 400;
        let mp = if m > 2 { m - 3 } else { m + 9 };
        let doy = (153 * mp + 2) / 5 + d - 1;
        let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
        era * 146_097 + doe - 719_468
    }

    #[test]
    fn civil_dates_round_trip() {
        assert_eq!(civil_from_days(0), "1970-01-01");
        assert_eq!(civil_from_days(20_000), "2024-10-04");
        assert_eq!(days_from_civil(2024, 10, 4), 20_000);
        assert_eq!(civil_from_days(days_from_civil(2026, 11, 30)), "2026-11-30");
    }

    #[test]
    fn parses_pif_json_array() {        let body = r#"[
            {"MANUFACTURER":"Google","MODEL":"Pixel 10","FINGERPRINT":"google/frankel_beta/frankel:17/BP1A/1:user/release-keys","SECURITY_PATCH":"2026-11-05"},
            {"MANUFACTURER":"Google","MODEL":"Pixel 10 Pro","FINGERPRINT":"google/frankel/frankel:17/BP1A/1:user/release-keys"}
        ]"#;
        let got = parse_entries(body);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].get("MODEL").map(String::as_str), Some("Pixel 10"));
        assert_eq!(
            got[1].get("SECURITY_PATCH").map(String::as_str),
            None,
            "缺字段不该被补默认值"
        );
    }

    #[test]
    fn parses_wrapped_json() {
        let body = r#"{"version":1,"fingerprints":[{"FINGERPRINT":"a/b/c:17/x/y:user/z","FIRST_API_LEVEL":"36"}]}"#;
        let got = parse_entries(body);
        assert_eq!(got.len(), 1);
        assert_eq!(
            got[0].get("DEVICE_INITIAL_SDK_INT").map(String::as_str),
            Some("36"),
            "FIRST_API_LEVEL 应改名为 DEVICE_INITIAL_SDK_INT"
        );
    }

    #[test]
    fn parses_prop_blocks() {
        let body = "# seed\nMANUFACTURER=Google\nMODEL=Pixel 10\nFINGERPRINT=google/frankel_beta/frankel:17/BP1A/1:user/release-keys\n\nMANUFACTURER=Google\nMODEL=Pixel 9\nFINGERPRINT=google/tokay/tokay:17/BP1A/1:user/release-keys\n";
        let got = parse_entries(body);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].get("MODEL").map(String::as_str), Some("Pixel 10"));
    }

    #[test]
    fn fingerprint_parts_are_validated() {
        let ok = parse_fp("google/frankel_beta/frankel:17/BP1A/1:user/release-keys")
            .expect("正式包指纹应当能解析");
        assert_eq!(ok.release, Some(17));
        assert_eq!(ok.device, "frankel");
        let preview = parse_fp("google/frankel_beta/frankel:CANARY/ZP11/16754936:user/release-keys")
            .expect("预览包指纹也该能解析");
        assert_eq!(preview.release, None);
        assert_eq!(preview.release_name, "CANARY");
        assert!(parse_fp("google/frankel_beta/frankel").is_none());
        assert!(parse_fp("google//frankel:17/BP1A/1:user/release-keys").is_none());
        assert!(parse_fp("google/frankel_beta/frankel:/BP1A/1:user/release-keys").is_none());
    }

    #[test]
    fn select_prefers_newest_patch_then_same_device() {
        let entries = vec![
            entry(&[
                ("FINGERPRINT", "google/frankel_beta/frankel:17/BP1A/1:user/release-keys"),
                ("SECURITY_PATCH", "2026-10-05"),
                ("MODEL", "Pixel 10"),
            ]),
            entry(&[
                ("FINGERPRINT", "google/tokay/tokay:17/BP1A/1:user/release-keys"),
                ("SECURITY_PATCH", "2026-11-05"),
                ("MODEL", "Pixel 9"),
            ]),
        ];
        let (chosen, count) = select(
            &entries,
            Some("google/frankel_beta/frankel:17/BP1A/1:user/release-keys"),
            Some(17),
            "2026-12-01",
        )
        .expect("应当有候选");
        assert_eq!(count, 2);
        assert_eq!(
            chosen.get("MODEL").map(String::as_str),
            Some("Pixel 9"),
            "补丁更新的优先，哪怕换了机型"
        );
        assert_eq!(
            chosen.get("OS_VERSION").map(String::as_str),
            Some("170000"),
            "缺 OS_VERSION 时按指纹大版本补"
        );

        // 补丁一样时，同设备的优先（避免无谓的身份抖动）。
        let entries = vec![
            entry(&[
                ("FINGERPRINT", "google/tokay/tokay:17/BP1A/1:user/release-keys"),
                ("SECURITY_PATCH", "2026-11-05"),
            ]),
            entry(&[
                ("FINGERPRINT", "google/frankel_beta/frankel:17/BP1A/1:user/release-keys"),
                ("SECURITY_PATCH", "2026-11-05"),
            ]),
        ];
        let (chosen, _) = select(
            &entries,
            Some("google/frankel_beta/frankel:17/BP1A/1:user/release-keys"),
            Some(17),
            "2026-12-01",
        )
        .unwrap();
        assert_eq!(
            chosen.get("MODEL").map(String::as_str),
            None
        );
        assert!(chosen
            .get("FINGERPRINT")
            .unwrap()
            .contains("frankel_beta"));
    }

    #[test]
    fn select_filters_release_and_bad_patches() {
        let today = "2026-12-01";
        // 大版本不一致（A16）→ 不选
        assert!(select(
            &[entry(&[("FINGERPRINT", "google/x/y:16/BP1A/1:user/release-keys")])],
            None,
            Some(17),
            today
        )
        .is_none());
        // 未来补丁 → 不选
        assert!(select(
            &[entry(&[
                ("FINGERPRINT", "google/x/y:17/BP1A/1:user/release-keys"),
                ("SECURITY_PATCH", "2027-01-05"),
            ])],
            None,
            Some(17),
            today
        )
        .is_none());
        // 日期格式不对 → 不选
        assert!(select(
            &[entry(&[
                ("FINGERPRINT", "google/x/y:17/BP1A/1:user/release-keys"),
                ("SECURITY_PATCH", "2026/11/05"),
            ])],
            None,
            Some(17),
            today
        )
        .is_none());
        // 品牌与指纹矛盾 → 不选
        assert!(select(
            &[entry(&[
                ("FINGERPRINT", "google/x/y:17/BP1A/1:user/release-keys"),
                ("BRAND", "samsung"),
            ])],
            None,
            Some(17),
            today
        )
        .is_none());
    }

    #[test]
    fn select_accepts_entry_without_patch() {
        let (chosen, _) = select(
            &[entry(&[("FINGERPRINT", "google/x/y:17/BP1A/1:user/release-keys")])],
            None,
            Some(17),
            "2026-12-01",
        )
        .expect("没写补丁也该能用");
        assert!(chosen.get("SECURITY_PATCH").is_none());
    }

    #[test]
    fn seed_list_stays_usable() {
        let body = include_str!("../../fingerprints.json");
        let entries = parse_entries(body);
        assert!(!entries.is_empty(), "仓库里得有一份可用的种子清单");
        let seed_fp = entries[0]
            .get("FINGERPRINT")
            .expect("种子条目必须有 FINGERPRINT")
            .clone();
        let (chosen, _) = select(&entries, Some(&seed_fp), Some(17), &today_utc())
            .expect("种子清单应当至少一条可用");
        assert!(parse_fp(chosen.get("FINGERPRINT").unwrap()).is_some());
    }

    /// 没配远程来源时，设备上装着 PIF / PIFork 也能直接用它的清单。
    #[test]
    fn finds_pif_json_under_the_modules_dir() {
        let root = std::env::temp_dir().join(format!("kl-fp-{}", std::process::id()));
        let dir = root.join("modules/playintegrityfix");
        std::fs::create_dir_all(&dir).unwrap();
        let body = r#"{"MANUFACTURER":"Google","MODEL":"Pixel 10","FINGERPRINT":"google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys","SECURITY_PATCH":"2026-11-05","FIRST_API_LEVEL":36}"#;
        std::fs::write(dir.join("pif.json"), body).unwrap();

        let found = local_candidates(&root);
        assert_eq!(found.len(), 1);
        assert!(found[0].ends_with("modules/playintegrityfix/pif.json"));

        let entries = parse_entries(body);
        assert_eq!(entries.len(), 1);
        assert_eq!(
            entries[0].get("DEVICE_INITIAL_SDK_INT").map(String::as_str),
            Some("36")
        );
        let _ = std::fs::remove_dir_all(&root);
    }
}
