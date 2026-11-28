//! v4 shell 热命令的 Rust 实现：一次进程、零 fork。
//! 输出与 webui.sh 的对应命令逐字一致；shell 侧保留同名兜底。

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::Write;
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

const HOME: &str = "/data/adb/keylens";
const KS: &str = "/data/misc/keystore";

fn out(s: &str) {
    let _ = std::io::stdout().write_all(s.as_bytes());
}
fn kv(k: &str, v: &str) {
    out(&format!("{k}={v}\n"));
}
fn read(p: &str) -> Option<String> {
    fs::read_to_string(p).ok()
}
fn now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}
fn moddir() -> String {
    std::env::var("KEYLENS_MODDIR").unwrap_or_else(|_| "/data/adb/modules/keylens".to_string())
}

/* 与 shell 的 kl_derive 同源：sha256(seed || label) 的十六进制。 */
fn sha256(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];
    let bitlen = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bitlen.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let mut v = h;
        for i in 0..64 {
            let s1 = v[4].rotate_right(6) ^ v[4].rotate_right(11) ^ v[4].rotate_right(25);
            let ch = (v[4] & v[5]) ^ (!v[4] & v[6]);
            let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = v[0].rotate_right(2) ^ v[0].rotate_right(13) ^ v[0].rotate_right(22);
            let maj = (v[0] & v[1]) ^ (v[0] & v[2]) ^ (v[1] & v[2]);
            let t2 = s0.wrapping_add(maj);
            v[7] = v[6]; v[6] = v[5]; v[5] = v[4];
            v[4] = v[3].wrapping_add(t1);
            v[3] = v[2]; v[2] = v[1]; v[1] = v[0];
            v[0] = t1.wrapping_add(t2);
        }
        for i in 0..8 {
            h[i] = h[i].wrapping_add(v[i]);
        }
    }
    let mut out = [0u8; 32];
    for i in 0..8 {
        out[i * 4..i * 4 + 4].copy_from_slice(&h[i].to_be_bytes());
    }
    out
}

fn derive(label: &str) -> String {
    let seed = fs::read(format!("{KS}/.kl-seed")).unwrap_or_default();
    if seed.len() < 32 {
        return String::new();
    }
    let mut data = seed;
    data.extend_from_slice(label.as_bytes());
    sha256(&data).iter().map(|b| format!("{b:02x}")).collect()
}

fn boot_hash_value() -> String {
    cache()
        .get("boothash")
        .filter(|v| !v.is_empty())
        .cloned()
        .unwrap_or_else(|| derive("boothash"))
}
fn boot_key_value() -> String {
    cache()
        .get("bootkey")
        .filter(|v| !v.is_empty())
        .cloned()
        .unwrap_or_else(|| derive("bootkey"))
}
fn count_lines(p: &str) -> usize {
    read(p)
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0)
}

fn cache() -> HashMap<String, String> {
    let mut m = HashMap::new();
    if let Some(s) = read(&format!("{HOME}/boot.cache")) {
        for line in s.lines() {
            if let Some((k, v)) = line.split_once('=') {
                m.insert(k.trim().to_string(), v.to_string());
            }
        }
    }
    m
}

fn keybox_not_after() -> String {
    read(&format!("{KS}/.kl-status"))
        .and_then(|s| {
            s.lines()
                .find_map(|l| l.strip_prefix("not_after=").map(|v| v.trim().to_string()))
        })
        .unwrap_or_default()
}

fn days_left(ms: &str) -> String {
    if ms.is_empty() {
        return String::new();
    }
    let sec = if ms.len() >= 13 {
        ms[..ms.len() - 3].parse::<i64>().unwrap_or(0)
    } else {
        ms.parse::<i64>().unwrap_or(0)
    };
    ((sec - now_secs()) / 86_400).to_string()
}

fn keystore_pid() -> Option<u32> {
    let dir = fs::read_dir("/proc").ok()?;
    for e in dir.flatten() {
        let name = e.file_name();
        let name = name.to_string_lossy();
        if !name.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let comm = read(&format!("/proc/{name}/comm")).unwrap_or_default();
        if comm.trim() == "keystore2" {
            return name.parse().ok();
        }
    }
    None
}

fn injected(pid: u32) -> bool {
    read(&format!("/proc/{pid}/maps"))
        .map(|m| m.contains("/data/misc/keystore/.kl-keylens.so") || m.contains("kl-keylens"))
        .unwrap_or(false)
}

fn lib_state() -> &'static str {
    let modlib = format!("{}/lib/libkeylens.so", moddir());
    let lib = format!("{KS}/.kl-keylens.so");
    if !fs::metadata(&modlib).is_ok() || !fs::metadata(&lib).is_ok() {
        return "missing";
    }
    match (fs::read(&modlib), fs::read(&lib)) {
        (Ok(a), Ok(b)) if a == b => "match",
        _ => "stale",
    }
}

fn getprop_all() -> HashMap<String, String> {
    let mut m = HashMap::new();
    if let Ok(o) = Command::new("getprop").output() {
        let s = String::from_utf8_lossy(&o.stdout);
        for line in s.lines() {
            if let Some((name, rest)) = line.strip_prefix('[').and_then(|l| l.split_once("]: [")) {
                m.insert(name.to_string(), rest.trim_end_matches(']').to_string());
            }
        }
    }
    m
}

fn props_ok(props: &HashMap<String, String>) -> bool {
    let bh = boot_hash_value();
    !bh.is_empty()
        && props.get("ro.boot.vbmeta.digest").map(String::as_str) == Some(bh.as_str())
        && props.get("ro.boot.verifiedbootstate").map(String::as_str) == Some("green")
        && props.get("ro.boot.flash.locked").map(String::as_str) == Some("1")
}

pub fn status() {
    let pid = keystore_pid();
    let injected = pid.map(injected).unwrap_or(false);
    let ls = lib_state();
    let not_after = keybox_not_after();
    let days = days_left(&not_after);
    let wpid = read(&format!("{HOME}/watchdog.pid"))
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let wd = if !wpid.is_empty() && fs::metadata(format!("/proc/{wpid}")).is_ok() {
        "alive"
    } else {
        "down"
    };
    let cache = cache();
    let props = getprop_all();
    let pok = props_ok(&props);
    let masking = if fs::metadata(format!("{HOME}/props_off")).is_ok() { "off" } else { "on" };
    let autosync = if fs::metadata(format!("{HOME}/autosync_off")).is_ok() { "off" } else { "on" };
    let target_file = format!("{HOME}/targets");
    let keybox_file = format!("{KS}/.kl-keybox.xml");
    let keybox_exists = fs::metadata(&keybox_file).is_ok();
    let seed_exists = fs::metadata(format!("{KS}/.kl-seed")).is_ok();
    let seed_bytes = cache
        .get("seedbytes")
        .cloned()
        .unwrap_or_else(|| fs::metadata(format!("{KS}/.kl-seed")).map(|m| m.len().to_string()).unwrap_or_else(|_| "0".into()));
    let pif = if fs::metadata("/data/adb/modules/playintegrityfix").is_ok()
        || fs::metadata("/data/adb/modules_update/playintegrityfix").is_ok()
    {
        "present"
    } else {
        "absent"
    };
    let entries = count_lines(&target_file);
    let mut state = "ok";
    if pid.is_none() || !injected || !keybox_exists || !seed_exists {
        state = "bad";
    } else if ls != "match" || wd != "alive" || (masking == "on" && !pok) {
        state = "warn";
    } else if let Ok(d) = days.parse::<i64>() {
        if d <= 7 {
            state = "warn";
        }
    }
    let version = read(&format!("{}/module.prop", moddir()))
        .and_then(|s| {
            s.lines()
                .find_map(|l| l.strip_prefix("version=").map(|v| v.trim().to_string()))
        })
        .unwrap_or_default();
    let pid_s = pid.map(|p| p.to_string()).unwrap_or_default();
    let injected_s = if injected { "1" } else { "0" };
    kv("state", state);
    kv("backend", "keylens");
    kv("backend_name", "KeyMint");
    kv("mod_id", "keylens");
    kv("mod_version", &version);
    kv("target_file", &target_file);
    kv("target_exists", "1");
    kv("target_entries", &entries.to_string());
    kv("keybox_file", &keybox_file);
    kv("keybox_exists", if keybox_exists { "1" } else { "0" });
    kv("keybox_not_after", &not_after);
    kv("keybox_days", &days);
    kv("keystore_pid", &pid_s);
    kv("injected", injected_s);
    kv("lib_state", ls);
    kv("seed_bytes", &seed_bytes);
    kv("watchdog", wd);
    kv("daemon_alive", if wd == "alive" { "1" } else { "0" });
    kv("pif", pif);
    kv("props_masking", masking);
    kv("autosync", autosync);
    kv("props_ok", if pok { "1" } else { "0" });
    kv("log_file", &format!("{HOME}/keylens.log"));
    let day_s = if days.is_empty() { "?".to_string() } else { days.clone() };
    kv(
        "description",
        &format!(
            "KeyLens · {} · keybox {} 天",
            if injected { "已注入" } else { "未注入" },
            day_s
        ),
    );
}

pub fn identity() {
    const KEYS: &[&str] = &[
        "FINGERPRINT", "MANUFACTURER", "MODEL", "SECURITY_PATCH", "OS_VERSION", "OS_PATCH",
        "VENDOR_PATCH", "BOOT_PATCH", "DEVICE_INITIAL_SDK_INT", "PROP_OVERRIDES",
        "spoofBuild", "spoofProps", "spoofVendingBuild",
    ];
    let text = read(&format!("{HOME}/identity.prop")).unwrap_or_default();
    let mut seen: HashMap<String, bool> = HashMap::new();
    for line in text.lines() {
        if let Some((k, v)) = line.split_once('=') {
            let key = k.trim();
            if KEYS.contains(&key) && !seen.contains_key(key) {
                kv(key, v);
                seen.insert(key.to_string(), true);
            }
        }
    }
    for k in KEYS {
        if !seen.contains_key(*k) {
            kv(k, "");
        }
    }
}

fn target_names(text: &str) -> impl Iterator<Item = &str> {
    text.lines().map(str::trim).filter(|name| !name.is_empty())
}

pub fn targets() {
    let text = read(&format!("{HOME}/targets")).unwrap_or_default();
    let names: BTreeSet<_> = target_names(&text).collect();
    let mut stdout = std::io::BufWriter::new(std::io::stdout().lock());
    for name in names {
        let _ = writeln!(stdout, "{name}");
    }
}

fn write_target_meta(mut output: impl Write, targets: &str, packages: &str) -> std::io::Result<()> {
    let mut uids: HashMap<_, _> = target_names(targets).map(|name| (name, "")).collect();
    if uids.is_empty() {
        return Ok(());
    }
    for row in packages.lines() {
        let mut fields = row.split_whitespace();
        if let (Some(package), Some(uid)) = (fields.next(), fields.next()) {
            if let Some(value) = uids.get_mut(package) {
                *value = uid;
            }
        }
    }
    for name in target_names(targets) {
        writeln!(output, "{name}\t{name}\tplain\t{}", uids[name])?;
    }
    output.flush()
}

#[cfg(test)]
mod tests {
    use super::write_target_meta;

    #[test]
    fn target_metadata_includes_uninstalled_targets_in_list_order() {
        let mut output = Vec::new();
        write_target_meta(
            &mut output,
            "com.example.missing\n com.example.app \n\ncom.example.app\n",
            "com.example.unrelated 1000\ncom.example.app 10200\ncom.example.app 10201 0\n",
        )
        .unwrap();
        assert_eq!(
            output,
            b"com.example.missing\tcom.example.missing\tplain\t\n\
              com.example.app\tcom.example.app\tplain\t10201\n\
              com.example.app\tcom.example.app\tplain\t10201\n"
        );
    }
}

pub fn target_meta() {
    let targets = match fs::read_to_string(format!("{HOME}/targets")) {
        Ok(text) => text,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return,
        Err(err) => {
            eprintln!("targets: {err}");
            std::process::exit(1);
        }
    };
    if target_names(&targets).next().is_none() {
        return;
    }
    let packages = read("/data/system/packages.list").unwrap_or_default();
    let stdout = std::io::BufWriter::new(std::io::stdout().lock());
    let _ = write_target_meta(stdout, &targets, &packages);
}

pub fn props() {
    let boothash = boot_hash_value();
    let bootkey = boot_key_value();
    let want: &[(&str, &str)] = &[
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
    let cur = getprop_all();
    for (name, w) in want {
        let c = cur.get(*name).map(String::as_str).unwrap_or("");
        let st = if c.is_empty() {
            "missing"
        } else if c == *w {
            "ok"
        } else {
            "diff"
        };
        out(&format!("{name}\t{c}\t{w}\t{st}\n"));
    }
}

pub fn keybox_pool() {
    let manifest = read(&format!("{HOME}/keyboxes/manifest.tsv")).unwrap_or_default();
    let active = fs::read(format!("{KS}/.kl-keybox.xml")).ok();
    for line in manifest.lines() {
        if line.trim().is_empty() {
            continue;
        }
        let f: Vec<&str> = line.split('\t').collect();
        if f.len() < 3 {
            continue;
        }
        let file = f[2];
        let path = format!("{HOME}/keyboxes/{file}");
        let data = match fs::read(&path) {
            Ok(d) => d,
            Err(_) => continue,
        };
        let after = f[1];
        let days = days_left(after);
        let is_active = active.as_deref() == Some(data.as_slice());
        let st = if days.parse::<i64>().map(|d| d < 0).unwrap_or(false) {
            "expired"
        } else {
            "valid"
        };
        out(&format!("{file}\t{after}\t{days}\t{}\t{st}\n", if is_active { 1 } else { 0 }));
    }
}

pub fn boot_hash() {
    let bh = boot_hash_value();
    let cur = getprop_all()
        .get("ro.boot.vbmeta.digest")
        .cloned()
        .unwrap_or_default();
    let st = if !bh.is_empty() && bh == cur { "ok" } else { "diff" };
    kv("mode", "auto");
    kv("source", "seed");
    kv("configured", "");
    kv("effective", &bh);
    kv("current", &cur);
    kv("status", st);
}
