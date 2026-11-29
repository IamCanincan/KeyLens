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

/// `alias -> cert bytes` lines from `keylens-keys list`.
fn parse_aliases(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in text.lines() {
        let mut it = line.split('\t');
        let Some(alias) = it.next() else { continue };
        let Some(cert) = it.next() else { continue };
        if !cert.starts_with("cert=") {
            continue;
        }
        if !alias.is_empty() && alias != "keys" {
            out.push(alias.to_string());
        }
    }
    out
}

/// Re-attest every key of `uid` (or a single `alias`) with the active keybox.
pub fn resign(paths: &Paths, uid: i64, alias: Option<&str>, dry_run: bool) -> Result<J, Error> {
    let keys_bin = paths.file("bin_keys");
    let selftest = paths.file("bin_selftest");
    let keybox = paths.file("keybox");
    let uid_s = uid.to_string();
    let list = exec(&keys_bin, &["list", &uid_s])?;
    let mut aliases = parse_aliases(&list);
    if let Some(one) = alias {
        aliases.retain(|a| a == one);
        if aliases.is_empty() {
            return Err(Error::NotFound(format!("uid {uid} has no alias {one}")));
        }
    }

    let tmp = paths.home.join(".resign");
    state::ensure_dir_private(&tmp).map_err(|e| Error::io("create .resign dir", e))?;
    let leaf = tmp.join("leaf.der");
    let chain = tmp.join("new.chain");
    let challenge = format!("{:016x}", crate::revoke::now_ms() as u64);

    let mut ok = Vec::new();
    let mut failed: Vec<String> = Vec::new();
    for name in &aliases {
        let step = (|| -> Result<(), Error> {
            exec(&keys_bin, &["show", &uid_s, name, &tmp.to_string_lossy()])?;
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
                exec(&keys_bin, &["set", &uid_s, name, &chain.to_string_lossy()])?;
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
        .str("challenge", &challenge)
        .boolean("dry_run", dry_run)
        .arr_str("resigned", &ok)
        .raw("failed", &format!("[{}]", failed.join(",")));
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_alias_lines() {
        let text = "keys\t2\nkl_attest_probe\tcert=673\tchain=2488\tstatus=ok\nkl_v3\tcert=672\tchain=2488\tstatus=ok\n";
        assert_eq!(parse_aliases(text), vec!["kl_attest_probe", "kl_v3"]);
    }
}
