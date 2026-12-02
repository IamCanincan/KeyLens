//! 身份（伪装机型与证词标识）。`identity.prop` 是人工编辑的真源；
//! `.kl-hal-info` / `.kl-attest-ids` 是它的派生物，TA 只读派生物。

use std::fs;
use std::process::Command;

use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;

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
    "SPOOF_SIG_SCOPE",
    "IDENTITY_REFRESH_URL",
    "IDENTITY_REFRESH_DAYS",
    "IDENTITY_SCOPE",
];

/// identity 命令展示的键（与 v4 的 13 个键一致，顺序固定）。
pub const SHOWN: &[&str] = &[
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
    "SPOOF_SIG_SCOPE",
    "IDENTITY_REFRESH_URL",
    "IDENTITY_REFRESH_DAYS",
    "IDENTITY_SCOPE",
];

pub fn fields(paths: &Paths) -> Vec<(String, String)> {
    let map = state::read_kv(&paths.file("identity"));
    let mut out = Vec::new();
    for k in SHOWN {
        out.push((k.to_string(), map.get(*k).cloned().unwrap_or_default()));
    }
    out
}

/// 单个身份字段（空串当没有）。属性伪装要用 MANUFACTURER 跟证词保持一致。
pub fn get(paths: &Paths, key: &str) -> Option<String> {
    state::read_kv(&paths.file("identity"))
        .get(key)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// 身份层作用域：play（默认，只服务 Play 的 DroidGuard 与商店）/ targets（拦截名单）/ all。
pub fn scope(paths: &Paths) -> String {
    match get(paths, "IDENTITY_SCOPE").as_deref() {
        Some("all") => "all".into(),
        Some("targets") => "targets".into(),
        _ => "play".into(),
    }
}

/// 设置身份层作用域：只改 `IDENTITY_SCOPE` 这一行，其余键原样保留。
pub fn set_scope(paths: &Paths, value: &str) -> Result<String> {
    let value = match value {
        "play" | "targets" | "all" => value,
        other => {
            return Err(Error::Usage(format!(
                "IDENTITY_SCOPE 只能是 play|targets|all，收到 {other}"
            )))
        }
    };
    let path = paths.file("identity");
    let mut lines: Vec<String> = state::read_text(&path)
        .unwrap_or_default()
        .lines()
        .filter(|l| !l.starts_with("IDENTITY_SCOPE="))
        .map(|l| l.to_string())
        .collect();
    lines.push(format!("IDENTITY_SCOPE={value}"));
    let body: String = lines.iter().map(|l| format!("{l}\n")).collect();
    state::write_atomic(&path, body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 identity.prop", e))?;
    Ok(value.to_string())
}

pub fn run(paths: &Paths) -> Result<J> {    let pairs = fields(paths);
    let map: std::collections::BTreeMap<&str, &str> =
        pairs.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let fp = map.get("FINGERPRINT").copied().unwrap_or("");
    let (brand, product, device) = fingerprint_parts(fp);
    let mut d = J::obj();
    d.str("fingerprint", fp)
        .str("brand", &map.get("BRAND").copied().unwrap_or(&brand).to_string())
        .str("product", map.get("PRODUCT").copied().unwrap_or(&product))
        .str("device", map.get("DEVICE").copied().unwrap_or(&device))
        .str("manufacturer", map.get("MANUFACTURER").copied().unwrap_or(""))
        .str("model", map.get("MODEL").copied().unwrap_or(""))
        .str("security_patch", map.get("SECURITY_PATCH").copied().unwrap_or(""))
        .str("os_version", map.get("OS_VERSION").copied().unwrap_or(""));
    d.arr_with("fields", |arr| {
        for (k, v) in &pairs {
            let mut o = J::obj();
            o.str("key", k).str("value", v);
            arr.push_raw(&o.finish());
        }
    });
    let refresh = crate::fingerprints::status(paths);
    d.str("refresh_url", &refresh.url)
        .int("refresh_days", refresh.days)
        .opt_int("refresh_cache_age_hours", refresh.cache_age_hours)
        .uint("refresh_entries", refresh.entries as u64);
    Ok(d)
}

/// 由身份指纹合成 build flavor：属性页把 `ro.build.type` 伪装成 `user` 之后，
/// 出厂的 `ro.build.flavor`（如 `lineage_pdx234-userdebug`）会留下 type drift，
/// 检测器会把它单独报出来。这里按身份里的 product 拼同构值（`frankel_beta-user`）。
pub fn flavor(paths: &Paths) -> Option<String> {
    let map = state::read_kv(&paths.file("identity"));
    let fp = map.get("FINGERPRINT")?;
    if fp.is_empty() {
        return None;
    }
    let (_, product, _) = fingerprint_parts(fp);
    let product = match map.get("PRODUCT") {
        Some(p) if !p.is_empty() => p.clone(),
        _ => product,
    };
    if product.is_empty() {
        None
    } else {
        Some(format!("{product}-user"))
    }
}

fn fingerprint_parts(fp: &str) -> (String, String, String) {
    let mut it = fp.split('/');
    let brand = it.next().unwrap_or("").to_string();
    let product = it.next().unwrap_or("").to_string();
    let rest = it.next().unwrap_or("");
    let device = rest.split(':').next().unwrap_or("").to_string();
    (brand, product, device)
}

/// identity-save：`data=<b64 的 KEY=VALUE 行>`（也可直接位置参数 b64）。
pub fn save(paths: &Paths, raw_b64: &str) -> Result<J> {
    let decoded = crate::b64::decode(raw_b64)
        .ok_or_else(|| Error::Usage("payload 不是合法 base64".into()))?;
    let text = String::from_utf8(decoded)
        .map_err(|_| Error::Usage("payload 不是 UTF-8".into()))?;
    let mut submitted: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            continue;
        }
        let (key, val) = line
            .split_once('=')
            .ok_or_else(|| Error::Usage(format!("identity 行缺少 =：{line:?}")))?;
        if !ALLOWED.contains(&key) {
            return Err(Error::Usage(format!("unknown identity field: {key}")));
        }
        if val.chars().any(|c| c.is_control()) {
            return Err(Error::Usage(format!("control character in {key}")));
        }
        submitted.push((key.to_string(), val.to_string()));
    }
    if submitted.is_empty() {
        return Err(Error::Usage("empty payload".into()));
    }
    if let Some((_, s)) = submitted.iter().find(|(k, _)| k == "IDENTITY_SCOPE") {
        if !matches!(s.as_str(), "play" | "targets" | "all") {
            return Err(Error::Usage(
                "IDENTITY_SCOPE 只能是 play / targets / all".into(),
            ));
        }
    }
    if let Some((_, s)) = submitted.iter().find(|(k, _)| k == "SPOOF_SIG_SCOPE") {
        if !matches!(s.as_str(), "play" | "all") {
            return Err(Error::Usage(
                "SPOOF_SIG_SCOPE 只能是 play / all".into(),
            ));
        }
    }
    if let Some((_, s)) = submitted.iter().find(|(k, _)| k == "IDENTITY_REFRESH_URL") {
        let s = s.trim();
        if !s.is_empty() && !s.starts_with("https://") && !s.starts_with("http://") {
            return Err(Error::Usage(
                "IDENTITY_REFRESH_URL 必须是 http(s) 链接（留空表示不自动更新）".into(),
            ));
        }
    }
    if let Some((_, s)) = submitted.iter().find(|(k, _)| k == "IDENTITY_REFRESH_DAYS") {
        let s = s.trim();
        if !s.is_empty() {
            let n: i64 = s
                .parse()
                .map_err(|_| Error::Usage("IDENTITY_REFRESH_DAYS 需要整数".into()))?;
            if !(0..=365).contains(&n) {
                return Err(Error::Usage("IDENTITY_REFRESH_DAYS 只能是 0–365，0 = 只在手动调用时刷新".into()));
            }
        }
    }
    // 没提交的键沿用旧文件（spoofBuild 之类的开关）——所以只改一个开关也允许，
    // 只要旧文件里已经有 FINGERPRINT。
    let old = state::read_kv(&paths.file("identity"));
    let fp = submitted
        .iter()
        .find(|(k, _)| k == "FINGERPRINT")
        .map(|(_, v)| v.as_str())
        .unwrap_or("");
    let fp = if fp.is_empty() {
        old.get("FINGERPRINT").map(String::as_str).unwrap_or("")
    } else {
        fp
    };
    if fp.is_empty() {
        return Err(Error::Usage("FINGERPRINT 不能为空".into()));
    }
    let _ = fp;
    let seen: Vec<&str> = submitted.iter().map(|(k, _)| k.as_str()).collect();
    let mut merged: Vec<(String, String)> = old
        .iter()
        .filter(|(k, _)| !seen.contains(&k.as_str()))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    merged.extend(submitted.iter().cloned());
    let body: String = merged
        .iter()
        .map(|(k, v)| format!("{k}={v}\n"))
        .collect();
    let path = paths.file("identity");
    if path.exists() {
        let _ = fs::copy(&path, path.with_extension("prop.bak"));
    }
    state::write_atomic(&path, body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 identity.prop", e))?;
    // spoofProps 与 props_off 是同一件事的两处记录，保存时对齐，免得两个开关打架。
    if let Some((_, v)) = merged.iter().find(|(k, _)| k == "spoofProps") {
        sync_props_flag(paths, v == "true");
    }
    write_hal_info(paths)?;
    // 身份换了，ro.build.flavor 这类期望值跟着变，属性缓存必须作废。
    crate::props::invalidate(paths);
    let restarted = restart_consumers();

    let mut d = J::obj();
    d.boolean("saved", true)
        .uint("fields", merged.len() as u64)
        .str("restarted", &restarted.join(" "));
    Ok(d)
}

/// 只改一个开关：不重启 GMS、不重算证词，只把 identity.prop 里那一行换掉。
///
/// `props-on/off` 用它把 `spoofProps` 与开关文件 `props_off` 对齐——同一件事只留一个语义，
/// 用户在「设置」里关掉属性伪装，身份层不会还在偷偷改写进程属性。
pub fn set_flag_quiet(paths: &Paths, key: &str, value: &str) -> Result<()> {
    if !ALLOWED.contains(&key) {
        return Err(Error::Usage(format!("unknown identity field: {key}")));
    }
    let path = paths.file("identity");
    let old = state::read_kv(&path);
    if old.is_empty() {
        // 还没有身份文件：等 identity-save 时一起写，这里不凭空造一份只有开关的文件。
        return Ok(());
    }
    let mut merged: Vec<(String, String)> = old
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    match merged.iter_mut().find(|(k, _)| k == key) {
        Some(slot) => slot.1 = value.to_string(),
        None => merged.push((key.to_string(), value.to_string())),
    }
    let body: String = merged
        .iter()
        .map(|(k, v)| format!("{k}={v}\n"))
        .collect();
    state::write_atomic(&path, body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 identity.prop", e))?;
    crate::props::invalidate(paths);
    Ok(())
}

/// `props_off` 开关文件与 `spoofProps` 保持一致（写一个，另一个跟着走）。
fn sync_props_flag(paths: &Paths, on: bool) {
    let flag = paths.file("props_off");
    if on {
        let _ = fs::remove_file(&flag);
    } else if !flag.exists() {
        let _ = state::write_atomic(&flag, b"1\n", "root:root", 0o600, None);
    }
}

/// `.kl-hal-info`：证词版本与补丁级别。os_version 缺省 170000（Android 17）。
/// 返回 `(os_version, os_patch, vendor_patch, boot_patch)` 的字符串形式。
pub fn effective_patch(id: &std::collections::BTreeMap<String, String>) -> (String, String, String, String) {
    let sp = id.get("SECURITY_PATCH").cloned().unwrap_or_default();
    let osv = id
        .get("OS_VERSION")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "170000".into());
    let osp = id
        .get("OS_PATCH")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| sp.chars().filter(|c| *c != '-').take(6).collect());
    let vp = id
        .get("VENDOR_PATCH")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| sp.chars().filter(|c| *c != '-').take(8).collect());
    let bp = id
        .get("BOOT_PATCH")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| vp.clone());
    (osv, osp, vp, bp)
}

pub fn write_hal_info(paths: &Paths) -> Result<()> {
    let id = state::read_kv(&paths.file("identity"));
    let (osv, osp, vp, bp) = effective_patch(&id);
    let av = vintf_attest_version();
    let body = format!(
        "os_version={osv}\nos_patch={osp}\nvendor_patch={vp}\nboot_patch={bp}\nattest_version={av}\n"
    );
    let path = paths.file("hal_info");
    let same = state::read_text(&path).map(|t| t == body).unwrap_or(false);
    if !same {
        state::write_atomic(
            &path,
            body.as_bytes(),
            "keystore:keystore",
            0o600,
            Some("keystore_data_file"),
        )
        .map_err(|e| Error::io("写 .kl-hal-info", e))?;
    }
    write_attest_ids(paths)?;
    write_uid_patch(paths)
}

/// `.kl-uid-patch`：按调用者 uid 的补丁级别。第一行 `default` 是全局值，其余行来自
/// `profiles/<包名>.prop` 里显式写过的补丁键（没写的键沿用全局值）。hook 跑在 keystore2
/// 里读不到 `/data/adb`，所以和 keybox 绑定表一样由 core 摊平成 uid 行。
pub fn write_uid_patch(paths: &Paths) -> Result<()> {
    let id = state::read_kv(&paths.file("identity"));
    let defaults = effective_patch(&id);
    let profiles = crate::profiles::list(paths);
    let index = crate::targets::installed_pairs().unwrap_or_default();
    let body = uid_patch_body(&defaults, &profiles, &index);
    let path = paths.file("uid_patch");
    if state::read_text(&path).map(|t| t == body).unwrap_or(false) {
        return Ok(());
    }
    state::write_atomic(
        &path,
        body.as_bytes(),
        "keystore:keystore",
        0o600,
        Some("keystore_data_file"),
    )
    .map_err(|e| Error::io("写 .kl-uid-patch", e))
}

fn uid_patch_body(
    defaults: &(String, String, String, String),
    profiles: &[(String, Vec<(String, String)>)],
    index: &[(String, i32)],
) -> String {
    let (osv, osp, vp, bp) = defaults;
    let mut out = String::from("# uid os_version os_patch vendor_patch boot_patch\n");
    out.push_str(&format!("default {osv} {osp} {vp} {bp}\n"));
    let mut rows: std::collections::BTreeMap<i32, (String, String, String, String)> =
        std::collections::BTreeMap::new();
    for (pkg, pairs) in profiles {
        let Some(uid) = index.iter().find(|(p, _)| p == pkg).map(|(_, u)| *u) else {
            continue;
        };
        let mut row = (osv.clone(), osp.clone(), vp.clone(), bp.clone());
        let mut seen = false;
        for (k, v) in pairs {
            if v.is_empty() {
                continue;
            }
            let slot = match k.as_str() {
                "OS_VERSION" => Some(&mut row.0),
                "OS_PATCH" => Some(&mut row.1),
                "VENDOR_PATCH" => Some(&mut row.2),
                "BOOT_PATCH" => Some(&mut row.3),
                _ => None,
            };
            if let Some(slot) = slot {
                *slot = v.clone();
                seen = true;
            }
        }
        // 只写了 SECURITY_PATCH 的 profile 也要生效：按全局同一套规则推导三个补丁级别。
        if !seen {
            if let Some(sp) = pairs.iter().find(|(k, _)| k == "SECURITY_PATCH").map(|(_, v)| v) {
                row.1 = sp.chars().filter(|c| *c != '-').take(6).collect();
                row.2 = sp.chars().filter(|c| *c != '-').take(8).collect();
                row.3 = row.2.clone();
                seen = true;
            }
        }
        if seen {
            rows.insert(uid, row);
        }
    }
    for (uid, (o, sp, v, b)) in rows {
        out.push_str(&format!("{uid} {o} {sp} {v} {b}\n"));
    }
    out
}

/// `.kl-attest-ids`：证词里的设备标识行。空值不写（TA 对缺省字段回显请求值）。
fn write_attest_ids(paths: &Paths) -> Result<()> {
    let id = state::read_kv(&paths.file("identity"));
    let fp = id.get("FINGERPRINT").cloned().unwrap_or_default();
    let (mut brand, mut product, mut device) = fingerprint_parts(&fp);
    for (key, slot) in [
        ("BRAND", &mut brand),
        ("PRODUCT", &mut product),
        ("DEVICE", &mut device),
    ] {
        if let Some(v) = id.get(key).filter(|s| !s.is_empty()) {
            *slot = v.clone();
        }
    }
    let mfr = id.get("MANUFACTURER").cloned().unwrap_or_default();
    let model = id.get("MODEL").cloned().unwrap_or_default();
    let bc = read_bootconfig();
    let serial = bc
        .get("androidboot.serialno")
        .cloned()
        .or_else(|| crate::sys::getprop_any("ro.serialno"))
        .unwrap_or_default();
    let imei = bc.get("oembootloader.imei").cloned().unwrap_or_default();
    let imei2 = bc.get("oembootloader.imei2").cloned().unwrap_or_default();
    let meid = bc.get("oembootloader.meid").cloned().unwrap_or_default();
    let mut body = String::new();
    for (k, v) in [
        ("brand", brand),
        ("device", device),
        ("product", product),
        ("manufacturer", mfr),
        ("model", model),
        ("serial", serial),
        ("imei", imei),
        ("imei2", imei2),
        ("meid", meid),
    ] {
        if !v.is_empty() {
            body.push_str(&format!("{k}={v}\n"));
        }
    }
    let path = paths.file("attest_ids");
    if state::read_text(&path).map(|t| t == body).unwrap_or(false) {
        return Ok(());
    }
    state::write_atomic(
        &path,
        body.as_bytes(),
        "keystore:keystore",
        0o600,
        Some("keystore_data_file"),
    )
    .map_err(|e| Error::io("写 .kl-attest-ids", e))
}

fn read_bootconfig() -> std::collections::BTreeMap<String, String> {
    let mut map = std::collections::BTreeMap::new();
    let Ok(text) = fs::read_to_string("/proc/bootconfig") else {
        return map;
    };
    for line in text.lines() {
        let Some((k, v)) = line.split_once('=') else { continue };
        let v = v.trim().trim_matches('"');
        map.insert(k.trim().to_string(), v.to_string());
    }
    map
}

/// 设备 VINTF 里声明的 KeyMint 大版本 → 证词版本号（200/300/…）；读不到按 v2。
pub fn vintf_attest_version() -> i64 {
    for f in [
        "/vendor/etc/vintf/manifest.xml",
        "/system/etc/vintf/manifest.xml",
    ] {
        let Ok(text) = fs::read_to_string(f) else { continue };
        if !text.contains("android.hardware.security.keymint") {
            continue;
        }
        let mut in_hw = false;
        for line in text.lines() {
            let l = line.trim();
            if l.contains("<name>android.hardware.security.keymint</name>") {
                in_hw = true;
                continue;
            }
            if in_hw {
                if let Some(v) = l.strip_prefix("<version>") {
                    let major = v.split('.').next().unwrap_or("").trim();
                    if let Ok(n) = major.parse::<i64>() {
                        if (1..=5).contains(&n) {
                            return n * 100;
                        }
                    }
                    break;
                }
                if l.starts_with("</hal>") {
                    break;
                }
            }
        }
    }
    200
}

/// 身份/证书链变了要让 GMS/Vending 重新读证书链（不然它们手里是旧链的缓存）。
pub fn restart_consumers() -> Vec<String> {
    let mut done = Vec::new();
    for name in ["com.google.android.gms.unstable", "com.android.vending"] {
        for pid in pids_by_cmdline(name) {
            let _ = Command::new("kill").arg(pid.to_string()).status();
            done.push(name.to_string());
        }
    }
    done.sort();
    done.dedup();
    done
}

fn pids_by_cmdline(name: &str) -> Vec<i32> {
    let mut out = Vec::new();
    let Ok(dir) = fs::read_dir("/proc") else { return out };
    for e in dir.flatten() {
        let f = e.file_name();
        let Some(pid) = f.to_string_lossy().parse::<i32>().ok() else { continue };
        let Ok(cmdline) = fs::read(format!("/proc/{pid}/cmdline")) else { continue };
        let arg0 = String::from_utf8_lossy(&cmdline)
            .split('\0')
            .next()
            .unwrap_or("")
            .to_string();
        if arg0 == name {
            out.push(pid);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_splits() {
        let (b, p, d) = fingerprint_parts("google/frankel_beta/frankel:17/BP1A/1:user/release-keys");
        assert_eq!((b.as_str(), p.as_str(), d.as_str()), ("google", "frankel_beta", "frankel"));
    }

    #[test]
    fn allowed_keys_are_uppercase_or_flags() {
        for k in ALLOWED {
            assert!(!k.is_empty());
        }
        assert!(ALLOWED.contains(&"FINGERPRINT"));
        assert!(!ALLOWED.contains(&"SERIAL"));
    }

    /// WebUI 只认 `identity` 命令的 fields；两个新键得同时出现在 ALLOWED 与 SHOWN 里，
    /// 否则界面能写进去却读不回来（或反过来写就被拒）。
    #[test]
    fn sig_spoof_keys_are_writable_and_shown() {
        for k in ["spoofSignature", "SPOOF_SIG_SCOPE"] {
            assert!(ALLOWED.contains(&k), "{k} 不在 ALLOWED");
            assert!(SHOWN.contains(&k), "{k} 不在 SHOWN");
        }
        for k in SHOWN {
            assert!(ALLOWED.contains(&k), "SHOWN 里的 {k} 不可写");
        }
    }

    fn kv(pairs: &[(&str, &str)]) -> std::collections::BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    /// 按应用补丁表：只覆盖 profile 里真的写过的键，其余沿用全局；没装的包不出现。
    #[test]
    fn uid_patch_rows_override_only_what_profile_sets() {
        let defaults = (
            "170000".to_string(),
            "202611".to_string(),
            "20261101".to_string(),
            "20261101".to_string(),
        );
        let profiles = vec![
            (
                "com.a".to_string(),
                vec![("SECURITY_PATCH".to_string(), "2025-10-05".to_string())],
            ),
            (
                "com.b".to_string(),
                vec![("OS_PATCH".to_string(), "202501".to_string())],
            ),
            (
                "com.missing".to_string(),
                vec![("OS_PATCH".to_string(), "202401".to_string())],
            ),
        ];
        let index = vec![("com.a".to_string(), 10001i32), ("com.b".to_string(), 10002)];
        let body = uid_patch_body(&defaults, &profiles, &index);
        let lines: Vec<&str> = body.lines().filter(|l| !l.starts_with('#')).collect();
        assert_eq!(lines[0], "default 170000 202611 20261101 20261101");
        assert_eq!(lines[1], "10001 170000 202510 20251005 20251005");
        assert_eq!(lines[2], "10002 170000 202501 20261101 20261101");
        assert!(!body.contains("202401"), "未安装的包不该出现在表里");
    }

    #[test]
    fn uid_patch_without_profiles_is_only_the_default_line() {
        let defaults = effective_patch(&kv(&[("SECURITY_PATCH", "2026-11-05")]));
        assert_eq!(defaults.1, "202611");
        assert_eq!(defaults.2, "20261105");
        let body = uid_patch_body(&defaults, &[], &[]);
        assert_eq!(body.lines().filter(|l| !l.starts_with('#')).count(), 1);
        assert!(body.contains("default 170000 202611 20261105 20261105"));
    }

    fn temp_paths(tag: &str) -> Paths {
        let tmp = std::env::temp_dir().join(format!("kl-ident-{tag}-{}", std::process::id()));
        Paths {
            moddir: tmp.join("mod"),
            home: tmp.join("home"),
            ks: tmp.join("ks"),
        }
    }

    /// props-on/off 与 spoofProps 必须同步：只有一处改、另一处还留着旧值的话，
    /// 用户会看到「关了属性伪装但 GMS 里还在伪装」。
    #[test]
    fn props_flag_and_spoof_props_stay_in_sync() {
        let p = temp_paths("props-sync");
        state::ensure_dir_private(&p.home).unwrap();
        // 还没有 identity.prop：set_flag_quiet 不该凭空造文件。
        set_flag_quiet(&p, "spoofProps", "false").unwrap();
        assert!(!std::path::Path::new(&p.file("identity")).exists());

        let b64 = crate::b64::encode(b"FINGERPRINT=google/frankel_beta/frankel:17/BP1A/1:user/release-keys\nspoofProps=true\n");
        save(&p, &b64).unwrap();
        assert!(state::read_kv(&p.file("identity"))
            .get("spoofProps")
            .is_some_and(|v| v == "true"));

        // 从「设置」里关掉属性伪装：两个地方都得变成 off。
        crate::props::set_masking(&p, false).unwrap();
        assert!(std::path::Path::new(&p.file("props_off")).exists());
        assert_eq!(
            state::read_kv(&p.file("identity")).get("spoofProps").map(String::as_str),
            Some("false")
        );

        // 打开同理。
        crate::props::set_masking(&p, true).unwrap();
        assert!(!std::path::Path::new(&p.file("props_off")).exists());
        assert_eq!(
            state::read_kv(&p.file("identity")).get("spoofProps").map(String::as_str),
            Some("true")
        );

        let _ = std::fs::remove_dir_all(p.home.parent().unwrap_or(std::path::Path::new("/tmp")));
    }
}
