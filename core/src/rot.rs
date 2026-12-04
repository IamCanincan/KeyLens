//! RootOfTrust 取值来源。
//!
//! keybox 的叶证书里通常带一份 KeyDescription（OID 1.3.6.1.4.1.11129.2.1.17），
//! 其中 teeEnforced 记录了签发方当时的 verified boot 取值（verifiedBootKey /
//! verifiedBootHash / deviceLocked / verifiedBootState / osVersion / patchLevel）。
//! 这些值比「sha256(seed||label)」更接近真机，也让证词和 keybox 自洽。
//!
//! 本模块负责把它落成 `/data/misc/keystore/.kl-rot`（k=v 文本），供：
//! - TA（`native/keylens-km`）在 `set_boot_info` 时读取；
//! - core 的属性伪装（`ro.boot.vbmeta.*`）与 `boot-hash` 展示。
//!
//! 生效的 keybox 没有该扩展时，主动删掉旧文件，避免 A 箱的 ROT 挂到 B 箱上。

use std::fs;

use crate::error::{Error, Result};
use crate::paths::Paths;
use crate::state;
use crate::x509;

/// `.kl-rot` 里保存的字段。hex 都是小写。
#[derive(Debug, Clone, PartialEq)]
pub struct RotValues {
    pub vb_key: String,
    pub vb_hash: String,
    pub device_locked: bool,
    /// KeyMint VerifiedBootState：0=Verified 1=SelfSigned 2=Unverified 3=Failed
    pub state: u8,
    pub os_version: Option<u64>,
    pub os_patch: Option<u64>,
    pub vendor_patch: Option<u64>,
    pub boot_patch: Option<u64>,
}

impl RotValues {
    pub fn to_text(&self, source: &str, now_ms: i64) -> String {
        let mut s = String::new();
        s.push_str(&format!("source={source}\n"));
        s.push_str(&format!("vb_key={}\n", self.vb_key));
        s.push_str(&format!("vb_hash={}\n", self.vb_hash));
        s.push_str(&format!("device_locked={}\n", if self.device_locked { 1 } else { 0 }));
        s.push_str(&format!("state={}\n", self.state));
        if let Some(v) = self.os_version {
            s.push_str(&format!("os_version={v}\n"));
        }
        if let Some(v) = self.os_patch {
            s.push_str(&format!("os_patch={v}\n"));
        }
        if let Some(v) = self.vendor_patch {
            s.push_str(&format!("vendor_patch={v}\n"));
        }
        if let Some(v) = self.boot_patch {
            s.push_str(&format!("boot_patch={v}\n"));
        }
        s.push_str(&format!("written={now_ms}\n"));
        s
    }
}

fn hex(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

pub fn unhex(s: &str) -> Option<Vec<u8>> {
    let s = s.trim();
    if s.len() % 2 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(s.len() / 2);
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let hi = (bytes[i] as char).to_digit(16)?;
        let lo = (bytes[i + 1] as char).to_digit(16)?;
        out.push((hi * 16 + lo) as u8);
        i += 2;
    }
    Some(out)
}

/// 从当前生效的 keybox XML 解析 ROT。
pub fn from_keybox_xml(xml: &str) -> Option<RotValues> {
    let rot = x509::keybox_rot(xml)?;
    Some(RotValues {
        vb_key: hex(&rot.vb_key),
        vb_hash: hex(&rot.vb_hash),
        device_locked: rot.device_locked,
        state: rot.state,
        os_version: rot.os_version,
        os_patch: rot.os_patch,
        vendor_patch: rot.vendor_patch,
        boot_patch: rot.boot_patch,
    })
}

/// `.kl-rot` 的三种来源。默认 `keybox`：有 attestation 扩展就用扩展，没有才回落 seed；
/// `system` 用本机真实的 `ro.boot.vbmeta.*`；`seed` 强制回落 sha256(seed||label)。
pub const MODE_KEYBOX: &str = "keybox";
pub const MODE_SYSTEM: &str = "system";
pub const MODE_SEED: &str = "seed";
/// 手动：`.kl-rot` 由用户自己写，sync 不再覆盖它。
pub const MODE_MANUAL: &str = "manual";

/// 读 `.kl-boot-source`；缺失/非法都当默认的 keybox。
pub fn mode(paths: &Paths) -> &'static str {
    match fs::read_to_string(paths.file("boot_source")) {
        Ok(text) => match text.trim() {
            MODE_SYSTEM => MODE_SYSTEM,
            MODE_SEED => MODE_SEED,
            MODE_MANUAL => MODE_MANUAL,
            _ => MODE_KEYBOX,
        },
        Err(_) => MODE_KEYBOX,
    }
}

/// 写 `.kl-boot-source`；只接受三种模式，其它值报 E_PARAM。
pub fn set_mode(paths: &Paths, want: &str) -> Result<()> {
    let want = want.trim();
    if ![MODE_KEYBOX, MODE_SYSTEM, MODE_SEED, MODE_MANUAL].contains(&want) {
        return Err(Error::Usage(
            "boot-source 的 mode 只能是 keybox / system / seed / manual".into(),
        ));
    }
    let spec = crate::paths::spec("boot_source")
        .ok_or_else(|| Error::NotFound("schema 缺 boot_source".into()))?;
    state::write_atomic(&paths.file("boot_source"), format!("{want}\n").as_bytes(), spec.owner, spec.mode, spec.label)
        .map_err(|e| Error::Io(format!("写 boot_source: {e}")))?;
    Ok(())
}

/// 用本机真实的 verified boot 取值构造 ROT。`ro.boot.vbmeta.digest` 是 AVB 的 vbmeta
/// 摘要（32 字节 hex），`ro.boot.vbmeta.public_key_digest` 是签名公钥摘要。
/// 两个摘要都拿不到就返回 None（调用方回落到 seed）。
pub fn system_values() -> Option<RotValues> {
    let hash = crate::sys::getprop("ro.boot.vbmeta.digest")?;
    let key = crate::sys::getprop("ro.boot.vbmeta.public_key_digest")
        .or_else(|| crate::sys::getprop("ro.boot.vbmeta.public_key"))
        .unwrap_or_else(|| hash.clone());
    system_values_from(&key, &hash, &crate::sys::getprop("ro.boot.verifiedbootstate").unwrap_or_default(), &crate::sys::getprop("ro.boot.vbmeta.device_state").unwrap_or_default())
}

/// 纯函数版本，方便单测：摘要必须是 64 位 hex，state 按 Android 的
/// green/yellow/orange/red 映射到 KeyMint 的 VerifiedBootState。
pub fn system_values_from(key: &str, hash: &str, state: &str, device_state: &str) -> Option<RotValues> {
    if unhex(key)?.len() != 32 || unhex(hash)?.len() != 32 {
        return None;
    }
    let state = match state.trim() {
        "yellow" => 1,
        "orange" => 2,
        "red" => 3,
        _ => 0,
    };
    Some(RotValues {
        vb_key: key.trim().to_ascii_lowercase(),
        vb_hash: hash.trim().to_ascii_lowercase(),
        device_locked: device_state.trim() != "unlocked",
        state,
        os_version: None,
        os_patch: None,
        vendor_patch: None,
        boot_patch: None,
    })
}

/// 按当前生效的 keybox 刷新 `.kl-rot`。`Some(mode)` 表示落到了该来源的取值，
/// `None` 表示没有可用取值（此时文件被删除，调用方回落到 seed 派生）。
pub fn sync(paths: &Paths, now_ms: i64) -> Result<Option<&'static str>> {
    let target = paths.file("rot");
    let selected = mode(paths);
    if selected == MODE_MANUAL {
        // 手动档：文件是用户写的，只确认它还在，不重写。
        return Ok(if target.exists() { Some(MODE_MANUAL) } else { None });
    }
    let values = match selected {
        MODE_SEED => None,
        MODE_SYSTEM => system_values(),
        _ => {
            let xml = fs::read_to_string(paths.file("keybox")).unwrap_or_default();
            from_keybox_xml(&xml)
        }
    };
    let Some(values) = values else {
        let _ = fs::remove_file(&target);
        return Ok(None);
    };
    let source = if selected == MODE_SYSTEM { MODE_SYSTEM } else { MODE_KEYBOX };
    let text = values.to_text(source, now_ms);
    if fs::read_to_string(&target).map(|old| old == text).unwrap_or(false) {
        return Ok(Some(source));
    }
    let spec = crate::paths::spec("rot").ok_or_else(|| Error::NotFound("schema 缺 rot".into()))?;
    state::write_atomic(&target, text.as_bytes(), spec.owner, spec.mode, spec.label)
        .map_err(|e| Error::Io(format!("写 rot: {e}")))?;
    Ok(Some(source))
}

/// 手动档：把用户给的四项写成 `.kl-rot`。hex 必须 64 位，state 已由调用方解成 0..=3。
pub fn save_manual(paths: &Paths, values: &RotValues) -> Result<()> {
    if unhex(&values.vb_key).map(|v| v.len()).unwrap_or(0) != 32 {
        return Err(Error::Usage("vb_key 必须是 64 位十六进制".into()));
    }
    if unhex(&values.vb_hash).map(|v| v.len()).unwrap_or(0) != 32 {
        return Err(Error::Usage("vb_hash 必须是 64 位十六进制".into()));
    }
    if values.state > 3 {
        return Err(Error::Usage("state 只能是 0(绿色) / 1(黄色) / 2(橙色) / 3(红色)".into()));
    }
    let text = values.to_text(MODE_MANUAL, crate::revoke::now_ms());
    let spec = crate::paths::spec("rot").ok_or_else(|| Error::NotFound("schema 缺 rot".into()))?;
    state::write_atomic(&paths.file("rot"), text.as_bytes(), spec.owner, spec.mode, spec.label)
        .map_err(|e| Error::Io(format!("写 rot: {e}")))?;
    Ok(())
}

/// 读 `.kl-rot`；不存在或字段不全就返回 None。
pub fn load(paths: &Paths) -> Option<RotValues> {
    let kv = state::read_kv(&paths.file("rot"));
    let vb_key = kv.get("vb_key")?;
    let vb_hash = kv.get("vb_hash")?;
    if unhex(vb_key)?.len() != 32 || unhex(vb_hash)?.len() != 32 {
        return None;
    }
    Some(RotValues {
        vb_key: vb_key.clone(),
        vb_hash: vb_hash.clone(),
        device_locked: kv.get("device_locked").map(|v| v == "1").unwrap_or(true),
        state: kv
            .get("state")
            .and_then(|v| v.parse::<u8>().ok())
            .unwrap_or(0),
        os_version: kv.get("os_version").and_then(|v| v.parse().ok()),
        os_patch: kv.get("os_patch").and_then(|v| v.parse().ok()),
        vendor_patch: kv.get("vendor_patch").and_then(|v| v.parse().ok()),
        boot_patch: kv.get("boot_patch").and_then(|v| v.parse().ok()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;


    #[test]
    fn manual_mode_keeps_what_user_wrote() {
        let dir = std::env::temp_dir().join(format!("kl-rot-manual-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(dir.join("keystore")).unwrap();
        let paths = Paths {
            moddir: dir.clone(),
            home: dir.join("home"),
            ks: dir.join("keystore"),
        };
        set_mode(&paths, MODE_MANUAL).unwrap();
        let values = RotValues {
            vb_key: "11".repeat(32),
            vb_hash: "22".repeat(32),
            device_locked: true,
            state: 0,
            os_version: None,
            os_patch: None,
            vendor_patch: None,
            boot_patch: None,
        };
        save_manual(&paths, &values).unwrap();
        assert_eq!(mode(&paths), MODE_MANUAL);
        // manual 档下 sync 不得覆盖用户写的值
        assert_eq!(sync(&paths, 1).unwrap(), Some(MODE_MANUAL));
        let back = load(&paths).unwrap();
        assert_eq!(back.vb_key, values.vb_key);
        assert_eq!(back.vb_hash, values.vb_hash);
        assert!(back.device_locked);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unhex_roundtrip() {
        let b = [0u8, 1, 0xab, 0xff];
        assert_eq!(unhex(&hex(&b)).unwrap(), b);
        assert!(unhex("abc").is_none());
        assert!(unhex("zz").is_none());
    }

    #[test]
    fn system_values_need_32_byte_digests() {
        let key = "aa".repeat(32);
        let hash = "BB".repeat(32);
        let v = system_values_from(&key, &hash, "green", "locked").unwrap();
        assert_eq!(v.vb_hash, "bb".repeat(32));
        assert_eq!(v.vb_key, key);
        assert!(v.device_locked);
        assert_eq!(v.state, 0);
        assert!(system_values_from("aa", &hash, "green", "locked").is_none());
        assert!(system_values_from(&key, "zz", "green", "locked").is_none());
    }

    #[test]
    fn system_values_map_boot_states() {
        let key = "aa".repeat(32);
        let hash = "bb".repeat(32);
        for (name, want) in [("green", 0u8), ("yellow", 1), ("orange", 2), ("red", 3)] {
            let v = system_values_from(&key, &hash, name, "unlocked").unwrap();
            assert_eq!(v.state, want, "{name}");
            assert!(!v.device_locked, "{name}");
        }
        // 未知状态按 Verified 处理，不能因为 oem 私有值就报错。
        assert_eq!(system_values_from(&key, &hash, "weird", "locked").unwrap().state, 0);
    }

    #[test]
    fn text_roundtrip_fields() {
        let values = RotValues {
            vb_key: "aa".repeat(32),
            vb_hash: "bb".repeat(32),
            device_locked: true,
            state: 0,
            os_version: Some(170000),
            os_patch: Some(202611),
            vendor_patch: None,
            boot_patch: None,
        };
        let text = values.to_text(MODE_KEYBOX, 1234);
        assert!(text.contains("source=keybox"));
        assert!(text.contains("device_locked=1"));
        assert!(text.contains("os_patch=202611"));
        assert!(!text.contains("vendor_patch"));
        assert!(text.contains("written=1234"));
    }
}
