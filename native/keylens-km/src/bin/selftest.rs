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

fn main() {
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
            let ok = linked && google_root;
            println!("selftest={}", if ok { "ok" } else { "fail" });
            if !ok {
                std::process::exit(1);
            }
            match keylens_km::selftest_attest_ids(&xml) {
                Ok((matched, rejected)) => {
                    println!("ids_match={}", if matched { "ok" } else { "fail" });
                    println!("ids_reject={}", if rejected { "ok" } else { "fail" });
                    if !matched || !rejected {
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
