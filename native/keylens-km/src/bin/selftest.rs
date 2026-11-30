use std::fs;

use openssl::asn1::Asn1Time;
use openssl::nid::Nid;
use openssl::x509::X509;

fn common_name(cert: &X509) -> String {
    cert.subject_name()
        .entries_by_nid(Nid::COMMONNAME)
        .next()
        .and_then(|e| e.data().as_utf8().ok())
        .map(|s| s.to_string())
        .unwrap_or_default()
}

/// 64 位 hex → 32 字节；长度或字符不对就 None。
fn hex32(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if text.len() != 64 {
        return None;
    }
    (0..32)
        .map(|i| u8::from_str_radix(text.get(i * 2..i * 2 + 2)?, 16).ok())
        .collect()
}

/// EC public key OID `1.2.840.10045.2.1` in DER content bytes.
fn is_ec_spki(spki: &[u8]) -> bool {
    spki.windows(7).any(|w| w == [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01])
}

/// `mint <keybox.xml> <leaf.der> <out.chain> [challenge]` — re-sign the public key of
/// `leaf.der` with the current keybox and write the leaf-first DER chain to `out.chain`.
fn mint(argv: &[String]) {
    if argv.len() < 5 {
        eprintln!("usage: keylens-km-selftest mint <keybox.xml> <leaf.der> <out.chain> [challenge]");
        std::process::exit(2);
    }
    let xml = fs::read_to_string(&argv[2]).unwrap_or_else(|e| {
        eprintln!("read {}: {e}", argv[2]);
        std::process::exit(1);
    });
    let leaf_der = fs::read(&argv[3]).unwrap_or_else(|e| {
        eprintln!("read {}: {e}", argv[3]);
        std::process::exit(1);
    });
    let out = &argv[4];
    let challenge = argv.get(5).map(|s| s.as_bytes().to_vec()).unwrap_or_default();
    let leaf = match X509::from_der(&leaf_der) {
        Ok(x) => x,
        Err(e) => {
            println!("mint=fail leaf={e}");
            std::process::exit(1);
        }
    };
    let spki = match leaf.public_key().and_then(|k| k.public_key_to_der()) {
        Ok(v) => v,
        Err(e) => {
            println!("mint=fail spki={e}");
            std::process::exit(1);
        }
    };
    let alg = if is_ec_spki(&spki) { 0 } else { 1 };
    let (ta, _, _, _, _) = match keylens_km::build_ta(&xml) {
        Ok(v) => v,
        Err(e) => {
            println!("mint=fail error={e}");
            std::process::exit(1);
        }
    };
    let chain = match keylens_km::mint_chain(&ta, &spki, &challenge, alg) {
        Ok(v) => v,
        Err(e) => {
            println!("mint=fail error={e}");
            std::process::exit(1);
        }
    };
    let mut joined = Vec::new();
    for der in &chain {
        joined.extend_from_slice(der);
    }
    if let Err(e) = fs::write(out, &joined) {
        println!("mint=fail write={e}");
        std::process::exit(1);
    }
    let mut certs = Vec::new();
    for der in &chain {
        match X509::from_der(der) {
            Ok(x) => certs.push(x),
            Err(e) => {
                println!("mint=fail parse={e}");
                std::process::exit(1);
            }
        }
    }
    let mut linked = certs.len() >= 2;
    for i in 0..certs.len().saturating_sub(1) {
        match certs[i + 1].public_key() {
            Ok(key) if matches!(certs[i].verify(&key), Ok(true)) => {}
            _ => linked = false,
        }
    }
    let root_cn = certs.last().map(common_name).unwrap_or_default();
    let leaf_cn = certs.first().map(common_name).unwrap_or_default();
    let challenge_present = !challenge.is_empty()
        && chain
            .first()
            .map(|c| c.windows(challenge.len()).any(|w| w == challenge.as_slice()))
            .unwrap_or(false);
    println!("mint=ok");
    println!("chain_certs={}", certs.len());
    println!("chain_linked={}", if linked { "yes" } else { "no" });
    println!("root_cn={root_cn}");
    println!("leaf_cn={leaf_cn}");
    println!("challenge_present={}", if challenge_present { "yes" } else { "no" });
    println!("chain_bytes={}", joined.len());
}

/// `import <keybox.xml> <pkcs8.der>` — 用一把标准 PKCS#8 EC 私钥走一遍 importKey，
/// 验证 TA 能自己接住（不再回落到真 TEE）。
fn import(argv: &[String]) {
    if argv.len() < 4 {
        eprintln!("usage: keylens-km-selftest import <keybox.xml> <pkcs8.der>");
        std::process::exit(2);
    }
    let xml = fs::read_to_string(&argv[2]).unwrap_or_else(|e| {
        eprintln!("read {}: {e}", argv[2]);
        std::process::exit(1);
    });
    let der = fs::read(&argv[3]).unwrap_or_else(|e| {
        eprintln!("read {}: {e}", argv[3]);
        std::process::exit(1);
    });
    match keylens_km::import_pkcs8_test(&xml, &der, keylens_km::PublicEcCurve::P256) {
        Ok(blob) => println!("import=ok keyblob_bytes={}", blob.len()),
        Err(e) => {
            println!("import=fail error={e}");
            std::process::exit(1);
        }
    }
}

fn main() {
    let argv: Vec<String> = std::env::args().collect();
    if argv.get(1).map(|s| s.as_str()) == Some("mint") {
        mint(&argv);
        return;
    }
    if argv.get(1).map(|s| s.as_str()) == Some("import") {
        import(&argv);
        return;
    }
    if argv.get(1).map(|s| s.as_str()) == Some("import-parse") {
        if argv.len() < 3 {
            eprintln!("usage: keylens-km-selftest import-parse <pkcs8.der>");
            std::process::exit(2);
        }
        let der = fs::read(&argv[2]).unwrap_or_else(|e| {
            eprintln!("read {}: {e}", argv[2]);
            std::process::exit(1);
        });
        match keylens_km::import_parse_only(&der) {
            Ok(v) => println!("import-parse=ok {v}"),
            Err(e) => println!("import-parse=fail error={e}"),
        }
        return;
    }
    let path = match std::env::args().nth(1) {
        Some(p) => p,
        None => {
            eprintln!("usage: keylens-km-selftest <keybox.xml>");
            std::process::exit(2);
        }
    };
    let xml = fs::read_to_string(&path).unwrap_or_else(|e| {
        eprintln!("read {path}: {e}");
        std::process::exit(1);
    });
    match keylens_km::selftest(&xml) {
        Ok(result) => {
            let mut certs = Vec::new();
            for c in &result.certificate_chain {
                match X509::from_der(&c.encoded_certificate) {
                    Ok(x) => certs.push(x),
                    Err(e) => {
                        println!("chain_linked=no");
                        println!("google_root=no");
                        println!("chain_error={e}");
                        println!("selftest=fail");
                        std::process::exit(1);
                    }
                }
            }
            let mut linked = true;
            for i in 0..certs.len().saturating_sub(1) {
                match certs[i + 1].public_key() {
                    Ok(key) if matches!(certs[i].verify(&key), Ok(true)) => {}
                    _ => linked = false,
                }
            }
            if let Some(root) = certs.last() {
                match root.public_key() {
                    Ok(key) if matches!(root.verify(&key), Ok(true)) => {}
                    _ => linked = false,
                }
            }
            let root_cn = certs.last().map(common_name).unwrap_or_default();
            let google_root = root_cn.contains("Key Attestation CA1") || root_cn.contains("Droid CA");
            let leaf_days = certs.first().and_then(|leaf| {
                let now = Asn1Time::days_from_now(0).ok()?;
                now.diff(leaf.not_after()).ok().map(|d| d.days)
            });

            println!("keyblob_bytes={}", result.key_blob.len());
            println!("chain_certs={}", certs.len());
            println!("chain_linked={}", if linked { "yes" } else { "no" });
            println!("google_root={}", if google_root { "yes" } else { "no" });
            println!("root_cn={root_cn}");
            if let Some(days) = leaf_days {
                println!("leaf_days={days}");
            }
            for (i, cert) in certs.iter().enumerate() {
                println!("cert{i}_cn={}", common_name(cert));
            }
            // 证词里的 RootOfTrust 是否真的用了 `.kl-rot` 的 vb_hash/vb_key：
            // 在证书 DER 里找那 32 字节。设置 KL_SELFTEST_ROT 指向 `.kl-rot` 才做这项。
            if let Ok(rot_path) = std::env::var("KL_SELFTEST_ROT") {
                let rot = fs::read_to_string(&rot_path).unwrap_or_default();
                let get = |key: &str| -> Vec<u8> {
                    rot.lines()
                        .find_map(|l| l.strip_prefix(&format!("{key}=")))
                        .and_then(hex32)
                        .unwrap_or_default()
                };
                let (hash, vbkey) = (get("vb_hash"), get("vb_key"));
                let der = &certs[0].to_der().unwrap_or_default();
                let has = |needle: &[u8]| !needle.is_empty() && der.windows(needle.len()).any(|w| w == needle);
                println!("rot_source={}", rot.lines().next().unwrap_or("?"));
                println!("rot_hash_in_cert={}", if has(&hash) { "yes" } else { "no" });
                println!("rot_key_in_cert={}", if has(&vbkey) { "yes" } else { "no" });
                if !has(&hash) || !has(&vbkey) {
                    std::process::exit(1);
                }
            }
            let ok = linked && google_root;
            println!("selftest={}", if ok { "ok" } else { "fail" });
            if !ok {
                std::process::exit(1);
            }
            match keylens_km::selftest_attest_ids(&xml) {
                Ok((matched, echoed)) => {
                    println!("ids_match={}", if matched { "ok" } else { "fail" });
                    println!("ids_echo={}", if echoed { "ok" } else { "fail" });
                    if !matched || !echoed {
                        std::process::exit(1);
                    }
                }
                Err(e) => println!("ids_check=skip ({e})"),
            }
        }
        Err(e) => {
            eprintln!("selftest failed: {e}");
            std::process::exit(1);
        }
    }
}
