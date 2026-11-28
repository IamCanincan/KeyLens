//! `rkp`：远程密钥预置（RKP）现状诊断。
//!
//! RKP 的信任根在芯片里：出厂烧进去的设备钥匙 + Google 预置服务器的 OEM 登记。
//! 模块这边既造不出设备钥匙，也拿不到 Google 的签名，所以 RKP 不能用来做伪装；
//! 这条命令只回答三个事实问题，免得靠猜：
//!   1. 平台有没有 IRemotelyProvisionedComponent 实例（`service list`）；
//!   2. VINTF 里声明的版本与 fqname（`/vendor/etc/vintf/manifest.xml` 及碎片目录）；
//!   3. 拦截层会不会碰它（我们的 GOT 补丁只处理 IKeyMintDevice，RKP 原样透传）。
//! 输出里 `intercepted: false` 是**设计如此**，不是漏了。

use std::path::Path;
use std::process::Command;

use crate::error::Result;
use crate::json::J;
use crate::paths::Paths;

const SERVICE_BIN: &str = "/system/bin/service";

const MANIFESTS: &[&str] = &[
    "/vendor/etc/vintf/manifest.xml",
    "/system/etc/vintf/manifest.xml",
    "/odm/etc/vintf/manifest.xml",
    "/product/etc/vintf/manifest.xml",
];

/// VINTF 允许把 HAL 声明拆成 manifest/ 下的一堆碎片文件（本机就在
/// `manifest/android.hardware.security.keymint-service-qti.xml` 里）。
const MANIFEST_DIRS: &[&str] = &[
    "/vendor/etc/vintf/manifest",
    "/system/etc/vintf/manifest",
    "/odm/etc/vintf/manifest",
];

fn manifest_files() -> Vec<String> {
    let mut out: Vec<String> = MANIFESTS.iter().map(|s| s.to_string()).collect();
    for dir in MANIFEST_DIRS {
        let Ok(rd) = std::fs::read_dir(dir) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            if p.extension().and_then(|x| x.to_str()) == Some("xml") {
                out.push(p.display().to_string());
            }
        }
    }
    out
}

fn service_list() -> Vec<String> {
    let out = Command::new(SERVICE_BIN).arg("list").output();
    let Ok(out) = out else { return Vec::new() };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

fn fqnames() -> Vec<String> {
    service_list()
        .into_iter()
        .filter(|l| l.contains("IRemotelyProvisionedComponent"))
        .collect()
}

/// 从一份 VINTF manifest 里找 keymint 那一段，返回 (version, rkp fqnames)。
fn parse_manifest(text: &str, out_version: &mut Option<String>, out_fq: &mut Vec<String>) {
    for block in text.split("</hal>") {
        if !block.contains("keymint") || !block.contains("RemotelyProvisioned") {
            continue;
        }
        if out_version.is_none() {
            if let Some(v) = between(block, "<version>", "</version>") {
                *out_version = Some(v);
            }
        }
        let mut rest = block;
        while let Some(i) = rest.find("<fqname>") {
            rest = &rest[i..];
            if let Some(inner) = between(rest, ">", "</") {
                if inner.contains("RemotelyProvisioned") && !out_fq.contains(&inner) {
                    out_fq.push(inner);
                }
            }
            rest = &rest["<fqname>".len()..];
        }
    }
}

fn between(s: &str, open: &str, close: &str) -> Option<String> {
    let start = s.find(open)? + open.len();
    let end = s[start..].find(close)? + start;
    Some(s[start..end].trim().to_string())
}

pub fn run(paths: &Paths) -> Result<J> {
    let fq = fqnames();
    let mut version = None;
    let mut declared = Vec::new();
    let mut sources: Vec<String> = Vec::new();
    for m in manifest_files() {
        if !Path::new(&m).exists() {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&m) else { continue };
        let before = declared.len();
        parse_manifest(&text, &mut version, &mut declared);
        if declared.len() > before {
            sources.push(m);
        }
    }
    let present = !fq.is_empty() || !declared.is_empty();
    let keystore2 = crate::sys::find_process("keystore2");
    let note = if present {
        "平台有 RKP 实例；拦截层只处理 IKeyMintDevice，RKP 原样透传给真 HAL，这是设计，不是漏接。"
    } else {
        "平台没有发现 RKP 实例：证词只能靠 keybox（与现在的实现一致）。"
    };
    let pids: Vec<i64> = keystore2.iter().map(|p| *p as i64).collect();
    let home = paths.home.display().to_string();
    let mut out = J::obj();
    out.int("checked_at", crate::revoke::now_ms())
        .boolean("present", present)
        .str("version", version.as_deref().unwrap_or(""))
        .arr_str("fqnames", &fq)
        .arr_str("declared", &declared)
        .arr_str("manifests", &sources)
        .boolean("intercepted", false)
        .arr_int("keystore2_pid", &pids)
        .str("keystore_home", &home)
        .str("note", note);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"<manifest version="1.0" type="device">
  <hal format="aidl">
    <name>android.hardware.security.keymint</name>
    <version>2</version>
    <fqname>IKeyMintDevice/default</fqname>
    <fqname>IRemotelyProvisionedComponent/default</fqname>
  </hal>
  <hal format="aidl">
    <name>android.hardware.security.other</name>
    <version>1</version>
    <fqname>IRemotelyProvisionedComponent/other</fqname>
  </hal>
</manifest>"#;

    #[test]
    fn picks_keymint_rkp_only() {
        let mut version = None;
        let mut fq = Vec::new();
        parse_manifest(SAMPLE, &mut version, &mut fq);
        assert_eq!(version.as_deref(), Some("2"));
        assert_eq!(fq, vec!["IRemotelyProvisionedComponent/default".to_string()]);
    }

    #[test]
    fn between_trims() {
        assert_eq!(
            between("<version> 3 </version>", "<version>", "</version>").as_deref(),
            Some("3")
        );
        assert_eq!(between("no tag", "<x>", "</x>"), None);
    }
}
