//! 身份（伪装机型与证词标识）。`identity.prop` 是人工编辑的真源；
//! `.kl-hal-info` / `.kl-attest-ids` 是它的派生物，TA 只读派生物。

use std::fs;
use std::process::Command;

use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::state;

/// 身份只有两项：指纹决定机型/版本/构建号，安全补丁决定证词里的补丁级别。
/// 其余字段（BRAND/PRODUCT/DEVICE/RELEASE/ID/TYPE/TAGS、MANUFACTURER/MODEL、
/// OS_VERSION/OS_PATCH/VENDOR_PATCH/BOOT_PATCH）全部由这两项推导。
pub const ALLOWED: &[&str] = &["FINGERPRINT", "SECURITY_PATCH", "MODEL", "MANUFACTURER", "SPOOF_BUILD_MODEL"];

/// identity 命令展示的键：开关不算「身份值」，不列进展示行。
pub const SHOWN: &[&str] = &["FINGERPRINT", "SECURITY_PATCH"];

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

/// 由指纹推导厂商名：brand 首字母大写（google → Google）。
fn manufacturer_of(brand: &str) -> String {
    let mut chars = brand.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

/// 由指纹推导机型名：product 段去掉 `_beta`/`_user` 之类的构建后缀。
fn model_of(product: &str) -> String {
    let base = product.split('_').next().unwrap_or(product);
    if base.is_empty() {
        product.to_string()
    } else {
        base.to_string()
    }
}

/// identity.prop 里由代码补全的键：用户只填指纹与补丁，厂商/机型/各级补丁/首次 API
/// 从随包目录（`webroot/identities.json`）里同一条目补齐。这些键必须真的写进文件：
/// 真机上缺 `DEVICE_INITIAL_SDK_INT` 会让 Play 完整性掉到只剩 BASIC。
const MATERIALIZED: &[&str] = &[
    "MANUFACTURER",
    "MODEL",
    "OS_VERSION",
    "OS_PATCH",
    "VENDOR_PATCH",
    "BOOT_PATCH",
    "DEVICE_INITIAL_SDK_INT",
    "spoofBuild",
    "spoofProps",
    "spoofVendingBuild",
];

/// 随包指纹目录里与 `fp` 完全相同的那一条。
fn catalog_entry(paths: &Paths, fp: &str) -> Option<std::collections::BTreeMap<String, String>> {
    let text = fs::read_to_string(paths.moddir.join("webroot/identities.json")).ok()?;
    crate::fingerprints::parse_entries(&text)
        .into_iter()
        .find(|e| e.get("FINGERPRINT").map(|v| v.trim()) == Some(fp))
}

pub fn run(paths: &Paths) -> Result<J> {
    let pairs = fields(paths);
    let map: std::collections::BTreeMap<&str, &str> =
        pairs.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let fp = map.get("FINGERPRINT").copied().unwrap_or("");
    let (brand, product, device) = fingerprint_parts(fp);
    let stored = state::read_kv(&paths.file("identity"));
    // 机型/厂商优先用文件里的（保存时从指纹目录补齐的才是真正写进证词的值），
    // 老配置没有这两个键时再按指纹推导。
    let manufacturer = stored
        .get("MANUFACTURER")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| manufacturer_of(&brand));
    let model = stored
        .get("MODEL")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| model_of(&product));
    let (osv, _, _, _) = effective_patch(&stored);
    let mut d = J::obj();
    d.str("fingerprint", fp)
        .str("brand", &brand)
        .str("product", &product)
        .str("device", &device)
        .str("manufacturer", &manufacturer)
        .str("model", &model)
        .str("security_patch", map.get("SECURITY_PATCH").copied().unwrap_or(""))
        .str("os_version", &osv);
    d.arr_with("fields", |arr| {
        for (k, v) in &pairs {
            let mut o = J::obj();
            o.str("key", k).str("value", v);
            arr.push_raw(&o.finish());
        }
    });
    d.raw("real", &real_build().finish());
    let refresh = crate::fingerprints::status(paths);
    d.str("refresh_url", &refresh.url)
        .int("refresh_days", refresh.days)
        .opt_int("refresh_cache_age_hours", refresh.cache_age_hours)
        .uint("refresh_entries", refresh.entries as u64);
    Ok(d)
}

/// 真机身份：直接读各分区的 build.prop —— `getprop` 已经被模块伪装过，不能用。
/// 只服务于界面里的「本机（真机）」条目：拿真值当身份时 Build.* 天然一致。
pub fn real_build() -> J {
    let fp = prop_any(&["ro.build.fingerprint"]);
    let patch = prop_any(&["ro.build.version.security_patch"]);
    let model = prop_any(&["ro.product.model", "ro.product.vendor.model", "ro.product.system.model"]);
    let manufacturer = prop_any(&[
        "ro.product.manufacturer",
        "ro.product.vendor.manufacturer",
        "ro.product.system.manufacturer",
    ]);
    let system_release = prop_any(&["ro.build.version.release"]);
    let sdk = prop_any(&["ro.build.version.sdk"]);
    let fp_release = split_fingerprint(&fp).map(|p| p.release).unwrap_or_default();
    /* 改过版本号的 ROM：指纹写的是老版本、系统报的是新版本。照抄这种指纹当身份，
       Play 交叉比对会只给 BASIC——所以把不一致直接告诉界面。 */
    let mismatch = release_mismatch(&fp_release, &system_release);
    let mut j = J::obj();
    j.str("fingerprint", &fp)
        .str("security_patch", &patch)
        .str("model", &model)
        .str("manufacturer", &manufacturer)
        .str("fp_release", &fp_release)
        .str("system_release", &system_release)
        .str("sdk", &sdk)
        .boolean("version_mismatch", mismatch);
    j
}

const PROP_FILES: &[&str] = &[
    "/system/build.prop",
    "/vendor/build.prop",
    "/product/build.prop",
    "/odm/build.prop",
    "/system_ext/build.prop",
];

/// 真机指纹（未伪装的那份）。
pub fn real_fingerprint() -> String {
    prop_any(&["ro.build.fingerprint"])
}

/// 指纹里的版本段与系统自报的版本不一致（改过版本号的 ROM）。
fn release_mismatch(fp_release: &str, system_release: &str) -> bool {
    !fp_release.is_empty() && !system_release.is_empty() && fp_release != system_release
}

/// 本机 SDK 号（真机 TEE 出证里 TAG_OS_VERSION 就是这个值，比如 Android 15 = 35）。
pub fn real_sdk() -> String {
    prop_any(&["ro.build.version.sdk"])
}

fn prop_any(keys: &[&str]) -> String {
    prop_from(PROP_FILES, keys)
}

fn prop_from(files: &[&str], keys: &[&str]) -> String {
    for file in files {
        for key in keys {
            if let Some(v) = crate::sys::read_prop_file(file, key) {
                let v = v.trim();
                if !v.is_empty() {
                    return v.to_string();
                }
            }
        }
    }
    String::new()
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
    let old = state::read_kv(&paths.file("identity"));
    let fp = submitted
        .iter()
        .find(|(k, _)| k == "FINGERPRINT")
        .map(|(_, v)| v.clone())
        .unwrap_or_else(|| old.get("FINGERPRINT").cloned().unwrap_or_default());
    if fp.is_empty() {
        return Err(Error::Usage("FINGERPRINT 不能为空".into()));
    }
    // 界面只提交 FINGERPRINT 与 SECURITY_PATCH；其余键由目录条目补全后一起落盘，
    // 这样 native 侧不用再推导，也不会因为缺字段而在真机上掉完整性。
    let mut fields: std::collections::BTreeMap<String, String> = std::collections::BTreeMap::new();
    if let Some(entry) = catalog_entry(paths, &fp) {
        for k in MATERIALIZED {
            if let Some(v) = entry.get(*k) {
                let v = v.trim();
                if !v.is_empty() {
                    fields.insert((*k).to_string(), v.to_string());
                }
            }
        }
    }
    let sp = submitted
        .iter()
        .find(|(k, _)| k == "SECURITY_PATCH")
        .map(|(_, v)| v.clone())
        .or_else(|| old.get("SECURITY_PATCH").cloned())
        .unwrap_or_default();
    for (k, v) in &submitted {
        fields.insert(k.clone(), v.clone());
    }
    if !sp.is_empty() {
        fields.insert("SECURITY_PATCH".to_string(), sp.clone());
    }
    if !fields.contains_key("MANUFACTURER") {
        let (brand, _, _) = fingerprint_parts(&fp);
        let m = manufacturer_of(&brand);
        if !m.is_empty() {
            fields.insert("MANUFACTURER".to_string(), m);
        }
    }
    if !fields.contains_key("MODEL") {
        let (_, product, _) = fingerprint_parts(&fp);
        let m = model_of(&product);
        if !m.is_empty() {
            fields.insert("MODEL".to_string(), m);
        }
    }
    let (osv, osp, vp, bp) = effective_patch(&fields);
    // OS_*/VENDOR/BOOT 都从 SECURITY_PATCH 推：用户只改补丁时，目录条目里那份旧的
    // 补丁级别必须被覆盖掉，否则 identity.prop 与 .kl-hal-info 会互相矛盾。
    // 只有调用方显式给了这几个键时才尊重它。
    let explicit: std::collections::BTreeSet<&str> =
        submitted.iter().map(|(k, _)| k.as_str()).collect();
    for (k, v) in [
        ("OS_VERSION", osv),
        ("OS_PATCH", osp),
        ("VENDOR_PATCH", vp),
        ("BOOT_PATCH", bp),
    ] {
        if !explicit.contains(k) {
            fields.insert(k.to_string(), v);
        }
    }
    for k in ["spoofBuild", "spoofProps", "spoofVendingBuild"] {
        fields.insert(k.to_string(), "true".to_string());
    }
    let mut body = format!("FINGERPRINT={fp}\nSECURITY_PATCH={sp}\n");
    fields.remove("FINGERPRINT");
    fields.remove("SECURITY_PATCH");
    for (k, v) in &fields {
        body.push_str(&format!("{k}={v}\n"));
    }
    let path = paths.file("identity");
    if path.exists() {
        let _ = fs::copy(&path, path.with_extension("prop.bak"));
    }
    state::write_atomic(&path, body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 identity.prop", e))?;
    write_hal_info(paths)?;
    // 身份换了，ro.build.flavor 这类期望值跟着变，属性缓存必须作废。
    crate::props::invalidate(paths);
    let restarted = restart_consumers();

    let mut d = J::obj();
    d.boolean("saved", true)
        .uint("fields", fields.len() as u64 + 2)
        .str("restarted", &restarted.join(" "));
    Ok(d)
}

/// `.kl-hal-info`：证词版本与补丁级别。os_version 固定 170000（Android 17），
/// 三个补丁级别全部由 SECURITY_PATCH 推导：os_patch 取前 6 位，vendor/boot 取前 8 位。
pub fn effective_patch(id: &std::collections::BTreeMap<String, String>) -> (String, String, String, String) {
    let sp = id.get("SECURITY_PATCH").cloned().unwrap_or_default();
    let digits: String = sp.chars().filter(|c| *c != '-').collect();
    let osp: String = digits.chars().take(6).collect();
    let vp: String = digits.chars().take(8).collect();
    (os_version_for(id), osp, vp.clone(), vp)
}

/// 证词里的 osVersion：本机身份要跟真机一致（SDK 号，如 35），
/// 预设身份沿用它自己的 170000（换掉反而可能让现在能过的判定掉档）。
fn os_version_for(id: &std::collections::BTreeMap<String, String>) -> String {
    let fp = id.get("FINGERPRINT").map(String::as_str).unwrap_or("");
    osv_pick(fp, &real_fingerprint(), &real_sdk())
}

/// 纯函数，方便单测：本机指纹就用真机 SDK，否则沿用预设的 170000。
fn osv_pick(fp: &str, real_fp: &str, sdk: &str) -> String {
    if !fp.is_empty() && !real_fp.is_empty() && fp == real_fp && !sdk.is_empty() {
        return sdk.to_string();
    }
    "170000".to_string()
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
    let index = crate::targets::installed_index().unwrap_or_default();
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
    let (brand, product, device) = fingerprint_parts(&fp);
    let mfr = manufacturer_of(&brand);
    let model = model_of(&product);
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

/// 把 Build.* 也伪装成身份那一套。默认关闭：除非用户在身份里显式写
/// `SPOOF_BUILD_MODEL=1`，因为 Play 会拿证词里的厂商/机型和系统自报值对照，
/// 对不上就掉到 BASIC。开了之后普通应用看到的 model/manufacturer 与证词一致。
pub fn build_props(paths: &Paths) -> Vec<(String, String)> {
    if get(paths, "SPOOF_BUILD_MODEL").as_deref() != Some("1") {
        return Vec::new();
    }
    let id = state::read_kv(&paths.file("identity"));
    let fp = id.get("FINGERPRINT").cloned().unwrap_or_default();
    let (brand, product, device) = fingerprint_parts(&fp);
    let model = id
        .get("MODEL")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| model_of(&product));
    let mfr = id
        .get("MANUFACTURER")
        .cloned()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| manufacturer_of(&brand));
    let mut out: Vec<(String, String)> = Vec::new();
    for (k, v) in [
        ("ro.product.brand", brand.clone()),
        ("ro.product.vendor.brand", brand),
        ("ro.product.model", model.clone()),
        ("ro.product.vendor.model", model),
        ("ro.product.device", device.clone()),
        ("ro.product.vendor.device", device.clone()),
        ("ro.build.product", device),
        ("ro.product.name", product.clone()),
        ("ro.product.vendor.name", product),
        ("ro.product.manufacturer", mfr.clone()),
        ("ro.product.vendor.manufacturer", mfr.clone()),
        ("ro.product.manufacturer_for_attestation", mfr),
    ] {
        if !v.is_empty() {
            out.push((k.to_string(), v));
        }
    }
    out
}

/// 证词标识（.kl-attest-ids）应当由身份指纹现推：brand/device/product/
/// manufacturer/model 五项里凡与当前身份不一致的，返回 (期望, 实际)。
/// 旧版本只在这两处产物缺失时补写，历史身份留下的旧值会一直挂着，
/// 而 TA 又直接读它，于是「证词说一台机、属性说另一台」。
pub fn attest_ids_drift(paths: &Paths) -> Option<(String, String)> {
    let id = state::read_kv(&paths.file("identity"));
    let fp = id.get("FINGERPRINT").cloned().unwrap_or_default();
    let (brand, product, device) = fingerprint_parts(&fp);
    if brand.is_empty() && product.is_empty() {
        return None;
    }
    let have = state::read_kv(&paths.file("attest_ids"));
    let mut want = Vec::new();
    let mut got = Vec::new();
    for (k, v) in [
        ("brand", brand.clone()),
        ("device", device.clone()),
        ("product", product.clone()),
        ("manufacturer", manufacturer_of(&brand)),
        ("model", model_of(&product)),
    ] {
        if v.is_empty() {
            continue;
        }
        let h = have.get(k).cloned().unwrap_or_default();
        if h != v {
            want.push(format!("{k}={v}"));
            got.push(format!("{k}={}", if h.is_empty() { "缺".to_string() } else { h }));
        }
    }
    if want.is_empty() {
        None
    } else {
        Some((want.join(" "), got.join(" ")))
    }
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


/// 指纹五段：`brand/product/device:release/build_id:type/tags`。
/// 只解析，不校验；校验在 `consistency()` 里做，返回的 detail 直接把问题说清楚。
pub struct FpParts {
    pub brand: String,
    pub product: String,
    pub device: String,
    pub release: String,
    pub build_id: String,
    pub kind: String,
    pub tags: String,
}

pub fn split_fingerprint(fp: &str) -> Option<FpParts> {
    // brand/product/device:release/build_id/incremental:type/tags —— 六段五个斜杠。
    let seg: Vec<&str> = fp.trim().split('/').collect();
    if seg.len() != 6 {
        return None;
    }
    let (device, release) = seg[2].split_once(':')?;
    let (_, kind) = seg[4].split_once(':')?;
    let build_id = seg[3];
    let tags = seg[5];
    if seg[0].is_empty() || seg[1].is_empty() || device.is_empty() || build_id.is_empty() {
        return None;
    }
    Some(FpParts {
        brand: seg[0].to_string(),
        product: seg[1].to_string(),
        device: device.to_string(),
        release: release.to_string(),
        build_id: build_id.to_string(),
        kind: kind.to_string(),
        tags: tags.to_string(),
    })
}

/// 构建号里的日期段：`ZP11.261016.008` → (2026, 10, 16)。
/// 只认独立的 6 位数字段，避免把 `16754936` 这种长串误当日��。
pub fn build_ymd(build_id: &str) -> Option<(i32, i32, i32)> {
    let mut found = None;
    for tok in build_id.split(|c: char| c == '.' || c == '-' || c == '_') {
        if tok.len() != 6 || !tok.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let y: i32 = tok[0..2].parse().ok()?;
        let m: i32 = tok[2..4].parse().ok()?;
        let d: i32 = tok[4..6].parse().ok()?;
        if (1..=12).contains(&m) && (1..=31).contains(&d) {
            found = Some((2000 + y, m, d));
        }
    }
    found
}

/// `2026-11-05` → (2026, 11, 5)。
pub fn ymd_of(s: &str) -> Option<(i32, i32, i32)> {
    let mut it = s.trim().split('-');
    let y: i32 = it.next()?.parse().ok()?;
    let m: i32 = it.next()?.parse().ok()?;
    let d: i32 = it.next()?.parse().ok()?;
    if it.next().is_some() || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some((y, m, d))
}

/// 补丁日期是否晚于构建日期。`None` 表示有一边解析不出来，不判定。
/// 这是检测器最爱抓的一条「自相矛盾」：补丁比系统构建还新。
pub fn patch_after_build(patch: &str, build_id: &str) -> Option<bool> {
    let p = ymd_of(patch)?;
    let b = build_ymd(build_id)?;
    Some(p > b)
}

/// 指纹与身份派生字段是否自洽：五段结构、type/tags、补丁 vs 构建日期、
/// 以及随包目录里同指纹那条的派生字段是否被旧版本写陈过。
/// 返回 (status, detail, hint)，status 取 `ok` / `warn` / `bad`。
pub fn consistency(paths: &Paths) -> (&'static str, String, &'static str) {
    let map = state::read_kv(&paths.file("identity"));
    let fp = map.get("FINGERPRINT").map(|s| s.trim().to_string()).unwrap_or_default();
    if fp.is_empty() {
        return ("warn", "身份里没有指纹".into(), "到设备身份页挑一份预设");
    }
    let parts = match split_fingerprint(&fp) {
        Some(p) => p,
        None => {
            return (
                "bad",
                "指纹不是五段式（brand/product/device:release/build_id:type/tags）".into(),
                "重新挑一份预设",
            )
        }
    };
    if parts.kind != "user" || parts.tags != "release-keys" {
        return (
            "bad",
            format!("指纹的 type/tags = {}/{}", parts.kind, parts.tags),
            "选 user/release-keys 的预设，否则与 ro.build.type 的伪装打架",
        );
    }
    let patch = map.get("SECURITY_PATCH").cloned().unwrap_or_default();
    if let Some(true) = patch_after_build(&patch, &parts.build_id) {
        let (y, m, d) = build_ymd(&parts.build_id).unwrap_or((0, 0, 0));
        return (
            "warn",
            format!("补丁 {patch} 比构建日期 {y:04}-{m:02}-{d:02} 新"),
            "换一份补丁不晚于构建日期的预设",
        );
    }
    if let Some(e) = catalog_entry(paths, &fp) {
        for key in ["MANUFACTURER", "MODEL", "OS_VERSION"] {
            let want = e.get(key).map(|s| s.trim().to_string()).unwrap_or_default();
            let have = map.get(key).map(|s| s.trim().to_string()).unwrap_or_default();
            if !want.is_empty() && !have.is_empty() && want != have {
                return (
                    "warn",
                    format!("{key} 与目录不一致：文件 {have} · 目录 {want}"),
                    "重新挑一次这份预设，让派生字段重写",
                );
            }
        }
    }
    let (y, m, d) = build_ymd(&parts.build_id).unwrap_or((0, 0, 0));
    (
        "ok",
        format!("{} · {} · 构建 {y:04}-{m:02}-{d:02}", parts.device, parts.kind),
        "",
    )
}

#[cfg(test)]
mod tests {
    use super::*;


    #[test]
    fn fingerprint_splits_five_parts() {
        let p = split_fingerprint("google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys")
            .expect("五段式");
        assert_eq!(p.brand, "google");
        assert_eq!(p.product, "frankel_beta");
        assert_eq!(p.device, "frankel");
        assert_eq!(p.build_id, "ZP11.261016.008");
        assert_eq!((p.kind.as_str(), p.tags.as_str()), ("user", "release-keys"));
        assert!(split_fingerprint("google/frankel_beta/frankel").is_none());
    }

    #[test]
    fn build_date_comes_from_six_digit_token() {
        assert_eq!(build_ymd("ZP11.261016.008"), Some((2026, 10, 16)));
        assert_eq!(build_ymd("AP4A.260105.002"), Some((2026, 1, 5)));
        // 长串里的 6 位数字不算日期
        assert_eq!(build_ymd("16754936"), None);
        assert_eq!(build_ymd("ZP11.261316.008"), None);
    }

    #[test]
    fn patch_newer_than_build_is_flagged() {
        assert_eq!(patch_after_build("2026-10-05", "ZP11.261016.008"), Some(false));
        assert_eq!(patch_after_build("2026-11-05", "ZP11.261016.008"), Some(true));
        assert_eq!(patch_after_build("", "ZP11.261016.008"), None);
    }

    #[test]
    fn catalog_entries_are_self_consistent() {
        // 随包目录（仓库根的 identities.json）每一条都要：六段式、user/release-keys、
        // 补丁日期不晚于构建日期 —— 最后这条是检测器最容易抓的「自相矛盾」。
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../identities.json");
        let text = std::fs::read_to_string(path).expect("读 identities.json");
        const FP: &str = "\"FINGERPRINT\": \"";
        const SP: &str = "\"SECURITY_PATCH\": \"";
        let mut fp = String::new();
        let mut checked = 0;
        for line in text.lines() {
            if let Some(pos) = line.find(FP) {
                let rest = &line[pos + FP.len()..];
                fp = rest[..rest.find('"').unwrap_or(0)].to_string();
                let p = split_fingerprint(&fp).unwrap_or_else(|| panic!("不是六段式：{fp}"));
                assert_eq!((p.kind.as_str(), p.tags.as_str()), ("user", "release-keys"), "type/tags 不对：{fp}");
                checked += 1;
            } else if let Some(pos) = line.find(SP) {
                let rest = &line[pos + SP.len()..];
                let patch = &rest[..rest.find('"').unwrap_or(0)];
                let p = split_fingerprint(&fp).unwrap_or_else(|| panic!("没有指纹就来了补丁：{patch}"));
                match patch_after_build(patch, &p.build_id) {
                    Some(true) => panic!("补丁 {patch} 比构建 {} 新：{fp}", p.build_id),
                    Some(false) => {
                        checked += 1;
                    }
                    None => panic!("补丁或构建日期解析不出来：{patch} / {} / {fp}", p.build_id),
                }
            }
        }
        assert!(checked >= 20, "只检查了 {checked} 项，identities.json 格式可能变了");
    }

    /// 随包种的默认身份（module/identity.prop）也得自洽：
    /// 补丁不能晚于构建，否则开箱 doctor 就直接一条 warn。
    #[test]
    fn shipped_default_identity_is_self_consistent() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../module/identity.prop");
        let text = std::fs::read_to_string(path).unwrap_or_default();
        assert!(!text.is_empty(), "读不到 module/identity.prop");
        let kv: std::collections::BTreeMap<String, String> = text
            .lines()
            .filter_map(|l| l.split_once('='))
            .map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))
            .collect();
        let fp = kv.get("FINGERPRINT").cloned().unwrap_or_default();
        let parts = split_fingerprint(&fp).unwrap_or_else(|| panic!("默认身份指纹解析不了：{fp}"));
        assert_eq!((parts.kind.as_str(), parts.tags.as_str()), ("user", "release-keys"));
        let patch = kv.get("SECURITY_PATCH").cloned().unwrap_or_default();
        assert_eq!(
            patch_after_build(&patch, &parts.build_id),
            Some(false),
            "默认身份补丁 {patch} 比构建 {} 新",
            parts.build_id
        );
    }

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

    /// SHOWN 里的键必须可写，否则界面能读不能写。
    #[test]
    fn shown_keys_are_writable() {
        for k in SHOWN {
            assert!(ALLOWED.contains(&k), "SHOWN 里的 {k} 不可写");
        }
    }

    /// Build.* 伪装默认关；开了以后 model/manufacturer/device 全跟着身份走。
    #[test]
    fn build_props_follow_spoof_flag() {
        let p = temp_paths("buildprops");
        std::fs::create_dir_all(&p.home).unwrap();
        std::fs::create_dir_all(&p.ks).unwrap();
        let fp = "google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys";
        let body = format!("FINGERPRINT={fp}\nSECURITY_PATCH=2026-10-05\n");
        save(&p, &crate::b64::encode(body.as_bytes())).unwrap();
        assert!(build_props(&p).is_empty(), "默认不该动 Build.*");
        let body =
            format!("FINGERPRINT={fp}\nSECURITY_PATCH=2026-10-05\nMODEL=Pixel 10\nMANUFACTURER=Google\nSPOOF_BUILD_MODEL=1\n");
        save(&p, &crate::b64::encode(body.as_bytes())).unwrap();
        let props = build_props(&p);
        let get = |k: &str| props.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
        assert_eq!(get("ro.product.model").as_deref(), Some("Pixel 10"));
        assert_eq!(get("ro.product.manufacturer").as_deref(), Some("Google"));
        assert_eq!(get("ro.product.device").as_deref(), Some("frankel"));
        let _ = std::fs::remove_dir_all(p.home.parent().unwrap_or(std::path::Path::new("/tmp")));
    }

    /// 派生文件里的证词标识必须跟着身份指纹走，否则 TA 会报一台机器、属性报另一台。
    #[test]
    fn attest_ids_drift_tracks_identity() {
        let p = temp_paths("drift");
        std::fs::create_dir_all(&p.home).unwrap();
        std::fs::create_dir_all(&p.ks).unwrap();
        let fp = "google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys";
        let body = format!("FINGERPRINT={fp}\nSECURITY_PATCH=2026-10-05\n");
        save(&p, &crate::b64::encode(body.as_bytes())).unwrap();
        assert_eq!(attest_ids_drift(&p), None, "刚保存完应当自洽");
        std::fs::write(
            p.file("attest_ids"),
            "brand=google\ndevice=caiman\nproduct=caiman_beta\nmanufacturer=Google\nmodel=caiman\n",
        )
        .unwrap();
        let (want, got) = attest_ids_drift(&p).expect("旧标识应被识别为不一致");
        assert!(want.contains("device=frankel"), "{want}");
        assert!(got.contains("device=caiman"), "{got}");
        let _ = std::fs::remove_dir_all(p.home.parent().unwrap_or(std::path::Path::new("/tmp")));
    }

    fn kv(pairs: &[(&str, &str)]) -> std::collections::BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    /// 三个补丁级别只由 SECURITY_PATCH 推导，不再单独存。
    #[test]
    fn effective_patch_derives_from_security_patch() {
        let (osv, osp, vp, bp) = effective_patch(&kv(&[("SECURITY_PATCH", "2026-11-05")]));
        assert_eq!(
            (osv.as_str(), osp.as_str(), vp.as_str(), bp.as_str()),
            ("170000", "202611", "20261105", "20261105")
        );
        let (_, osp, vp, _) = effective_patch(&kv(&[("SECURITY_PATCH", "")]));
        assert!(osp.is_empty() && vp.is_empty(), "空补丁不该推导出假日期");
    }

    fn temp_paths(tag: &str) -> Paths {
        let tmp = std::env::temp_dir().join(format!("kl-ident-{tag}-{}", std::process::id()));
        Paths {
            moddir: tmp.join("mod"),
            home: tmp.join("home"),
            ks: tmp.join("ks"),
        }
    }

    /// 保存时只认用户提交的两项，其余键从随包目录的同一条目补全后落盘。
    #[test]
    fn save_materializes_catalog_entry() {
        let p = temp_paths("catalog");
        state::ensure_dir_private(&p.home).unwrap();
        state::write_atomic(
            &p.file("identity"),
            b"FINGERPRINT=google/frankel_beta/frankel:17/BP1A/1:user/release-keys\nSECURITY_PATCH=2026-10-05\nOS_PATCH=202610\nspoofBuild=true\n",
            "root:root",
            0o600,
            None,
        )
        .unwrap();
        let webroot = p.moddir.join("webroot");
        std::fs::create_dir_all(&webroot).unwrap();
        let catalog = r#"{"entries":[{"FINGERPRINT":"google/frankel_beta/frankel:17/BP1A/1:user/release-keys","MANUFACTURER":"Google","MODEL":"Pixel 10","OS_VERSION":"170000","OS_PATCH":"202611","VENDOR_PATCH":"20261105","BOOT_PATCH":"20261105","DEVICE_INITIAL_SDK_INT":36}]}"#;
        std::fs::write(webroot.join("identities.json"), catalog).unwrap();
        let b64 = crate::b64::encode(b"SECURITY_PATCH=2026-11-05\n");
        save(&p, &b64).unwrap();
        let saved = state::read_kv(&p.file("identity"));
        assert_eq!(saved.get("SECURITY_PATCH").map(String::as_str), Some("2026-11-05"));
        assert_eq!(saved.get("MODEL").map(String::as_str), Some("Pixel 10"));
        assert_eq!(
            saved.get("DEVICE_INITIAL_SDK_INT").map(String::as_str),
            Some("36"),
            "首次 API 必须从目录带进文件，缺了真机只拿 BASIC"
        );
        assert_eq!(saved.get("OS_PATCH").map(String::as_str), Some("202611"));
        assert_eq!(saved.get("spoofBuild").map(String::as_str), Some("true"));
        let patch = state::read_text(&p.file("uid_patch")).unwrap();
        assert!(patch.contains("default 170000 202611 20261105 20261105"));
        // identity 命令要报文件里真正写进证词的机型，而不是再按 product 推一遍
        // （frankel 会推成 "frankel"，和证书里的 "Pixel 10" 对不上）。
        let shown = run(&p).unwrap().finish();
        assert!(shown.contains("\"model\":\"Pixel 10\""), "{shown}");
        assert!(shown.contains("\"manufacturer\":\"Google\""), "{shown}");

        // 只改补丁日期时，目录里旧的 OS_PATCH/VENDOR_PATCH 必须被重新推导覆盖，
        // 否则 identity.prop 与 .kl-hal-info 会一个说 11 月、一个说 12 月。
        let b64 = crate::b64::encode(b"SECURITY_PATCH=2026-12-05\n");
        save(&p, &b64).unwrap();
        let saved = state::read_kv(&p.file("identity"));
        assert_eq!(saved.get("SECURITY_PATCH").map(String::as_str), Some("2026-12-05"));
        assert_eq!(saved.get("OS_PATCH").map(String::as_str), Some("202612"));
        assert_eq!(saved.get("VENDOR_PATCH").map(String::as_str), Some("20261205"));
        assert_eq!(saved.get("BOOT_PATCH").map(String::as_str), Some("20261205"));
        let hal = state::read_kv(&p.file("hal_info"));
        assert_eq!(hal.get("os_patch").map(String::as_str), Some("202612"));

        let _ = std::fs::remove_dir_all(p.home.parent().unwrap_or(std::path::Path::new("/tmp")));
        let _ = p;
    }
}

#[cfg(test)]
mod real_build_tests {
    use super::*;

    #[test]
    fn prop_from_reads_first_hit_in_order() {
        let dir = std::env::temp_dir().join(format!("kl-real-props-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let a = dir.join("system.prop");
        let b = dir.join("vendor.prop");
        std::fs::write(&a, "ro.product.model=First\n").unwrap();
        std::fs::write(&b, "ro.product.model=Second\n").unwrap();
        let av = a.to_string_lossy().to_string();
        let bv = b.to_string_lossy().to_string();
        assert_eq!(prop_from(&[&av, &bv], &["ro.product.model"]), "First");
        assert_eq!(prop_from(&[&bv], &["ro.product.model"]), "Second");
        assert_eq!(prop_from(&[&bv], &["ro.product.manufacturer"]), "");
        let _ = std::fs::remove_dir_all(&dir);
    }
    #[test]
    fn osv_pick_uses_real_sdk_only_for_real_fingerprint() {
        let real = "Sony/XQ-DQ72/XQ-DQ72:15/67.2.A.3.178/x:user/release-keys";
        assert_eq!(osv_pick(real, real, "35"), "35");
        assert_eq!(osv_pick("google/frankel:17/BP1A/1:user/release-keys", real, "35"), "170000");
        assert_eq!(osv_pick(real, "", "35"), "170000");
    }
    #[test]
    fn release_mismatch_flags_version_rewritten_roms() {
        assert!(release_mismatch("15", "17"));
        assert!(!release_mismatch("17", "17"));
        assert!(!release_mismatch("", "17"));
    }
}
