//! Re-attest keys that were created under an older keybox.
//!
//! Each step is a separate helper binary so that the logic stays out of the
//! keystore2 process: `keylens-keys` (binder client) reads and writes key
//! entries, `keylens-km-selftest mint` signs a fresh chain with the current
//! keybox.

use std::process::Command;

use crate::error::Error;
use crate::json::J;
use crate::paths::Paths;
use crate::state;

fn exec(path: &std::path::Path, args: &[&str]) -> Result<String, Error> {
    let out = Command::new(path)
        .args(args)
        .output()
        .map_err(|e| Error::io(format!("{}: {e}", path.display()), e))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(Error::BadState(format!(
            "{} {}: {}",
            path.display(),
            args.first().copied().unwrap_or(""),
            if err.is_empty() { "failed".to_string() } else { err }
        )));
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// `(alias, has_certificate)` rows from `keylens-keys list`.
fn parse_alias_rows(text: &str) -> Vec<(String, bool)> {
    let mut out = Vec::new();
    for line in text.lines() {
        let mut it = line.split('\t');
        let Some(alias) = it.next() else { continue };
        let Some(cert) = it.next() else { continue };
        if !cert.starts_with("cert=") {
            continue;
        }
        // Symmetric keys carry no certificate chain, so there is nothing to
        // re-attest; most of GMS' key store is exactly that.
        let certs: u64 = cert.trim_start_matches("cert=").parse().unwrap_or(0);
        if !alias.is_empty() && alias != "keys" {
            out.push((alias.to_string(), certs > 0));
        }
    }
    out
}

/// Keep a copy of what we are about to overwrite, so `keys ... restore=1` can undo it.
fn backup_dir(paths: &Paths, uid: i64, alias: &str) -> std::path::PathBuf {
    paths.home.join("keys-backup").join(uid.to_string()).join(alias)
}

/// Re-attest every key of `uid` (or a single `alias`) with the active keybox.
pub fn resign(
    paths: &Paths,
    uid: i64,
    alias: Option<&str>,
    dry_run: bool,
    restore: bool,
) -> Result<J, Error> {
    resign_counts(paths, uid, alias, dry_run, restore).map(|(j, _, _)| j)
}

/// Same as [`resign`], but also reports how many keys were rewritten / failed.
fn resign_counts(
    paths: &Paths,
    uid: i64,
    alias: Option<&str>,
    dry_run: bool,
    restore: bool,
) -> Result<(J, usize, usize), Error> {
    if restore {
        return restore_chains(paths, uid, alias).map(|j| (j, 0, 0));
    }
    let keys_bin = paths.file("bin_keys");
    let selftest = paths.file("bin_selftest");
    let keybox = paths.file("keybox");
    let uid_s = uid.to_string();
    // Keystore2 scopes a namespace by the *caller's* uid: as root we would only
    // see nspace 0 (our own probes). `--as` makes the tool drop to the app's uid
    // before it talks binder, which is also what `updateSubcomponent` requires.
    let list = exec(&keys_bin, &["list", &uid_s, "--as"])?;
    let mut rows = parse_alias_rows(&list);
    if let Some(one) = alias {
        rows.retain(|(a, _)| a == one);
        if rows.is_empty() {
            return Err(Error::NotFound(format!("uid {uid} has no alias {one}")));
        }
    }
    let skipped = rows.iter().filter(|(_, cert)| !*cert).count();
    let aliases: Vec<String> = rows
        .into_iter()
        .filter(|(_, cert)| *cert)
        .map(|(a, _)| a)
        .collect();

    // The tool writes the leaf out *after* dropping to the app uid, so the
    // scratch directory has to be world-writable rather than 0700 root.
    let tmp = std::path::PathBuf::from(format!("/data/local/tmp/kl-resign-{uid}"));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| Error::io("create resign tmpdir", e))?;
    std::fs::set_permissions(
        &tmp,
        std::os::unix::fs::PermissionsExt::from_mode(0o777),
    )
    .map_err(|e| Error::io("chmod resign tmpdir", e))?;
    let leaf = tmp.join("leaf.der");
    let chain = tmp.join("new.chain");
    let challenge = format!("{:016x}", crate::revoke::now_ms() as u64);

    let mut ok = Vec::new();
    let mut failed: Vec<String> = Vec::new();
    for name in &aliases {
        let step = (|| -> Result<(), Error> {
            exec(
                &keys_bin,
                &["show", &uid_s, name, &tmp.to_string_lossy(), "--as"],
            )?;
            exec(
                &selftest,
                &[
                    "mint",
                    &keybox.to_string_lossy(),
                    &leaf.to_string_lossy(),
                    &chain.to_string_lossy(),
                    &challenge,
                ],
            )?;
            if !dry_run {
                let keep = backup_dir(paths, uid, name);
                state::ensure_dir_private(&keep).map_err(|e| Error::io("backup dir", e))?;
                std::fs::copy(&leaf, keep.join("leaf.der"))
                    .map_err(|e| Error::io("backup leaf", e))?;
                std::fs::copy(&chain, keep.join("chain.der"))
                    .map_err(|e| Error::io("backup chain", e))?;
                exec(
                    &keys_bin,
                    &["set", &uid_s, name, &chain.to_string_lossy(), "--as"],
                )?;
            }
            Ok(())
        })();
        match step {
            Ok(()) => ok.push(name.clone()),
            Err(e) => {
                let mut j = J::obj();
                j.str("alias", name).str("error", &e.to_string());
                failed.push(j.finish());
            }
        }
    }
    let _ = std::fs::remove_dir_all(&tmp);

    let mut out = J::obj();
    out.uint("uid", uid as u64)
        .uint("checked", aliases.len() as u64)
        .uint("skipped_no_cert", skipped as u64)
        .str("challenge", &challenge)
        .boolean("dry_run", dry_run)
        .arr_str("resigned", &ok)
        .raw("failed", &format!("[{}]", failed.join(",")));
    Ok((out, ok.len(), failed.len()))
}

/// Re-attest the certificate-bearing keys of every app on the target list.
///
/// Used after swapping the keybox: keys created earlier still carry the old
/// leaf as their issuer, which is what the doctor calls an "old chain".
pub fn resign_targets(paths: &Paths, dry_run: bool, restore: bool) -> Result<J, Error> {
    let text = std::fs::read_to_string(paths.file("target_uids")).unwrap_or_default();
    let mut uids: Vec<i64> = text
        .lines()
        .filter_map(|line| line.trim().parse::<i64>().ok())
        .filter(|uid| *uid > 0)
        .collect();
    uids.sort_unstable();
    uids.dedup();

    let mut rows: Vec<String> = Vec::new();
    let mut rewritten = 0usize;
    let mut failed = 0usize;
    for uid in &uids {
        match resign_counts(paths, *uid, None, dry_run, restore) {
            Ok((body, ok, bad)) => {
                rewritten += ok;
                failed += bad;
                let mut row = J::obj();
                row.uint("uid", *uid as u64)
                    .uint("resigned", ok as u64)
                    .uint("failed", bad as u64)
                    .raw("detail", &body.finish());
                rows.push(row.finish());
            }
            Err(e) => {
                failed += 1;
                let mut row = J::obj();
                row.uint("uid", *uid as u64).str("error", &e.to_string());
                rows.push(row.finish());
            }
        }
    }

    let mut out = J::obj();
    out.uint("uids", uids.len() as u64)
        .uint("rewritten", rewritten as u64)
        .uint("failed", failed as u64)
        .boolean("dry_run", dry_run)
        .raw("rows", &format!("[{}]", rows.join(",")));
    Ok(out)
}

/// Put the chains saved by a previous `resign` back.
fn restore_chains(paths: &Paths, uid: i64, alias: Option<&str>) -> Result<J, Error> {
    let keys_bin = paths.file("bin_keys");
    let root = paths.home.join("keys-backup").join(uid.to_string());
    let mut names: Vec<String> = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&root) {
        for entry in rd.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                if alias.map(|a| a == name).unwrap_or(true) {
                    names.push(name.to_string());
                }
            }
        }
    }
    if names.is_empty() {
        return Err(Error::NotFound(format!("uid {uid} has no saved chains")));
    }
    names.sort();
    let uid_s = uid.to_string();
    let mut ok = Vec::new();
    let mut failed: Vec<String> = Vec::new();
    for name in &names {
        let chain = root.join(name).join("chain.der");
        match exec(&keys_bin, &["set", &uid_s, name, &chain.to_string_lossy()]) {
            Ok(_) => ok.push(name.clone()),
            Err(e) => {
                let mut j = J::obj();
                j.str("alias", name).str("error", &e.to_string());
                failed.push(j.finish());
            }
        }
    }
    let mut out = J::obj();
    out.uint("uid", uid as u64)
        .uint("checked", names.len() as u64)
        .boolean("restore", true)
        .arr_str("restored", &ok)
        .raw("failed", &format!("[{}]", failed.join(",")));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_alias_lines() {
        let text = "keys\t2\nkl_attest_probe\tcert=673\tchain=2488\tstatus=ok\nkl_v3\tcert=672\tchain=2488\tstatus=ok\n";
        assert_eq!(
            parse_alias_rows(text),
            vec![
                ("kl_attest_probe".to_string(), true),
                ("kl_v3".to_string(), true)
            ]
        );
    }

    #[test]
    fn symmetric_keys_are_reported_without_certificates() {
        let text = "keys\t2\nBackupFingerprintKey\tcert=0\tchain=0\tstatus=ok\nintegrity.api.key.alias\tcert=740\tchain=2496\tstatus=ok\n";
        let rows = parse_alias_rows(text);
        assert_eq!(rows.len(), 2);
        assert!(!rows[0].1, "secret key has no chain to re-attest");
        assert!(rows[1].1);
    }
}
