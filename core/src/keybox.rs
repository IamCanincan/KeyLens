//! keybox 池与热换。
//!
//! 关键不变量（2026-11-17 三红事故的教训）：
//!   1. 发布 `.kl-keybox.xml` 时必须「同目录临时文件 → chmod/chown/chcon → rename」，
//!      hook 只监听 keystore 目录的 `IN_MOVED_TO`；
//!   2. 只有 hook 真的接受（`.kl-status` 里出现新的 `not_after`）才算成功，
//!      超时就回滚到旧文件，绝不把一份没被接受的 keybox 留在池选里。

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::error::{Error, Result};
use crate::gen::paths::{POOL_MANIFEST, POOL_SELECTED};
use crate::json::J;
use crate::paths::Paths;
use crate::sha256;
use crate::state;

#[derive(Clone, Debug)]
pub struct PoolEntry {
    pub name: String,
    pub sha: String,
    pub not_after: Option<i64>,
    pub selected: bool,
    pub size: u64,
}

fn dir(paths: &Paths) -> std::path::PathBuf {
    paths.file("pool_dir")
}

pub fn pool(paths: &Paths) -> Vec<PoolEntry> {
    let d = dir(paths);
    let selected = state::read_text(&d.join(POOL_SELECTED))
        .unwrap_or_default()
        .trim()
        .to_string();
    let mut out = Vec::new();
    if let Some(text) = state::read_text(&d.join(POOL_MANIFEST)) {
        for line in text.lines() {
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() < 3 {
                continue;
            }
            let name = cols[2].trim().to_string();
            if name.is_empty() || name.contains('/') || name.contains("..") {
                continue;
            }
            let path = d.join(&name);
            if !path.is_file() {
                continue;
            }
            out.push(PoolEntry {
                not_after: cols[1].trim().parse::<i64>().ok(),
                sha: cols[0].trim().to_string(),
                size: fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
                selected: !selected.is_empty() && (selected == name),
                name,
            });
        }
    }
    if out.is_empty() {
        // 没有 manifest（手工丢进来的文件）也要能看到。
        if let Ok(rd) = fs::read_dir(&d) {
            for e in rd.flatten() {
                let p = e.path();
                if p.extension().map(|x| x == "xml").unwrap_or(false) {
                    let name = p.file_name().unwrap_or_default().to_string_lossy().to_string();
                    let bytes = fs::read(&p).unwrap_or_default();
                    out.push(PoolEntry {
                        not_after: None,
                        sha: sha256::digest_hex(&bytes),
                        size: bytes.len() as u64,
                        selected: !selected.is_empty() && selected == name,
                        name,
                    });
                }
            }
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn show(paths: &Paths) -> Result<J> {
    let entries = pool(paths);
    let active = active_not_after(paths);
    let now = now_ms();
    // 当前生效那条「这一刻还能不能用」：到期时间已过就是过了。
    let expired = active.map(|t| t <= now).unwrap_or(false);
    // 池里除了生效那条，还有没有没过期的——决定到期后能不能自动换箱。
    let spare_ready = entries
        .iter()
        .any(|e| !is_active(paths, &e.name) && e.not_after.map(|t| t > now).unwrap_or(false));
    let mut d = J::obj();
    d.uint("count", entries.len() as u64)
        .opt_int("active_not_after", active)
        .boolean("expired", expired)
        .boolean("spare_ready", spare_ready);
    d.arr_with("entries", |arr| {
        for e in &entries {
            let days = e.not_after.map(|t| (t - now_ms()).div_euclid(86_400_000));
            let mut o = J::obj();
            o.str("name", &e.name)
                .str("sha", &e.sha)
                .uint("bytes", e.size)
                .opt_int("not_after", e.not_after)
                .opt_int("days_left", days)
                .boolean("selected", e.selected)
                .boolean("active", is_active(paths, &e.name))
                .str(
                    "status",
                    match days {
                        Some(d) if d < 0 => "expired",
                        Some(d) if d <= 7 => "soon",
                        _ => "valid",
                    },
                );
            arr.push_raw(&o.finish());
        }
    });
    Ok(d)
}

fn is_active(paths: &Paths, name: &str) -> bool {
    let active = paths.file("keybox");
    let p = dir(paths).join(name);
    match (fs::read(&active), fs::read(&p)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// 当前生效的那一条在池里的名字（按内容匹配 active 文件）。
fn active_name(paths: &Paths) -> Option<String> {
    let active = fs::read(paths.file("keybox")).ok()?;
    let sha = sha256::digest_hex(&active);
    pool(paths)
        .into_iter()
        .find(|e| e.sha == sha)
        .map(|e| e.name)
}

fn active_not_after(paths: &Paths) -> Option<i64> {
    state::read_kv(&paths.file("status"))
        .get("not_after")
        .and_then(|s| s.parse::<i64>().ok())
}

fn remember(paths: &Paths, name: &str) -> Result<()> {
    let tmp = dir(paths).join(format!(".selected.{}", std::process::id()));
    state::write_atomic(&tmp, format!("{name}\n").as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 selected", e))?;
    fs::rename(&tmp, dir(paths).join(POOL_SELECTED)).map_err(|e| Error::io("发布 selected", e))
}

fn write_manifest(paths: &Paths, entries: &[PoolEntry]) -> Result<()> {    let mut body = String::new();
    for e in entries {
        body.push_str(&format!(
            "{}\t{}\t{}\n",
            e.sha,
            e.not_after.map(|v| v.to_string()).unwrap_or_default(),
            e.name
        ));
    }
    let tmp = dir(paths).join(format!(".manifest.{}", std::process::id()));
    state::write_atomic(&tmp, body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 manifest", e))?;
    fs::rename(&tmp, dir(paths).join(POOL_MANIFEST)).map_err(|e| Error::io("发布 manifest", e))
}

/// 供 `revoke` 模块复用：当前生效条目在池里的名字（按内容匹配）。
pub fn active_name_public(paths: &Paths) -> Option<String> {
    active_name(paths)
}

/// 供 `revoke` 模块复用：按给定条目重写 manifest。
pub fn write_manifest_public(paths: &Paths, entries: &[PoolEntry]) -> Result<()> {
    write_manifest(paths, entries)
}

/// 把一份 keybox 发布到 keystore 目录，并等 hook 接受。
fn activate(paths: &Paths, bytes: &[u8]) -> Result<i64> {
    let active = paths.file("keybox");
    let backup = fs::read(&active).ok();
    let _ = fs::remove_file(paths.file("status"));
    state::write_atomic(&active, bytes, "keystore:keystore", 0o600, Some("keystore_data_file"))
        .map_err(|e| Error::io("写 keybox", e))?;
    // hook 的 inotify 回调通常在 1 帧内就到；5 秒还没回来说明它根本没在听，
    // 与其握着写锁等 25 秒（界面里就是「卡住」），不如早点回滚、把原因报清楚。
    for _ in 0..20 {
        std::thread::sleep(Duration::from_millis(250));
        if let Some(v) = active_not_after(paths) {
            return Ok(v);
        }
    }
    // 回滚，别留一份没被接受的 keybox。
    match backup {
        Some(old) => {
            let _ = state::write_atomic(
                &active,
                &old,
                "keystore:keystore",
                0o600,
                Some("keystore_data_file"),
            );
        }
        None => {
            let _ = fs::remove_file(&active);
        }
    }
    Err(Error::BadState(
        "keybox 未被 hook 接受（结构/证书无效，或 hook 未注入）".into(),
    ))
}

/// keybox-save：`data=<b64 的 XML>`（也接受位置参数）。
pub fn save(paths: &Paths, raw_b64: &str, name_hint: Option<&str>) -> Result<J> {
    save_flagged(paths, raw_b64, name_hint, None)
}

/// 带 `activate` 提示的导入：`Some(true)` 一定切过去，`Some(false)` 只入池，
/// `None` 时沿用旧规则（池里没有生效箱才自动启用）。
pub fn save_flagged(
    paths: &Paths,
    raw_b64: &str,
    name_hint: Option<&str>,
    activate_hint: Option<bool>,
) -> Result<J> {
    let decoded = crate::b64::decode(raw_b64)
        .ok_or_else(|| Error::Usage("payload 不是合法 base64".into()))?;
    store(paths, decoded, name_hint, activate_hint)
}

/// 从设备上的文件导入（`adb push` 之后用），省掉把 XML 塞进 base64 的一步。
pub fn save_file(paths: &Paths, file: &str, name_hint: Option<&str>) -> Result<J> {
    save_file_flagged(paths, file, name_hint, None)
}

pub fn save_file_flagged(
    paths: &Paths,
    file: &str,
    name_hint: Option<&str>,
    activate_hint: Option<bool>,
) -> Result<J> {
    let p = std::path::Path::new(file);
    let bytes = fs::read(p).map_err(|e| Error::io(format!("读 {}", p.display()), e))?;
    store(paths, bytes, name_hint, activate_hint)
}

fn store(
    paths: &Paths,
    decoded: Vec<u8>,
    name_hint: Option<&str>,
    activate_hint: Option<bool>,
) -> Result<J> {
    if decoded.is_empty() {
        return Err(Error::Usage("empty keybox".into()));
    }
    let text = String::from_utf8_lossy(&decoded);
    for tag in ["<Key", "<PrivateKey", "<CertificateChain"] {
        if !text.contains(tag) {
            return Err(Error::Usage(format!("keybox 缺少 {tag}")));
        }
    }
    state::ensure_dir_private(&dir(paths)).map_err(|e| Error::io("建池目录", e))?;
    let had_active = pool(paths).into_iter().any(|e| e.selected);
    let sha = sha256::digest_hex(&decoded);
    // 同一份内容重复导入时复用旧条目：再写一份新文件会留下「内容等于 active、删不掉」的重复项。
    // 但如果这次明确给了名字，就按名字给旧条目改名——否则用户改的名字永远不生效。
    let existing = pool(paths).into_iter().find(|e| e.sha == sha);
    let name = match existing {
        Some(e) => {
            let mut current = e.name.clone();
            if let Some(h) = name_hint {
                let h = h.trim().trim_end_matches(".xml");
                if !h.is_empty() && h != current.trim_end_matches(".xml") {
                    check_name(h)?;
                    let want = format!("{h}.xml");
                    // 名字已被别的箱子占用时不改名，避免覆盖别的条目。
                    if !pool(paths).iter().any(|x| x.name == want) {
                        let src = dir(paths).join(&current);
                        let dst = dir(paths).join(&want);
                        fs::rename(&src, &dst).map_err(|err| Error::io("重命名池文件", err))?;
                        if state::read_text(&dir(paths).join(POOL_SELECTED))
                            .map(|s| s.trim() == current)
                            .unwrap_or(false)
                        {
                            remember(paths, &want)?;
                        }
                        current = want;
                    }
                }
            }
            current
        }
        None => {
            let base = match name_hint {
                Some(h) if !h.is_empty() => {
                    let h = h.trim_end_matches(".xml");
                    check_name(h)?;
                    h.to_string()
                }
                _ => sha[..sha.len().min(16)].to_string(),
            };
            let name = format!("{base}.xml");
            let dst = dir(paths).join(&name);
            state::write_atomic(&dst, &decoded, "root:root", 0o600, None)
                .map_err(|e| Error::io("写池文件", e))?;
            name
        }
    };
    let chain = crate::x509::analyze_xml(&text);
    // 只有「根是 Google + 链连续 + 叶没过期」的箱子才自动启用。导入一份坏箱子时如果顺手把它
    // 设成生效箱，用户看到的就是 STRONG 无声消失（而且过期箱会被 hook 补成 now+1h，事后看不出来）。
    let usable = chain.google_root && chain.linked && chain.certs > 0 && chain.not_after * 1000 > now_ms();
    // 导入不等于启用：池里已经有一份在生效时，默认只入池，避免「刚导进去就悄悄切走」。
    let switch_now = usable && activate_hint.unwrap_or(!had_active);
    let not_after = if switch_now {
        activate(paths, &decoded)?
    } else {
        chain.not_after * 1000
    };
    let mut entries = pool(paths);
    entries.retain(|e| e.name != name && e.sha != sha);
    if switch_now {
        for e in entries.iter_mut() {
            e.selected = false;
        }
    }
    entries.push(PoolEntry {
        name: name.clone(),
        sha,
        not_after: Some(not_after),
        selected: switch_now,
        size: decoded.len() as u64,
    });
    write_manifest(paths, &entries)?;
    if switch_now {
        remember(paths, &name)?;
    }
    let mut d = J::obj();
    d.boolean("saved", true)
        .boolean("activated", switch_now)
        .str("file", &name)
        .uint("bytes", decoded.len() as u64)
        .int("not_after", not_after)
        .int("certs", chain.certs as i64)
        .boolean("linked", chain.linked)
        .boolean("ordered", chain.ordered)
        .boolean("google_root", chain.google_root)
        .str("root_cn", &chain.root_cn);
    let mut warnings: Vec<String> = Vec::new();
    if !usable {
        warnings.push("已放进池里但没有启用：根不是 Google、链不连续或叶证书已过期；修好后再「启用」".into());
    } else if !switch_now {
        warnings.push("已放进池里但没有切换：现在生效的还是原来那份，点「启用」才会换过去".into());
    }
    if !chain.google_root {
        warnings.push("这份 keybox 的根不是 Google Key Attestation CA，STRONG 不会通过".into());
    }
    // TA 里用第一条 <CertificateChain> 的第一张当叶证书，根写在最前面就会签出反序链。
    if chain.certs >= 2 && !chain.ordered {
        warnings.push("证书顺序不是「叶 → 根」，软件 TA 会把第一张当叶证书，请用原始 keybox 重新导出".into());
    }
    // 保存时就把过期说清楚：hook 会把 not_after 补成 now+1h，事后看状态看不出问题。
    if chain.not_after * 1000 <= now_ms() {
        warnings.push("这份 keybox 的叶证书已过期，STRONG 不会通过".into());
    }
    // 以前这里连写四个 "warning" 键，JSON 里出现重复键，解析方只会看到最后一条，
    // 「没启用」的原因反而被盖掉。现在给数组，同时留一个 warning 字段给老调用方。
    if let Some(first) = warnings.first() {
        d.str("warning", first);
    }
    if !warnings.is_empty() {
        d.arr_str("warnings", &warnings);
    }
    Ok(d)
}

fn read(paths: &Paths, name: &str) -> Result<Vec<u8>> {
    let e = check_name(name)?;
    let p = dir(paths).join(e);
    fs::read(&p).map_err(|_| Error::NotFound(format!("pool entry missing: {name}")))
}

fn check_name(name: &str) -> Result<&str> {
    if name.is_empty() || name.contains('/') || name.contains("..") {
        return Err(Error::Usage("bad name".into()));
    }
    Ok(name)
}

/// 把池里已过期的条目挪进 `expired/` 子目录（生效中的那份永远不动），
/// 返回挪走的文件名。开机做一次，池子不会越攒越多的「已过期、删不掉、看着像可用」。
pub fn prune(paths: &Paths) -> Vec<String> {
    let now = now_ms();
    let d = dir(paths);
    let dead = d.join("expired");
    let live = active_name(paths);
    let mut moved = Vec::new();
    // 进程 umask 为 0 时 create_dir_all 会给 0777，过期箱子也没必要让别的应用列出来。
    if fs::create_dir_all(&dead).is_err() {
        return moved;
    }
    let _ = fs::set_permissions(&dead, fs::Permissions::from_mode(0o700));
    for e in pool(paths) {
        if Some(&e.name) == live.as_ref() {
            continue;
        }
        let Some(after) = e.not_after else { continue };
        let ms = if after > 10_000_000_000 { after } else { after * 1000 };
        if ms > now {
            continue;
        }
        if fs::rename(d.join(&e.name), dead.join(&e.name)).is_ok() {
            moved.push(e.name);
        }
    }
    if !moved.is_empty() {
        let rest: Vec<PoolEntry> = pool(paths)
            .into_iter()
            .filter(|e| !moved.contains(&e.name))
            .collect();
        let _ = write_manifest(paths, &rest);
    }
    moved
}

/// `keybox-prune` 的输出。
pub fn prune_json(paths: &Paths) -> J {
    let moved = prune(paths);
    let mut d = J::obj();
    d.int("removed", moved.len() as i64).arr_str("files", &moved);
    d
}

pub fn use_name(paths: &Paths, name: &str, force: bool, resign_now: bool) -> Result<J> {
    let name = check_name(name)?;
    let bytes = read(paths, name)?;
    // 已过期的 keybox 一旦生效，链里的叶证书立刻过期，STRONG 会直接掉；
    // 而且 hook 会把 not_after 伪造成 now+1h，事后从状态里看不出问题。
    if !force && expired(paths, name, now_ms()) {
        return Err(Error::BadState(format!(
            "{name} 已过期，启用它会让 STRONG 掉；确认要回滚旧链请加 force=1"
        )));
    }
    let not_after = activate(paths, &bytes)?;
    remember(paths, name)?;
    // 换了链，GMS/Vending 手里还是旧链的缓存；重启它们让应用重新出证，
    // 不然用户要等到「下次装新应用」才看到三绿回来。
    let restarted = crate::identity::restart_consumers();
    let mut d = J::obj();
    d.boolean("used", true)
        .str("file", name)
        .int("not_after", not_after)
        .arr_str("restarted", &restarted);
    /* 换链之后，目标应用已经存在的密钥还挂在旧叶子上；重签一遍最稳，但 135 个
     * uid、几千把密钥在真机上是半分钟级：界面会一直转圈，还会被当成「卡死」再点
     * 一次、叠出并发重签。所以默认交给 6 小时管家，只有显式 resign=1 才当场做。 */
    if !resign_now {
        d.boolean("resign_pending", true);
        return Ok(d);
    }
    let resign = crate::keys::resign_targets(paths, false, false);
    match resign {
        Ok(body) => {
            d.raw("resign", &body.finish());
        }
        Err(e) => {
            let mut warn = J::obj();
            warn.str("error", &e.to_string());
            d.raw("resign", &warn.finish());
        }
    }
    Ok(d)
}

/// Download candidates from `keybox.sources` (or one explicit URL) and import the
/// one that really chains to a live Google root *and* expires last.
///
/// The module never trusts a downloaded file: `x509::analyze_xml` has to accept it,
/// otherwise the entry is rejected and the current keybox stays untouched. A list can
/// hold several usable boxes; taking the first would keep the channel alive only for
/// the shorter life, so every source is checked and the longest-lived one wins.
pub fn fetch_sources(paths: &Paths, url: Option<&str>) -> Result<J> {
    let urls: Vec<String> = match url {
        Some(u) => vec![u.to_string()],
        None => std::fs::read_to_string(paths.file("keybox_sources"))
            .unwrap_or_default()
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty() && !l.starts_with('#'))
            .collect(),
    };
    let tmp = paths.home.join(".keybox.fetch");
    let tmp_best = paths.home.join(".keybox.fetch.best");
    let mut tried: Vec<String> = Vec::new();
    let mut rejected: Vec<String> = Vec::new();
    let mut imported = J::obj();
    let mut best: Option<(String, i64, Vec<u8>)> = None;

    for u in &urls {
        tried.push(u.clone());
        let _ = std::fs::remove_file(&tmp);
        let out = crate::net::command()
            .arg("--max-time")
            .arg("45")
            .arg("-o")
            .arg(&tmp)
            .arg(u)
            .output();
        let text = match out {
            Err(e) => {
                rejected.push(format!("{u}: curl 不可用（{e}）"));
                continue;
            }
            Ok(o) if !o.status.success() => {
                let err = String::from_utf8_lossy(&o.stderr);
                rejected.push(format!("{u}: 下载失败（{}）", err.trim()));
                continue;
            }
            Ok(_) => String::from_utf8_lossy(&std::fs::read(&tmp).unwrap_or_default()).to_string(),
        };
        let chain = crate::x509::analyze_xml(&text);
        let bad = if chain.certs < 2 {
            Some("证书少于 2 张".to_string())
        } else if !chain.linked {
            Some("链不连续".to_string())
        } else if !chain.google_root {
            Some(format!("根不是 Google（{}）", chain.root_cn))
        } else if chain.not_after * 1000 < now_ms() {
            Some("叶证书已过期".to_string())
        } else {
            None
        };
        if let Some(reason) = bad {
            rejected.push(format!("{u}: {reason}"));
            continue;
        }
        // 同一份清单里可能有好几个可用箱：取叶证书到期最晚的那个。
        if should_replace(best.as_ref().map(|b| b.1), chain.not_after) {
            match std::fs::read(&tmp) {
                Ok(bytes) => best = Some((u.clone(), chain.not_after, bytes)),
                Err(e) => rejected.push(format!("{u}: 读下载文件失败（{e}）")),
            }
        }
    }

    let got = match &best {
        None => false,
        Some((u, _not_after, bytes)) => match fs::write(&tmp_best, bytes) {
            Err(e) => {
                rejected.push(format!("{u}: 写临时文件失败（{e}）"));
                false
            }
            Ok(()) => match save_file(paths, &tmp_best.to_string_lossy(), None) {
                Err(e) => {
                    rejected.push(format!("{u}: 保存失败（{e}）"));
                    false
                }
                Ok(body) => {
                    imported = body;
                    imported.str("source", u);
                    true
                }
            },
        },
    };
    let _ = std::fs::remove_file(&tmp);
    let _ = std::fs::remove_file(&tmp_best);

    let mut d = J::obj();
    d.boolean("imported", got)
        .arr_str("tried", &tried)
        .arr_str("rejected", &rejected);
    if got {
        d.raw("keybox", &imported.finish());
    }
    Ok(d)
}

/// 候选清单最多几行：够多来源，又不至于让一轮管家拿几十个链接去试。
const MAX_SOURCES: usize = 32;

/// 候选之间怎么选：叶证书到期更晚的胜出；还没有候选时第一个直接留下。
fn should_replace(best: Option<i64>, candidate: i64) -> bool {
    best.map(|b| candidate > b).unwrap_or(true)
}

/// 解析 `keybox.sources` 的正文：一行一个 http(s) 链接，空行与 `#` 注释忽略。
/// 纯函数，方便单测（不碰文件系统）。
pub fn parse_sources(text: &str) -> Result<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for (i, line) in text.lines().enumerate() {
        let l = line.trim();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        if !(l.starts_with("http://") || l.starts_with("https://")) {
            return Err(Error::Usage(format!(
                "第 {} 行不是 http(s) 链接：{}",
                i + 1,
                l.chars().take(80).collect::<String>()
            )));
        }
        if l.len() > 512 {
            return Err(Error::Usage(format!("第 {} 行太长（>512 字节）", i + 1)));
        }
        if !out.iter().any(|u| u == l) {
            out.push(l.to_string());
        }
    }
    if out.len() > MAX_SOURCES {
        return Err(Error::Usage(format!(
            "最多 {MAX_SOURCES} 个来源，当前 {}",
            out.len()
        )));
    }
    Ok(out)
}

/// keybox-sources（读）：当前配置的来源清单 + 文件是否可读。
pub fn show_sources(paths: &Paths) -> J {
    let file = paths.file("keybox_sources");
    let (text, exists) = match fs::read_to_string(&file) {
        Ok(t) => (t, true),
        Err(_) => (String::new(), false),
    };
    let urls = parse_sources(&text).unwrap_or_default();
    let mut d = J::obj();
    d.boolean("configured", !urls.is_empty())
        .boolean("file", exists)
        .int("count", urls.len() as i64)
        .arr_str("sources", &urls)
        .str("path", &file.to_string_lossy());
    if let Some(bad) = parse_sources(&text).err() {
        d.str("error", &bad.to_string());
    }
    d
}

/// keybox-sources（写）：`data=<b64 的清单正文>`，整份替换；空正文 = 清空。
pub fn save_sources(paths: &Paths, raw_b64: &str) -> Result<J> {
    let decoded = crate::b64::decode(raw_b64)
        .ok_or_else(|| Error::Usage("payload 不是合法 base64".into()))?;
    let text = String::from_utf8_lossy(&decoded).replace("\r\n", "\n");
    let urls = parse_sources(&text)?;
    let mut body = String::from("# KeyLens keybox 自动拉取来源：一行一个链接，# 开头是注释\n");
    for u in &urls {
        body.push_str(u);
        body.push('\n');
    }
    let file = paths.file("keybox_sources");
    state::write_atomic(&file, body.as_bytes(), "root:root", 0o600, None)
        .map_err(|e| Error::io("写 keybox.sources", e))?;
    let mut d = show_sources(paths);
    d.boolean("saved", true);
    Ok(d)
}

fn expired(paths: &Paths, name: &str, now: i64) -> bool {    pool(paths)
        .into_iter()
        .find(|e| e.name == name)
        .and_then(|e| e.not_after)
        .map(|after| {
            let ms = if after > 10_000_000_000 { after } else { after * 1000 };
            ms <= now
        })
        .unwrap_or(false)
}

/// 启用「下一份」：未过期、不是当前活跃、notAfter 最远的。
/// 换箱候选的排序：Google 根优先，其次到期更晚。抽成纯函数便于单测。
fn pick_next(cands: Vec<(bool, i64, String)>) -> Option<String> {
    let mut best: Option<(bool, i64, String)> = None;
    for (google, sec, name) in cands {
        let better = match &best {
            None => true,
            Some((b_google, b_sec, _)) => (google, sec) > (*b_google, *b_sec),
        };
        if better {
            best = Some((google, sec, name));
        }
    }
    best.map(|(_, _, name)| name)
}

/// 选一份「可以换上」的箱子：未过期、不是当前生效的，Google 根优先、到期更晚优先。
/// 纯选择，不落盘——`next` 与「吊销后立刻换箱」共用它，免得两处排序逻辑跑偏。
fn pick_best(paths: &Paths) -> Option<String> {
    let now = now_ms() / 1000;
    let mut cands: Vec<(bool, i64, String)> = Vec::new();
    for e in &pool(paths) {
        let Some(after) = e.not_after else { continue };
        let sec = if after > 10_000_000_000 { after / 1000 } else { after };
        if sec <= now || is_active(paths, &e.name) {
            continue;
        }
        let google = fs::read(paths.file("pool_dir").join(&e.name))
            .ok()
            .map(|b| crate::x509::analyze_xml(&String::from_utf8_lossy(&b)).google_root)
            .unwrap_or(false);
        cands.push((google, sec, e.name.clone()));
    }
    pick_next(cands)
}

pub fn next(paths: &Paths) -> Result<J> {
    // 排序键与开机选箱一致：Google 根优先，其次到期最晚。
    // 只按到期时间挑会出事：池里放着一份很晚到期的自制根时，手动「换下一份」会把三绿换没。
    match pick_best(paths) {
        Some(name) => {
            let mut d = use_name(paths, &name, false, false)?;
            d.str("rotated", &name);
            Ok(d)
        }
        None => Err(Error::NotFound("没有未过期的备用 keybox".into())),
    }
}

/// 生效中的箱子被吊销 / 快到期时立刻换掉，返回换上的名字；池里没有可换的返回 None。
pub fn rotate_to_best(paths: &Paths) -> Result<Option<String>> {
    match pick_best(paths) {
        Some(name) => {
            use_name(paths, &name, false, false)?;
            Ok(Some(name))
        }
        None => Ok(None),
    }
}

/// 到期前主动换箱：生效的那份在 `window_hours` 内到期、池里又有更合适的未过期项时，
/// 现在就换过去（Google 根优先、其次到期更晚，与开机选箱同一套排序）。
///
/// 为什么要提前换：选箱只在开机和 6h 管家时跑。如果生效那份正好在两次管家之间到期，
/// STRONG 会掉一段时间，而 Play 只在真正出证时才发现；提前一天换掉就没有这个窗口。
pub fn proactive_rotate(paths: &Paths, window_hours: i64) -> Result<Option<(String, i64)>> {
    let Some(after) = active_not_after(paths) else {
        return Ok(None);
    };
    let now = now_ms() / 1000;
    let sec = sec_of(after);
    if !needs_rotation(sec, now, window_hours) {
        return Ok(None);
    }
    let mut cands: Vec<(bool, i64, String)> = Vec::new();
    for e in &pool(paths) {
        let Some(a) = e.not_after else { continue };
        let s = sec_of(a);
        if s <= now || is_active(paths, &e.name) {
            continue;
        }
        let google = fs::read(paths.file("pool_dir").join(&e.name))
            .ok()
            .map(|b| crate::x509::analyze_xml(&String::from_utf8_lossy(&b)).google_root)
            .unwrap_or(false);
        cands.push((google, s, e.name.clone()));
    }
    let Some(name) = pick_next(cands) else {
        return Ok(None);
    };
    let bytes = read(paths, &name)?;
    let not_after = activate(paths, &bytes)?;
    remember(paths, &name)?;
    // 换链后 GMS/Vending 手里还是旧链，得重开它们才会重新出证。
    let _ = crate::identity::restart_consumers();
    Ok(Some((name, not_after)))
}

/// manifest/`not_after` 里既可能是秒也可能是毫秒，统一成秒。
fn sec_of(v: i64) -> i64 {
    if v > 10_000_000_000 {
        v / 1000
    } else {
        v
    }
}

/// 生效的 keybox 是否已经进入「该换了」的窗口（且还没过期；过期的归 `apply_selection`）。
fn needs_rotation(after_sec: i64, now_sec: i64, window_hours: i64) -> bool {
    after_sec > now_sec && after_sec - now_sec <= window_hours * 3600
}

/// 生效链是否能撑起 STRONG：根是 Google、链接完整、而且还没过期。
/// 到期是时间驱动的（文件不变），所以这里必须显式比时间，不能只看文件在不在。
pub fn chain_ready(chain: &crate::x509::Chain, now_ms: i64) -> bool {
    chain.google_root && chain.linked && chain.not_after * 1000 > now_ms
}

pub fn verify(paths: &Paths, name: Option<&str>) -> Result<J> {
    /* "active" 是 verify 自己回的显示名，命令行/旧界面可能原样传回来，按「生效那份」处理。 */
    let name = match name {
        Some("active") | Some("") => None,
        other => other,
    };
    let (label, bytes) = match name {        Some(n) => (n.to_string(), read(paths, n)?),
        None => (
            "active".to_string(),
            fs::read(paths.file("keybox")).map_err(|_| Error::NotFound("没有生效的 keybox".into()))?,
        ),
    };
    let text = String::from_utf8_lossy(&bytes);
    let chain = crate::x509::analyze_xml(&text);
    let now = now_ms() / 1000;
    let mut d = J::obj();
    d.str("name", &label)
        .uint("bytes", bytes.len() as u64)
        .str("sha256", &sha256::digest_hex(&bytes))
        .int("certs", chain.certs as i64)
        .boolean("linked", chain.linked)
        .boolean("google_root", chain.google_root)
        .str("root_cn", &chain.root_cn)
        .str("leaf_cn", &chain.leaf_cn)
        .int("not_after", chain.not_after * 1000)
        .int("days_left", (chain.not_after - now).div_euclid(86_400))
        .boolean("strong_ready", chain_ready(&chain, now_ms()));
    d.arr_with("chain", |a| {
        for (cn, not_after) in &chain.items {
            let mut o = J::obj();
            o.str("cn", cn).int("not_after", *not_after);
            a.push_raw(&o.finish());
        }
    });
    // 叶证书里的 attestation 扩展决定证词里的 ROT 取值；没有它就回落 seed。
    match crate::rot::from_keybox_xml(&text) {
        Some(rot) => {
            d.boolean("rot_present", true)
                .str("rot_key", &rot.vb_key)
                .str("rot_hash", &rot.vb_hash)
                .boolean("rot_locked", rot.device_locked)
                .int("rot_state", rot.state as i64);
            if let Some(v) = rot.os_version {
                d.int("rot_os_version", v as i64);
            }
            if let Some(v) = rot.os_patch {
                d.int("rot_os_patch", v as i64);
            }
        }
        None => {
            d.boolean("rot_present", false);
        }
    }
    Ok(d)
}

/// 开机选箱：优先「链根是 Google」→「用户选中」→「notAfter 最远」，只在未过期项里挑；
/// 池子全空/全过期时退回用户手放的 `keybox.xml`。只写文件不等待 hook——
/// 这个阶段 hook 可能还没注入，热换的「等 hook 确认」语义只属于 keybox-use。
pub fn apply_selection(paths: &Paths) -> Result<Option<String>> {
    let entries = pool(paths);
    let now = now_ms() / 1000;
    let secs = |e: &PoolEntry| -> i64 {
        e.not_after
            .map(|v| if v > 10_000_000_000 { v / 1000 } else { v })
            .unwrap_or(0)
    };
    let selected = state::read_text(&dir(paths).join(POOL_SELECTED))
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    // 每份都解析一次链：根是 Google 的优先，三绿才不会因为选中了错的箱子白等。
    let mut ranked: Vec<(bool, bool, i64, String)> = Vec::new();
    for e in &entries {
        if secs(e) <= now {
            continue;
        }
        let google = fs::read(dir(paths).join(&e.name))
            .ok()
            .map(|b| crate::x509::analyze_xml(&String::from_utf8_lossy(&b)).google_root)
            .unwrap_or(false);
        ranked.push((google, e.name == selected, secs(e), e.name.clone()));
    }
    ranked.sort();
    let pick = ranked.last().map(|r| r.3.clone());
    let (name, bytes) = match pick {
        Some(n) => (n.clone(), read(paths, &n)?),
        None => {
            let manual = paths.file("keybox"); // 用户手放的 keybox.xml 在同一位置
            match fs::read(&manual) {
                Ok(b) if !b.is_empty() => ("keybox.xml".to_string(), b),
                _ => return Ok(None),
            }
        }
    };
    let active = paths.file("keybox");
    if fs::read(&active).map(|b| b == bytes).unwrap_or(false) {
        // 内容已经是这份了：把选中标记对齐，界面上「选中」与「生效」必须一致。
        if name != "keybox.xml" && name != selected {
            let _ = remember(paths, &name);
        }
        // 内容没变也要重新落一次 ROT：用户可能删过 .kl-rot。
        let _ = crate::rot::sync(paths, now_ms());
        return Ok(None);
    }
    state::write_atomic(&active, &bytes, "keystore:keystore", 0o600, Some("keystore_data_file"))
        .map_err(|e| Error::io("写 keybox", e))?;
    if name != "keybox.xml" {
        let _ = remember(paths, &name);
    }
    let _ = crate::rot::sync(paths, now_ms());
    Ok(Some(name))
}

pub fn delete(paths: &Paths, name: &str) -> Result<J> {
    let name = check_name(name)?;
    // 只拦「生效的那一条」本身：同名不同内容的旧副本允许删掉，否则池里会攒下删不掉的垃圾。
    if active_name(paths).as_deref() == Some(name) {
        return Err(Error::BadState("active keybox cannot be deleted".into()));
    }
    let p = dir(paths).join(name);
    if !p.exists() {
        return Err(Error::NotFound(format!("pool entry missing: {name}")));
    }
    fs::remove_file(&p).map_err(|e| Error::io("删池文件", e))?;
    let mut entries = pool(paths);
    entries.retain(|e| e.name != name);
    write_manifest(paths, &entries)?;
    if state::read_text(&dir(paths).join(POOL_SELECTED))
        .map(|s| s.trim() == name)
        .unwrap_or(false)
    {
        // 删掉的是「选中」那条时，别留下一个指向空文件名的 selected：对齐到还在生效的那条。
        match active_name(paths) {
            Some(live) => remember(paths, &live)?,
            None => {
                let _ = fs::remove_file(dir(paths).join(POOL_SELECTED));
            }
        }
    }
    let mut d = J::obj();
    d.boolean("deleted", true).str("file", name);
    Ok(d)
}

/// 按应用绑定 keybox：`keybox-map` 每行 `<uid>\t<池内文件名>`。
/// 身份层/TA 不读这个文件，只有 hook 读；这里只负责维护。
pub fn bind(paths: &Paths, uid: i64, name: Option<&str>) -> Result<J> {
    if uid < 0 {
        return Err(Error::Usage("uid 不能是负数".into()));
    }
    let path = paths.ks.join(".kl-keybox-map");
    let old = state::read_text(&path).unwrap_or_default();
    let mut kept: Vec<(i64, String)> = Vec::new();
    for line in old.lines() {
        let Some((u, n)) = line.split_once('\t') else {
            continue;
        };
        let Ok(u) = u.trim().parse::<i64>() else {
            continue;
        };
        if u != uid {
            kept.push((u, n.trim().to_string()));
        }
    }
    if let Some(name) = name {
        if name.is_empty() {
            return Err(Error::Usage("name 不能为空".into()));
        }
        if !paths.file("pool_dir").join(name).exists() {
            return Err(Error::NotFound(format!("池里没有 {name}")));
        }
        stage_keybox(paths, name)?;
        kept.push((uid, name.to_string()));
    }
    kept.sort_by_key(|(u, _)| *u);
    let body: String = kept.iter().map(|(u, n)| format!("{u}\t{n}\n")).collect();
    state::write_atomic(&path, body.as_bytes(), "keystore:keystore", 0o600, Some("keystore_data_file"))
        .map_err(|e| Error::io("写 keybox-map", e))?;
    let mut out = J::obj();
    out.boolean("saved", true).int("uid", uid);
    if let Some(name) = name {
        out.str("name", name);
    }
    out.uint("bound", kept.len() as u64);
    Ok(out)
}

/// hook ? keystore2 ???????? /data/adb????? XML ???????????
fn stage_keybox(paths: &Paths, name: &str) -> Result<()> {
    let src = paths.file("pool_dir").join(name);
    let bytes = std::fs::read(&src).map_err(|e| Error::io(format!("???? {name}"), e))?;
    let dst = paths
        .ks
        .join(format!(".kl-keybox-{name}"));
    state::write_atomic(&dst, &bytes, "keystore:keystore", 0o600, Some("keystore_data_file"))
        .map_err(|e| Error::io("? keybox ??", e))?;
    Ok(())
}

pub fn bind_list(paths: &Paths) -> Result<J> {
    let path = paths.ks.join(".kl-keybox-map");
    let text = state::read_text(&path).unwrap_or_default();
    let mut out = J::obj();
    out.uint("count", text.lines().count() as u64);
    out.arr_with("binds", |arr| {
        for line in text.lines() {
            let Some((u, n)) = line.split_once('\t') else {
                continue;
            };
            let mut o = J::obj();
            o.int("uid", u.trim().parse::<i64>().unwrap_or(0))
                .str("name", n.trim());
            arr.push_raw(&o.finish());
        }
    });
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::env;

    #[test]
    fn next_prefers_google_root_over_later_self_signed() {
        // 自制根到期再晚，也不该用「换下一份」把三绿换掉。
        let cands = vec![
            (false, 2_000_000_000, "self.xml".to_string()),
            (true, 1_800_000_000, "google.xml".to_string()),
        ];
        assert_eq!(pick_next(cands).as_deref(), Some("google.xml"));
    }

    #[test]
    fn next_picks_latest_among_same_trust() {
        let cands = vec![
            (true, 1_800_000_000, "a.xml".to_string()),
            (true, 1_900_000_000, "b.xml".to_string()),
            (false, 2_000_000_000, "c.xml".to_string()),
        ];
        assert_eq!(pick_next(cands).as_deref(), Some("b.xml"));
        assert_eq!(pick_next(Vec::new()), None);
    }

    #[test]
    fn fetch_keeps_the_longest_lived_candidate() {
        // 和「换下一份」同一个取舍：清单里好几个可用箱时，别让先到的短命箱占位。
        assert!(should_replace(None, 1_700_000_000));
        assert!(should_replace(Some(1_700_000_000), 1_800_000_000));
        assert!(!should_replace(Some(1_800_000_000), 1_700_000_000));
        assert!(!should_replace(Some(1_800_000_000), 1_800_000_000));
    }

    fn paths(tag: &str) -> Paths {
        let root = env::temp_dir().join(format!("kl-kb-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("keystore")).unwrap();
        fs::create_dir_all(root.join("home")).unwrap();
        Paths {
            moddir: root.clone(),
            home: root.join("home"),
            ks: root.join("keystore"),
        }
    }

    #[test]
    fn duplicate_content_takes_the_new_name() {
        // 同一份 keybox 再导入一次、这次写了别的名字：池里应该改名，而不是继续叫旧名字。
        let p = paths("rename");
        let xml = "<Keybox><Key>a</Key><PrivateKey>x</PrivateKey><CertificateChain></CertificateChain></Keybox>";
        let b64 = crate::b64::encode(xml.as_bytes());
        save(&p, &b64, Some("integritybox")).unwrap();
        assert_eq!(pool(&p)[0].name, "integritybox.xml");
        save(&p, &b64, Some("测试箱")).unwrap();
        let list = pool(&p);
        assert_eq!(list.len(), 1, "改名不能多出第二条");
        assert_eq!(list[0].name, "测试箱.xml");
        assert!(p.file("pool_dir").join("测试箱.xml").exists());
        assert!(!p.file("pool_dir").join("integritybox.xml").exists());
    }

    #[test]
    fn duplicate_content_keeps_the_old_name_when_it_is_taken() {
        let p = paths("rename-taken");
        let one = "<Keybox><Key>a</Key><PrivateKey>x</PrivateKey><CertificateChain></CertificateChain></Keybox>";
        let two = "<Keybox><Key>b</Key><PrivateKey>x</PrivateKey><CertificateChain></CertificateChain></Keybox>";
        save(&p, &crate::b64::encode(one.as_bytes()), Some("甲")).unwrap();
        save(&p, &crate::b64::encode(two.as_bytes()), Some("乙")).unwrap();
        save(&p, &crate::b64::encode(one.as_bytes()), Some("乙")).unwrap();
        let names: Vec<String> = pool(&p).into_iter().map(|e| e.name).collect();
        assert!(names.contains(&"甲.xml".to_string()), "名字被占用时保持原名");
        assert_eq!(names.iter().filter(|n| *n == "乙.xml").count(), 1);
    }

    #[test]
    fn pool_reads_manifest_and_selection() {
        let p = paths("pool");
        let d = p.file("pool_dir");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("a.xml"), b"<Key/>").unwrap();
        fs::write(
            d.join(POOL_MANIFEST),
            format!("sha1\t{}\ta.xml\n", 1_900_000_000_000i64),
        )
        .unwrap();
        fs::write(d.join(POOL_SELECTED), b"a.xml").unwrap();
        let list = pool(&p);
        assert_eq!(list.len(), 1);
        assert!(list[0].selected);
        assert_eq!(list[0].not_after, Some(1_900_000_000_000));
    }

    #[test]
    fn show_reports_expiry_and_usable_spare() {
        // 到期后能不能自动换箱，取决于「生效箱过期」+「池里还有没过期的备用」这两个事实。
        let p = paths("spare");
        let d = p.file("pool_dir");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("a.xml"), b"<Key>A</Key>").unwrap();
        fs::write(d.join("b.xml"), b"<Key>B</Key>").unwrap();
        let expired_at = 1_600_000_000_000i64;
        let live_at = 1_900_000_000_000i64;
        fs::write(
            d.join(POOL_MANIFEST),
            format!("sha-a\t{expired_at}\ta.xml\nsha-b\t{live_at}\tb.xml\n"),
        )
        .unwrap();
        fs::write(d.join(POOL_SELECTED), b"a.xml").unwrap();
        fs::write(p.file("keybox"), b"<Key>A</Key>").unwrap();
        fs::write(
            p.file("status"),
            format!("not_after={expired_at}\nexpired=1\n"),
        )
        .unwrap();
        let out = show(&p).unwrap().finish();
        assert!(out.contains("\"expired\":true"), "生效箱应判为已过期：{out}");
        assert!(out.contains("\"spare_ready\":true"), "池里有未过期备用箱：{out}");

        // 备用箱也过期，就不能再自动换（换了也一样不能用）。
        fs::write(
            d.join(POOL_MANIFEST),
            format!("sha-a\t{expired_at}\ta.xml\nsha-b\t{}\tb.xml\n", expired_at - 1),
        )
        .unwrap();
        let out = show(&p).unwrap().finish();
        assert!(out.contains("\"spare_ready\":false"), "没有可用备用箱：{out}");
    }

    #[test]
    fn save_file_reports_missing_path() {
        let p = paths("import");
        match save_file(&p, "/nonexistent/keybox.xml", None) {
            Ok(_) => panic!("missing file should fail"),
            Err(crate::error::Error::Io(_)) => {}
            Err(other) => panic!("unexpected error kind: {other}"),
        }
    }

    #[test]
    fn save_file_rejects_non_keybox_bytes() {
        let p = paths("import2");
        let f = p.home.join("plain.xml");
        fs::write(&f, b"<not-a-keybox/>").unwrap();
        match save_file(&p, f.to_str().unwrap(), None) {
            Ok(_) => panic!("non-keybox should fail"),
            Err(crate::error::Error::Usage(_)) => {}
            Err(other) => panic!("unexpected error kind: {other}"),
        }
    }

    #[test]
    fn unusable_keybox_is_stored_but_not_activated() {
        // 过期 / 根不是 Google 的箱子只该进池，不该顶掉正在生效的那份。
        let p = paths("unusable");
        let f = p.home.join("expired.xml");
        fs::write(&f, include_str!("../../tests/fixtures/keybox-tricky-aosp.xml")).unwrap();
        let out = save_file(&p, f.to_str().unwrap(), None);
        assert!(out.is_ok(), "坏箱子也应该能放进池里");
        assert!(fs::read(p.file("keybox")).is_err(), "不该写生效文件");
        let entries = pool(&p);
        assert_eq!(entries.len(), 1);
        assert!(!entries[0].selected, "坏箱子不能成为选中的那份");
    }

    #[test]
    fn expired_entries_are_locked_out() {
        let p = paths("exp");
        let d = p.file("pool_dir");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("old.xml"), b"<Key/>").unwrap();
        fs::write(
            d.join(POOL_MANIFEST),
            format!("sha-old\t{0}\told.xml\nsha-new\t{1}\tnew.xml\n", 1_600_000_000_000i64, 4_000_000_000_000i64),
        )
        .unwrap();
        fs::write(d.join(POOL_SELECTED), b"old.xml").unwrap();
        assert!(expired(&p, "old.xml", now_ms()));
        assert!(!expired(&p, "new.xml", now_ms()));
        let blocked = matches!(use_name(&p, "old.xml", false, false), Err(Error::BadState(_)));
        assert!(blocked, "过期的 keybox 必须被拒绝");
    }

    #[test]
    fn prune_moves_expired_but_keeps_live() {
        let p = paths("prune");
        let d = p.file("pool_dir");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("old.xml"), b"<Key old/>").unwrap();
        fs::write(d.join("live.xml"), b"<Key live/>").unwrap();
        fs::write(
            d.join(POOL_MANIFEST),
            format!("a\t{0}\told.xml\nb\t{1}\tlive.xml\n", 1_600_000_000_000i64, 4_000_000_000_000i64),
        )
        .unwrap();
        // live.xml 内容与生效 keybox 相同 → active，过期了也不能挪。
        fs::write(p.file("keybox"), b"<Key live/>").unwrap();
        let moved = prune(&p);
        assert_eq!(moved, vec!["old.xml".to_string()]);
        assert!(!d.join("old.xml").exists());
        assert!(d.join("expired").join("old.xml").exists());
        let mode = fs::metadata(d.join("expired")).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o700, "expired/ 必须是 0700，别的应用不该能列出");
        assert!(d.join("live.xml").exists());
        // manifest 里只该剩下 live。
        let rest = pool(&p);
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].name, "live.xml");
    }

    #[test]
    fn delete_refuses_active() {
        let p = paths("del");
        let d = p.file("pool_dir");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("a.xml"), b"<Key/>").unwrap();
        fs::write(p.file("keybox"), b"<Key/>").unwrap();
        assert!(delete(&p, "a.xml").is_err());
    }

    #[test]
    fn delete_only_blocks_the_live_entry() {
        let p = paths("dele");
        let d = p.file("pool_dir");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("old.xml"), b"<Key old/>").unwrap();
        fs::write(d.join("live.xml"), b"<Key live/>").unwrap();
        fs::write(p.file("keybox"), b"<Key live/>").unwrap();
        assert_eq!(active_name(&p).as_deref(), Some("live.xml"));
        // 旧副本删得掉，生效的那条不许删。
        assert!(delete(&p, "old.xml").is_ok());
        assert!(matches!(delete(&p, "live.xml"), Err(Error::BadState(_))));
    }

    #[test]
    fn rotation_window_is_the_last_day() {
        assert!(needs_rotation(1_000 + 3_600, 1_000, 24), "一小时后就到期，该换了");
        assert!(!needs_rotation(1_000 + 25 * 3_600, 1_000, 24), "还剩一天多，别动");
        assert!(!needs_rotation(1_000, 1_000, 24), "刚好到期时刻不走这条");
        assert!(!needs_rotation(900, 1_000, 24), "已经过期的交给 apply_selection");
    }

    #[test]
    fn pick_next_prefers_google_root_then_later() {
        let cands = vec![
            (false, 9_000, "self.xml".to_string()),
            (true, 5_000, "google-soon.xml".to_string()),
            (true, 7_000, "google-later.xml".to_string()),
        ];
        assert_eq!(pick_next(cands).as_deref(), Some("google-later.xml"));
    }

    #[test]
    fn sources_keep_links_and_drop_noise() {
        let text = "# 来源\n\nhttps://a.example/kb.xml\n  http://b.example/kb.xml  \n# https://c.example\n";
        let urls = parse_sources(text).unwrap();
        assert_eq!(urls, vec!["https://a.example/kb.xml", "http://b.example/kb.xml"]);
    }

    #[test]
    fn sources_dedupe_same_link() {
        let text = "https://a.example/kb.xml\nhttps://a.example/kb.xml\n";
        assert_eq!(parse_sources(text).unwrap().len(), 1);
    }

    #[test]
    fn sources_reject_bad_scheme_and_too_many() {
        assert!(matches!(parse_sources("ftp://a/kb.xml"), Err(Error::Usage(_))));
        assert!(matches!(parse_sources("a.example/kb.xml"), Err(Error::Usage(_))));
        let many: String = (0..40).map(|i| format!("https://a.example/{i}.xml\n")).collect();
        assert!(matches!(parse_sources(&many), Err(Error::Usage(_))));
    }

    #[test]
    fn sources_round_trip_through_disk() {
        let p = paths("kb-sources");
        let body = "https://a.example/kb.xml\nhttp://b.example/kb.xml\n";
        save_sources(&p, &crate::b64::encode(body.as_bytes())).unwrap();
        let on_disk = fs::read_to_string(p.file("keybox_sources")).unwrap();
        assert!(on_disk.starts_with("# "), "落盘要带统一注释头");
        assert_eq!(
            parse_sources(&on_disk).unwrap(),
            vec!["https://a.example/kb.xml", "http://b.example/kb.xml"]
        );
        let shown = show_sources(&p).finish();
        assert!(shown.contains("\"configured\":true"), "读回来要能报告已配置");
        // 清空：正文只剩注释行，解析为空。
        save_sources(&p, &crate::b64::encode(b"")).unwrap();
        let empty = fs::read_to_string(p.file("keybox_sources")).unwrap();
        assert!(parse_sources(&empty).unwrap().is_empty());
        assert!(show_sources(&p).finish().contains("\"configured\":false"));
    }

    fn chain(google_root: bool, linked: bool, not_after: i64) -> crate::x509::Chain {
        crate::x509::Chain {
            certs: 3,
            linked,
            ordered: true,
            google_root,
            root_cn: "Key Attestation CA1".to_string(),
            leaf_cn: "leaf".to_string(),
            not_after,
            items: Vec::new(),
            serials: Vec::new(),
        }
    }

    /// 到期不是文件变了，是时间过了：同一份 keybox 一天前是 ready、一天后就不是。
    #[test]
    fn chain_ready_accounts_for_expiry() {
        let now = 1_800_000_000_000; // 毫秒
        let good = chain(true, true, 1_800_000_000); // 到期时刻 = now，已经不能用了
        assert!(!chain_ready(&good, now));
        assert!(chain_ready(&good, now - 1000));
        assert!(chain_ready(&chain(true, true, 1_900_000_000), now - 2_000_000_000));
        assert!(!chain_ready(&chain(false, true, 2_000_000_000), now), "根不是 Google");
        assert!(!chain_ready(&chain(true, false, 2_000_000_000), now), "链接不完整");
    }
}
