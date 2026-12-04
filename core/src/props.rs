//! 属性伪装：期望值表 + 现状比对 + 应用。
//!
//! 期望表与 TA 写进证词里的 bootkey/boothash 同源（都来自 seed 派生），
//! 所以属性页看到的和出证用的不会打架。

use std::collections::HashMap;
use std::process::Command;

use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::sha256;
use crate::state;

pub struct Row {
    pub name: String,
    pub current: String,
    pub want: String,
}

impl Row {
    pub fn status(&self) -> &'static str {
        if self.current.is_empty() {
            "missing"
        } else if self.current == self.want {
            "ok"
        } else {
            "diff"
        }
    }
}

/// boot.cache 里的 bootkey/boothash，缺失时现算（与 v4 的 kl_derive 同式）。
fn boot_values(paths: &Paths) -> (String, String) {
    let cache = state::read_kv(&paths.file("boot_cache"));
    let mut bootkey = cache.get("bootkey").cloned().unwrap_or_default();
    let mut boothash = cache.get("boothash").cloned().unwrap_or_default();
    if bootkey.is_empty() || boothash.is_empty() {
        let seed = std::fs::read(paths.file("seed")).unwrap_or_default();
        if bootkey.is_empty() {
            bootkey = sha256::derive_hex(&seed, "bootkey");
        }
        if boothash.is_empty() {
            boothash = sha256::derive_hex(&seed, "boothash");
        }
    }
    (bootkey, boothash)
}

/// 17 项期望值（顺序与 v4 的 kl_props_expected 一致）。
pub fn expected(paths: &Paths) -> Vec<(String, String)> {
    let (bootkey, boothash) = boot_values(paths);
    let pairs = [
        ("ro.boot.vbmeta.digest", boothash.as_str()),
        ("ro.boot.vbmeta.public_key_digest", bootkey.as_str()),
        ("ro.boot.vbmeta.device_state", "locked"),
        ("ro.boot.flash.locked", "1"),
        ("ro.secureboot.lockstate", "locked"),
        ("ro.boot.verifiedbootstate", "green"),
        ("ro.boot.veritymode", "enforcing"),
        ("ro.boot.selinux", "enforcing"),
        ("vendor.boot.verifiedbootstate", "green"),
        ("vendor.boot.vbmeta.device_state", "locked"),
        ("sys.oem_unlock_allowed", "0"),
        ("ro.adb.secure", "1"),
        ("ro.debuggable", "0"),
        ("ro.force.debuggable", "0"),
        ("ro.secure", "1"),
        ("ro.build.type", "user"),
        ("ro.build.tags", "release-keys"),
    ];
    let mut out: Vec<(String, String)> = pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    // type 伪装成 user 之后，出厂 flavor 的 `-userdebug` 尾巴会和它打架（检测器叫 type drift）。
    if let Some(flavor) = crate::identity::flavor(paths) {
        out.push(("ro.build.flavor".to_string(), flavor));
    }
    // 厂商名默认不动：Play 会拿证词里的 manufacturer 和系统自报的厂商对照，
    // 改过之后实测从 3/3 掉到只剩 BASIC。只有用户显式在身份里写
    // `PROP_MANUFACTURER=<厂商>` 才伪装（用来对齐 RKP 链里写死的厂商）。
    // 显式开了 SPOOF_BUILD_MODEL 才把 Build.* 也换掉；最后还是按 key 去重，
    // 后写的那份生效（用户手写的 PROP_MANUFACTURER 优先于身份推导）。
    for pair in crate::identity::build_props(paths) {
        out.retain(|(k, _)| k != &pair.0);
        out.push(pair);
    }
    if let Some(m) = crate::identity::get(paths, "PROP_MANUFACTURER") {
        for key in [
            "ro.product.manufacturer",
            "ro.product.vendor.manufacturer",
            "ro.product.manufacturer_for_attestation",
        ] {
            out.push((key.to_string(), m.clone()));
        }
    }
    out
}

fn current_props() -> HashMap<String, String> {
    crate::sys::props_table().cloned().unwrap_or_default()
}

pub fn rows(paths: &Paths) -> Vec<Row> {
    let cur = current_props();
    expected(paths)
        .into_iter()
        .map(|(name, want)| {
            let current = cur.get(&name).cloned().unwrap_or_default();
            Row { name, current, want }
        })
        .collect()
}

pub fn show(paths: &Paths) -> Result<J> {
    let rows = rows(paths);
    let mut d = J::obj();
    d.boolean("masking", !paths.file("props_off").exists())
        .uint("count", rows.len() as u64);
    d.arr_with("rows", |arr| {
        for r in &rows {
            let mut o = J::obj();
            o.str("name", &r.name)
                .str("current", &r.current)
                .str("want", &r.want)
                .str("status", r.status());
            arr.push_raw(&o.finish());
        }
    });
    Ok(d)
}

fn resetprop_bin() -> String {
    let ksu = "/data/adb/ksu/bin/resetprop";
    if std::path::Path::new(ksu).exists() {
        ksu.to_string()
    } else {
        "resetprop".to_string()
    }
}

pub fn apply(paths: &Paths) -> Result<J> {
    if !paths.file("seed").exists() {
        return Err(Error::BadState("seed missing".into()));
    }
    let bin = resetprop_bin();
    // 先读一次现状，只写「还不一样」的项：开机时全都要写，但从界面点「应用」
    // 大多已经一致，能省掉十几次 fork。每个 resetprop 进程 50ms 上下。
    let before = crate::sys::read_props().unwrap_or_default();

    // 关掉 SPOOF_BUILD_MODEL 时要把上次改过的 Build.* 还原：真值在开启时
    // 记进 .kl-build-props.bak，关掉时按表写回去再删掉这份备份。
    let build_props = crate::identity::build_props(paths);
    let spoof_on = !build_props.is_empty();
    let backup = paths.home.join(".kl-build-props.bak");
    if spoof_on && !backup.exists() {
        let mut body = String::new();
        for (k, _) in &build_props {
            if let Some(v) = before.get(k) {
                body.push_str(&format!("{k}={v}\n"));
            }
        }
        let _ = state::write_atomic(&backup, body.as_bytes(), "root:root", 0o600, None);
    }
    let restore: Vec<(String, String)> = if !spoof_on && backup.exists() {
        state::read_kv(&backup).into_iter().collect()
    } else {
        Vec::new()
    };

    let pending: Vec<(String, String)> = expected(paths)
        .into_iter()
        .chain(restore.iter().cloned())
        .filter(|(name, want)| before.get(name).map(|v| v == want).unwrap_or(false) == false)
        .collect();
    let skipped = expected(paths).len() - pending.len();
    let mut attempted = 0u32;
    if !pending.is_empty() {
        // 一次性成批写：`resetprop -n --file` 处理整张表也只起一个进程（~50ms）。
        let tmp = paths.home.join(".props.in");
        let body: String = pending
            .iter()
            .map(|(k, v)| format!("{k}={v}\n"))
            .collect();
        // 进程 umask=0，裸 fs::write 会留 0644；这份临时文件里是整个伪装表，写 0600。
        let wrote = state::write_atomic(&tmp, body.as_bytes(), "root:root", 0o600, None).is_ok();
        let batched = wrote
            && Command::new(&bin)
                .arg("-n")
                .arg("--file")
                .arg(&tmp)
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
        let _ = std::fs::remove_file(&tmp);
        if batched {
            attempted = pending.len() as u32;
        } else {
            // 老版本 resetprop 不认 --file 时逐项写，保证功能不退化。
            for (name, want) in &pending {
                let _ = Command::new(&bin).arg("-n").arg(name).arg(want).status();
                attempted += 1;
            }
        }
    }
    if !restore.is_empty() {
        let _ = std::fs::remove_file(&backup);
    }
    let after = crate::sys::read_props().unwrap_or_default();
    let rows = rows_for(&after, paths);
    let mismatch = rows.iter().filter(|r| r.status() != "ok").count();
    write_cache(paths, mismatch);
    let mut d = J::obj();
    d.uint("applied", attempted as u64)
        .uint("skipped", skipped as u64)
        .uint("mismatch", mismatch as u64);
    d.arr_str(
        "diff",
        &rows
            .iter()
            .filter(|r| r.status() != "ok")
            .map(|r| r.name.clone())
            .collect::<Vec<_>>(),
    );
    Ok(d)
}

fn rows_for(cur: &HashMap<String, String>, paths: &Paths) -> Vec<Row> {
    expected(paths)
        .into_iter()
        .map(|(name, want)| {
            let current = cur.get(&name).cloned().unwrap_or_default();
            Row { name, current, want }
        })
        .collect()
}

/// 缓存最近一次应用后的不符项数：doctor 每次体检都 fork 一次 getprop（50ms 上下），
/// 而属性只在开机、改身份、手动应用时变，没必要每回都现查。
fn write_cache(paths: &Paths, mismatch: usize) {
    let body = format!("mismatch={mismatch}\nts={}\n", crate::cmd::status::now_ms());
    let _ = state::write_atomic(
        &paths.file("props_cache"),
        body.as_bytes(),
        "root:root",
        0o600,
        None,
    );
}

/// 读缓存；超过 `max_age_ms` 视为过期。
pub fn cached_mismatch(paths: &Paths, max_age_ms: i64) -> Option<usize> {
    let kv = state::read_kv(&paths.file("props_cache"));
    let mismatch: usize = kv.get("mismatch")?.parse().ok()?;
    let ts: i64 = kv.get("ts")?.parse().ok()?;
    let age = crate::cmd::status::now_ms().saturating_sub(ts);
    if age <= max_age_ms {
        Some(mismatch)
    } else {
        None
    }
}

/// 身份或开关变了，旧缓存立刻作废。
pub fn invalidate(paths: &Paths) {
    let _ = std::fs::remove_file(paths.file("props_cache"));
}

/// 现算一次并写回缓存：体检在缓存过期时用它，免得下一次体检又 fork 一遍 getprop。
pub fn refresh_cache(paths: &Paths) -> usize {
    let mismatch = rows(paths).iter().filter(|r| r.status() != "ok").count();
    write_cache(paths, mismatch);
    mismatch
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expected_has_seventeen_rows() {
        let p = Paths::load();
        // 17 个固定项；身份存在时再加 flavor 与厂商三路（这里没有 /data，所以只保证下限）。
        assert!(expected(&p).len() >= 17);
        assert!(expected(&p).iter().any(|(k, _)| k == "ro.build.tags"));
    }

    #[test]
    fn flavor_follows_identity() {
        let dir = std::env::temp_dir().join(format!("kl-props-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let identity = dir.join("identity.prop");
        std::fs::write(
            &identity,
            "FINGERPRINT=google/frankel_beta/frankel:CANARY/ZP11.261016.008/16754936:user/release-keys\n",
        )
        .unwrap();
        let p = crate::paths::Paths {
            moddir: dir.clone(),
            home: dir.clone(),
            ks: dir.clone(),
        };
        let rows = expected(&p);
        let flavor = rows.iter().find(|(k, _)| k == "ro.build.flavor");
        assert_eq!(flavor.map(|(_, v)| v.as_str()), Some("frankel_beta-user"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
