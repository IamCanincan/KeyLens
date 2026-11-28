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
    pub fn to_text(&self, now_ms: i64) -> String {
        let mut s = String::new();
        s.push_str("source=keybox\n");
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

    pub fn from_parts(vb_key: &str, vb_hash: &str) -> Option<RotValues> {
        Some(RotValues {
            vb_key: vb_key.to_string(),
            vb_hash: vb_hash.to_string(),
            device_locked: true,
            state: 0,
            os_version: None,
            os_patch: None,
            vendor_patch: None,
            boot_patch: None,
        })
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

/// 按当前生效的 keybox 刷新 `.kl-rot`。返回 `Some("keybox")` 表示落到了扩展值，
/// `None` 表示没有扩展（此时文件被删除，调用方回落到 seed 派生）。
pub fn sync(paths: &Paths, now_ms: i64) -> Result<Option<&'static str>> {
    let active = paths.file("keybox");
    let xml = fs::read_to_string(&active).unwrap_or_default();
    let want = from_keybox_xml(&xml);
    let target = paths.file("rot");
    match want {
        Some(values) => {
            let text = values.to_text(now_ms);
            if fs::read_to_string(&target).map(|old| old == text).unwrap_or(false) {
                return Ok(Some("keybox"));
            }
            let spec = crate::paths::spec("rot").ok_or_else(|| Error::NotFound("schema 缺 rot".into()))?;
            state::write_atomic(&target, text.as_bytes(), spec.owner, spec.mode, spec.label)
                .map_err(|e| Error::Io(format!("写 rot: {e}")))?;
            Ok(Some("keybox"))
        }
        None => {
            let _ = fs::remove_file(&target);
            Ok(None)
        }
    }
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
    fn unhex_roundtrip() {
        let b = [0u8, 1, 0xab, 0xff];
        assert_eq!(unhex(&hex(&b)).unwrap(), b);
        assert!(unhex("abc").is_none());
        assert!(unhex("zz").is_none());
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
        let text = values.to_text(1234);
        assert!(text.contains("source=keybox"));
        assert!(text.contains("device_locked=1"));
        assert!(text.contains("os_patch=202611"));
        assert!(!text.contains("vendor_patch"));
        assert!(text.contains("written=1234"));
    }
}
