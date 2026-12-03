//! Re-attest keys that were created under an older keybox.
//!
//! Each step is a separate helper binary so that the logic stays out of the
//! keystore2 process: `keylens-keys` (binder client) reads and writes key
//! entries, `keylens-km-selftest mint` signs a fresh chain with the current
//! keybox.

use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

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
fn backup_dir(paths: &Paths, uid: i64, alias: &str) -> std::path::PathBuf {    paths.home.join("keys-backup").join(uid.to_string()).join(alias)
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

    // 只有「叶子签发者不是当前 keybox 叶子」的密钥才是旧链。算一次就够：
    // 重签之后 issuer 会变成它，下一轮自然全部跳过。
    let kb_leaf_subject: Option<Vec<u8>> = std::fs::read(&keybox).ok().and_then(|raw| {
        let text = String::from_utf8_lossy(&raw).to_string();
        crate::x509::keybox_chains(&text)
            .first()
            .and_then(|c| c.first().cloned())
            .and_then(|der| crate::x509::parse(&der))
            .map(|c| c.subject)
    });

    let mut ok = Vec::new();
    let mut up_to_date = 0usize;
    let mut failed: Vec<String> = Vec::new();
    for name in &aliases {
        let step = (|| -> Result<bool, Error> {
            exec(
                &keys_bin,
                &["show", &uid_s, name, &tmp.to_string_lossy(), "--as"],
            )?;
            if let (Some(want), Ok(cur)) = (&kb_leaf_subject, std::fs::read(&leaf)) {
                let issuer = crate::x509::parse(&cur).map(|c| c.issuer);
                if issuer.as_deref() == Some(want.as_slice()) {
                    up_to_date += 1;
                    return Ok(false);
                }
            }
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
                // 备份是公开证书，但目录树的自查要求 owner-only —— 统一 0600。
                for f in ["leaf.der", "chain.der"] {
                    let _ = std::fs::set_permissions(
                        keep.join(f),
                        std::os::unix::fs::PermissionsExt::from_mode(0o600),
                    );
                }
                exec(
                    &keys_bin,
                    &["set", &uid_s, name, &chain.to_string_lossy(), "--as"],
                )?;
            }
            Ok(true)
        })();
        match step {
            Ok(true) => ok.push(name.clone()),
            Ok(false) => {}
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
        .uint("skipped_up_to_date", up_to_date as u64)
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
/// `cursor` / `batch`: 只处理 uids[cursor..cursor+batch]，返回 `next` 与
/// `done` 让调用方接着要下一段。WebUI 靠它把一次长任务切成若干次短调用 ——
/// 有些管理器的 ksu.exec 会占住 JS 主线程，一口气跑完页面就动不了了。
fn resign_batch(
    paths: &Paths,
    dry_run: bool,
    restore: bool,
    cursor: usize,
    batch: usize,
) -> Result<(J, usize, bool, usize, usize), Error> {
    let text = std::fs::read_to_string(paths.file("target_uids")).unwrap_or_default();
    let mut uids: Vec<i64> = text
        .lines()
        .filter_map(|line| line.trim().parse::<i64>().ok())
        .filter(|uid| *uid > 0)
        .collect();
    uids.sort_unstable();
    uids.dedup();
    let total = uids.len();
    let start = cursor.min(total);
    let end = if batch == 0 {
        total
    } else {
        (start + batch).min(total)
    };
    let slice = &uids[start..end];

    /* 名单在真机上有 135 个应用：串行跑一遍要 40 秒以上（每个 uid 至少一次
       `keys list`，带证书的密钥还要各 `show` 一次），WebUI 那边就一直是「转圈没
       反应」。各 uid 之间互不相干（临时目录按 uid 分开），所以开几个 worker 并发，
       结果仍按名单顺序排回去，输出形状不变。 */
    let n = slice.len();
    /* 4 个 worker 在 135 个应用的名单上已经把 dry-run 从 43s 压到 15s；
       再加到核数的一半左右收益递减，但还有一点——上限 8，别把 keystore 打满。 */
    let workers = n.min(
        std::thread::available_parallelism()
            .map(|p| p.get().clamp(4, 8))
            .unwrap_or(4),
    );
    let slots: Vec<Mutex<Option<(usize, usize, String)>>> =
        (0..n).map(|_| Mutex::new(None)).collect();
    let next = AtomicUsize::new(0);
    if workers > 0 {
        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    if i >= n {
                        break;
                    }
                    let uid = slice[i];
                    let (ok, bad, row) = match resign_counts(paths, uid, None, dry_run, restore) {
                        Ok((body, ok, bad)) => {
                            let mut row = J::obj();
                            row.uint("uid", uid as u64)
                                .uint("resigned", ok as u64)
                                .uint("failed", bad as u64)
                                .raw("detail", &body.finish());
                            (ok, bad, row.finish())
                        }
                        Err(e) => {
                            let mut row = J::obj();
                            row.uint("uid", uid as u64).str("error", &e.to_string());
                            (0, 1, row.finish())
                        }
                    };
                    *slots[i].lock().unwrap() = Some((ok, bad, row));
                });
            }
        });
    }

    let mut rows: Vec<String> = Vec::with_capacity(n);
    let mut rewritten = 0usize;
    let mut failed = 0usize;
    for slot in slots {
        if let Some((ok, bad, row)) = slot.into_inner().unwrap() {
            rewritten += ok;
            failed += bad;
            rows.push(row);
        }
    }

    let mut out = J::obj();
    out.uint("uids", total as u64)
        .uint("cursor", start as u64)
        .uint("next", end as u64)
        .boolean("done", end >= total)
        .uint("rewritten", rewritten as u64)
        .uint("failed", failed as u64)
        .boolean("dry_run", dry_run)
        .raw("rows", &format!("[{}]", rows.join(",")));
    Ok((out, end, end >= total, rewritten, failed))
}

/// 一批（UI 逐批调用，见 `resign_start` 的后台跑法）。
pub fn resign_targets(
    paths: &Paths,
    dry_run: bool,
    restore: bool,
    cursor: usize,
    batch: usize,
) -> Result<J, Error> {
    resign_batch(paths, dry_run, restore, cursor, batch).map(|(out, _, _, _, _)| out)
}

/// 后台重签的状态文件：放在 keystore 数据目录，和 `.kl-target-uids` 同级。
fn resign_state(paths: &Paths) -> std::path::PathBuf {
    paths.file("target_uids").with_file_name(".kl-resign.state")
}

fn write_state(
    path: &std::path::Path,
    cursor: usize,
    uids: usize,
    rewritten: usize,
    failed: usize,
    done: bool,
    error: &str,
) {
    let text = format!(
        "cursor={cursor}\nuids={uids}\nrewritten={rewritten}\nfailed={failed}\ndone={}\nerror={error}\n",
        if done { 1 } else { 0 }
    );
    let _ = std::fs::write(path, text);
}

/// 起一个后台进程跑完整份名单，立刻返回。
///
/// WebUI 的 exec 通道是同步的：命令跑多久，页面就冻多久。135 个应用一次跑
/// 40 秒，界面完全动不了。所以把活交给后台，界面只轮询 `keys progress=1`。
pub fn resign_start(paths: &Paths, dry_run: bool, restore: bool) -> Result<J, Error> {
    let st = resign_state(paths);
    write_state(&st, 0, 0, 0, 0, false, "");
    let exe = std::env::current_exe().map_err(|e| Error::io("current_exe", e))?;
    let mut line = format!("nohup '{}' keys all=1 resign_bg=1", exe.display());
    if dry_run {
        line.push_str(" dry_run=1");
    }
    if restore {
        line.push_str(" restore=1");
    }
    line.push_str(" >/dev/null 2>&1 &");
    std::process::Command::new("/system/bin/sh")
        .arg("-c")
        .arg(&line)
        .status()
        .map_err(|e| Error::io("spawn resign", e))?;
    let mut out = J::obj();
    out.boolean("started", true)
        .uint("cursor", 0)
        .boolean("done", false);
    Ok(out)
}

/// 后台进程本体：逐批跑到完，每批把进度写进状态文件。
pub fn resign_bg(paths: &Paths, dry_run: bool, restore: bool) -> Result<J, Error> {
    let st = resign_state(paths);
    let mut cursor = 0usize;
    let mut uids = 0usize;
    let mut rewritten = 0usize;
    let mut failed = 0usize;
    loop {
        match resign_batch(paths, dry_run, restore, cursor, 10) {
            Ok((out, next, done, ok, bad)) => {
                cursor = next;
                uids = uids.max(next);
                rewritten += ok;
                failed += bad;
                write_state(&st, cursor, uids, rewritten, failed, done, "");
                if done {
                    return Ok(out);
                }
            }
            Err(e) => {
                write_state(&st, cursor, uids, rewritten, failed, true, &e.to_string());
                return Err(e);
            }
        }
    }
}

/// 读后台进度（界面 600ms 轮询一次）。
pub fn resign_progress(paths: &Paths) -> Result<J, Error> {
    let st = resign_state(paths);
    let text = std::fs::read_to_string(&st).unwrap_or_default();
    let mut cursor = 0u64;
    let mut uids = 0u64;
    let mut rewritten = 0u64;
    let mut failed = 0u64;
    let mut done = false;
    let mut error = String::new();
    for line in text.lines() {
        let Some((k, v)) = line.split_once('=') else { continue };
        match k {
            "cursor" => cursor = v.trim().parse().unwrap_or(0),
            "uids" => uids = v.trim().parse().unwrap_or(0),
            "rewritten" => rewritten = v.trim().parse().unwrap_or(0),
            "failed" => failed = v.trim().parse().unwrap_or(0),
            "done" => done = v.trim() == "1",
            "error" => error = v.trim().to_string(),
            _ => {}
        }
    }
    let mut out = J::obj();
    out.uint("cursor", cursor)
        .uint("uids", uids)
        .uint("rewritten", rewritten)
        .uint("failed", failed)
        .boolean("done", done)
        .boolean("running", !done && (cursor > 0 || uids > 0))
        .str("error", &error);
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
    // 写回要降到应用 uid（keystore2 按调用者 uid 判断 key owner），而备份目录是
    // 0600 root，降权后读不到——所以先把链拷到世界可读的临时目录再 set。
    let tmp = std::path::PathBuf::from(format!("/data/local/tmp/kl-restore-{uid}"));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(|e| Error::io("create restore tmpdir", e))?;
    std::fs::set_permissions(
        &tmp,
        std::os::unix::fs::PermissionsExt::from_mode(0o777),
    )
    .map_err(|e| Error::io("chmod restore tmpdir", e))?;
    let staged = tmp.join("restore.chain");
    let mut ok = Vec::new();
    let mut failed: Vec<String> = Vec::new();
    for name in &names {
        let chain = root.join(name).join("chain.der");
        let attempt = (|| -> Result<(), Error> {
            std::fs::copy(&chain, &staged).map_err(|e| Error::io("stage chain", e))?;
            std::fs::set_permissions(
                &staged,
                std::os::unix::fs::PermissionsExt::from_mode(0o644),
            )
            .map_err(|e| Error::io("chmod staged chain", e))?;
            exec(
                &keys_bin,
                &["set", &uid_s, name, &staged.to_string_lossy(), "--as"],
            )?;
            Ok(())
        })();
        match attempt {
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
    fn leaf_issuer_matches(leaf_der: &[u8], subject_der: &[u8]) -> bool {
        crate::x509::parse(leaf_der)
            .map(|c| c.issuer == subject_der)
            .unwrap_or(false)
    }

    #[test]
    fn already_resigned_leaves_are_recognised() {
        let xml = include_str!("../../tests/fixtures/keybox-tricky-aosp.xml");
        let chains = crate::x509::keybox_chains(xml);
        let first = chains.first().expect("a chain");
        let (leaf, issuer) = (&first[0], &first[1]);
        let issuer_subject = crate::x509::parse(issuer).expect("issuer").subject;
        assert!(leaf_issuer_matches(leaf, &issuer_subject));
        let leaf_subject = crate::x509::parse(leaf).expect("leaf").subject;
        assert!(!leaf_issuer_matches(leaf, &leaf_subject));
    }
}
