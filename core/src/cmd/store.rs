//! 商店状态：Play Store 是不是原版签名的，以及完整性 provider 在不在。
//!
//! 先量出「你这台机器到底需不需要伪装」：`genuine=false` 就该开 `spoofSignature`
//! （身份层改写 PackageInfo 回包，见 docs/v5/HANDOFF.md §11.1）。`spoofProvider`
//! 只在检测器报「provider 缺失」时有意义，PIF 那套做法本模块按设计不做（§11.2）。

use crate::error::Error;
use crate::json::J;
use crate::paths::Paths;
use crate::sys;

const PLAY_CERT_PREFIX: &str = "98deb0ca";

fn play_cert(sig_line: &str) -> Option<String> {
    // signatures=PackageSignatures{9d2c4b7 version:3, signatures:[98deb0ca], past signatures:[...]}
    let idx = sig_line.find("signatures:[")?;
    let rest = &sig_line[idx + "signatures:[".len()..];
    let end = rest.find(']')?;
    let inner = &rest[..end];
    let first = inner.split(',').next()?.trim().trim_start_matches("0x");
    if first.is_empty() || !first.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    Some(first.to_ascii_lowercase())
}

fn dumpsys_package(pkg: &str) -> Option<String> {
    let out = std::process::Command::new("/system/bin/dumpsys")
        .arg("package")
        .arg(pkg)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

pub fn run(_paths: &Paths) -> Result<J, Error> {
    let mut out = J::obj();
    let dump = dumpsys_package("com.android.vending");
    let installed = dump.is_some();
    out.boolean("installed", installed);

    let mut cert: Option<String> = None;
    if let Some(text) = dump.as_deref() {
        for line in text.lines() {
            let line = line.trim();
            if line.starts_with("signatures=") {
                if let Some(c) = play_cert(line) {
                    cert = Some(c);
                    break;
                }
            }
        }
    }
    let cert = cert.unwrap_or_default();
    let genuine = if cert.is_empty() {
        None
    } else {
        Some(cert.starts_with(PLAY_CERT_PREFIX))
    };
    out.str("play_signature", &cert);
    out.boolean("genuine", genuine == Some(true));
    out.boolean("needs_spoof_signature", genuine == Some(false));

    // provider 是否存在：Play Integrity 的 provider 通常由 GMS 提供，这里只能判断
    // GMS 在不在、以及商店版本号能不能读到。
    let gms = sys::uid_from_packages_list("com.google.android.gms").is_some();
    out.boolean("gms_present", gms);
    // provider：Play Integrity 的 provider 由 GMS 注册，名字里带 integrity；没有它时
    // 检测方会直接报错，PIF 的 spoofProvider 就是给这种机器兜底的。
    let gms_dump = if gms { dumpsys_package("com.google.android.gms") } else { None };
    let mut names: Vec<String> = Vec::new();
    if let Some(text) = gms_dump.as_deref() {
        for line in text.lines() {
            let line = line.trim();
            if !line.starts_with("Provider{") {
                continue;
            }
            // Provider{9a1b2c3 com.google.android.gms/....Provider}
            if let Some(rest) = line.split_whitespace().nth(1) {
                let name = rest.trim_end_matches('}').to_string();
                if !name.is_empty() && !names.iter().any(|n| n == &name) {
                    names.push(name);
                }
            }
        }
    }
    let integrity = names.iter().any(|n| n.to_ascii_lowercase().contains("integrity"));
    names.sort();
    names.truncate(8);
    out.arr_str("gms_providers", &names);
    out.boolean("integrity_provider_seen", integrity);

    let mut notes: Vec<String> = Vec::new();
    match genuine {
        Some(true) => notes.push("Play 商店是原版签名，spoofSignature 不需要".into()),
        Some(false) => notes.push(
            "Play 商店签名不是 Google 原版，需要 spoofSignature=1（身份层改写回包，改完重启手机生效）"
                .into(),
        ),
        None => notes.push("读不到商店签名，无法判断是否需要 spoofSignature".into()),
    }
    if !gms {
        notes.push("GMS 不在，Play Integrity 本身不可用".into());
    }
    if gms && !integrity {
        notes.push(
            "GMS 的 provider 里没看到名字带 integrity 的（三绿正常时很常见，只有检测器报 provider 缺失才需要 spoofProvider）"
                .into(),
        );
    }
    notes.push(
        "spoofProvider 按设计不做：PIF 那套是让 DroidGuard 拿不到证书链，会拆掉本模块自己的证明（见 HANDOFF §11.2）"
            .into(),
    );
    out.arr_str("notes", &notes);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_first_signature() {
        let line = "signatures=PackageSignatures{a03a710 version:3, signatures:[98deb0ca], past signatures:[e3ca78d8 flags: 17]}";
        assert_eq!(play_cert(line).as_deref(), Some("98deb0ca"));
    }

    #[test]
    fn rejects_empty_signature_block() {
        let line = "signatures=PackageSignatures{d19062f version:0, signatures:[], past signatures:[]}";
        assert_eq!(play_cert(line), None);
    }
}
