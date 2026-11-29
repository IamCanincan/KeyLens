//! 三绿就绪自检：不打开 Play，也能判断「STRONG 的前置条件」是否齐。
//!
//! 判的是模块自己能看见的证据：生效 keybox 的链、到期与吊销状态、软件 TA 是否接管、
//! 目标名单是否包含 GMS/Vending。真正的判定仍然只有 Play 的检查器说了算，这条命令
//! 用来在出问题之前先看见「哪里断了」。

use std::fs;

use crate::error::Result;
use crate::json::J;
use crate::keybox;
use crate::paths::Paths;
use crate::revoke;
use crate::state;
use crate::x509;

fn days_left(not_after_sec: i64, now_ms: i64) -> i64 {
    let now_sec = now_ms / 1000;
    (not_after_sec - now_sec).div_euclid(86_400)
}

fn cached_revoked(paths: &Paths, serials: &[String]) -> Vec<String> {
    let Some(text) = state::read_text(&paths.file("revoke_cache")) else {
        return Vec::new();
    };
    if text.trim().is_empty() {
        return Vec::new();
    }
    let listed = revoke::parse_status_keys(&text);
    serials
        .iter()
        .filter(|s| listed.iter().any(|h| h.eq_ignore_ascii_case(s)))
        .cloned()
        .collect()
}

/// 一次自检的全部结论。`doctor` 与 `pi` 命令共用，避免两处判定漂移。
pub struct Verdict {
    pub ready: bool,
    pub root_cn: String,
    pub leaf_days: i64,
    pub ta_loaded: bool,
    pub attest_version: i64,
    pub pool: usize,
    pub successors: usize,
    pub blockers: Vec<String>,
    pub notes: Vec<String>,
}

impl Verdict {
    pub fn summary(&self) -> &'static str {
        if self.ready {
            "前置条件齐：keybox 链到 Google 根、TA 已接管、名单含 GMS/Vending"
        } else {
            "前置条件不齐，见 blockers"
        }
    }

    pub fn to_json(&self) -> J {
        let mut d = J::obj();
        d.boolean("ready", self.ready)
            .boolean("strong_ready", self.ready)
            .str("root_cn", &self.root_cn)
            .int("leaf_days_left", self.leaf_days)
            .boolean("ta_loaded", self.ta_loaded)
            .int("attest_version", self.attest_version)
            .uint("pool", self.pool as u64)
            .uint("successors", self.successors as u64)
            .arr_str("blockers", &self.blockers)
            .arr_str("notes", &self.notes)
            .str("summary", self.summary());
        d
    }
}

pub fn inspect(paths: &Paths) -> Result<Verdict> {
    let now = revoke::now_ms();
    let mut blockers: Vec<String> = Vec::new();
    let mut notes: Vec<String> = Vec::new();

    // 1. 生效 keybox：有没有、链是否到 Google 根、剩几天、是否被吊销。
    let mut root_cn = String::new();
    let mut leaves = 0i64;
    let mut active_not_after_ms = 0i64;
    match fs::read(paths.file("keybox")) {
        Ok(bytes) => {
            let text = String::from_utf8_lossy(&bytes);
            let chain = x509::analyze_xml(&text);
            root_cn = chain.root_cn.clone();
            active_not_after_ms = chain.not_after.saturating_mul(1000);
            if chain.certs < 2 {
                blockers.push(format!("keybox 里只有 {} 张证书，链不完整", chain.certs));
            }
            if !chain.linked {
                blockers.push("keybox 证书链不连续（上级 issuer 对不上下级 subject）".into());
            }
            if chain.certs >= 2 && !chain.ordered {
                blockers.push("keybox 证书顺序不是「叶 → 根」，软件 TA 会把第一张当叶证书".into());
            }
            if !chain.google_root {
                blockers.push(format!(
                    "keybox 根不是 Google Key Attestation CA（当前根 `{root_cn}`），STRONG 不会通过"
                ));
            }
            let d = days_left(chain.not_after, now);
            leaves = d;
            if d < 0 {
                blockers.push(format!("keybox 叶证书已过期 {} 天", -d));
            } else if d <= 3 {
                notes.push(format!("keybox 叶证书还有 {d} 天到期，池里没有更晚的就会掉 STRONG"));
            } else {
                notes.push(format!("keybox 叶证书还有 {d} 天"));
            }
            let hit = cached_revoked(paths, &chain.serials);
            if !hit.is_empty() {
                blockers.push(format!("keybox 命中 Google 吊销名单：{}", hit.join(",")));
            }
        }
        Err(_) => blockers.push("还没有生效中的 keybox（先导入一份）".into()),
    }

    // 2. 软件 TA 是否接管：hook 写出的 .kl-status 里要有 not_after 与 attest_version。
    let hook = state::read_kv(&paths.file("status"));
    let ta_loaded = hook.get("not_after").map(|s| !s.is_empty()).unwrap_or(false);
    let attest_version = hook
        .get("attest_version")
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    if !ta_loaded {
        blockers.push("软件 TA 还没接管（hook 未注入或 keybox 未被接受）".into());
    } else if attest_version == 0 {
        notes.push("hook 已接管，但证词版本未知".into());
    }

    // 3. 目标名单：三绿看的是 GMS / Vending 的证词，名单里没有它们就轮不到我们出证。
    let uids = state::read_text(&paths.file("target_uids")).unwrap_or_default();
    let mut missing: Vec<&str> = Vec::new();
    for pkg in ["com.google.android.gms", "com.android.vending"] {
        match crate::targets::uid_of(pkg) {
            Some(uid) => {
                let want = uid.to_string();
                if !uids.split_whitespace().any(|u| u == want.as_str()) {
                    missing.push(pkg);
                }
            }
            None => notes.push(format!("{pkg} 未安装，三绿不适用")),
        }
    }
    if !missing.is_empty() {
        blockers.push(format!("目标名单里没有 {}", missing.join(", ")));
    }

    // 4. 池里有没有「更晚的 Google 根」可以接替；没有就要提前换箱。
    let pool = keybox::pool(paths);
    let pool_dir = paths.file("pool_dir");
    let mut google_successors = 0usize;
    for e in &pool {
        if e.name == "keybox.xml" {
            continue;
        }
        let later = e.not_after.unwrap_or(0) > active_not_after_ms + 86_400_000;
        if !later {
            continue;
        }
        let Ok(bytes) = fs::read(pool_dir.join(&e.name)) else {
            continue;
        };
        let chain = x509::analyze_xml(&String::from_utf8_lossy(&bytes));
        if chain.google_root && chain.linked {
            google_successors += 1;
        }
    }
    if google_successors == 0 {
        notes.push("池里没有更晚的 Google 根可以接替，到期当天 STRONG 会掉".into());
        notes.push("补链：把新 keybox 放到设备上，再跑 keylens-core keybox-import path=<文件>".into());
    }
    // 5. 吊销名单的时效：太旧就等于没查（断网设备很常见），只提醒，不当阻塞。
    let cache_ms = fs::metadata(paths.file("revoke_cache"))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    if cache_ms == 0 {
        notes.push("吊销名单还没下过，联网后管家会自动拉一次".into());
    } else if now - cache_ms > 24 * 3600 * 1000 {
        let days = (now - cache_ms) / (24 * 3600 * 1000);
        notes.push(format!("吊销名单已经 {days} 天没更新（最后一次联网失败？）"));
    }

    Ok(Verdict {
        ready: blockers.is_empty(),
        root_cn,
        leaf_days: leaves,
        ta_loaded,
        attest_version,
        pool: pool.len(),
        successors: google_successors,
        blockers,
        notes,
    })
}

pub fn run(paths: &Paths) -> Result<J> {
    Ok(inspect(paths)?.to_json())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verdict_without_keybox_is_blocked() {
        let v = Verdict {
            ready: false,
            root_cn: String::new(),
            leaf_days: 0,
            ta_loaded: false,
            attest_version: 0,
            pool: 0,
            successors: 0,
            blockers: vec!["还没有生效中的 keybox（先导入一份）".into()],
            notes: vec![],
        };
        assert!(!v.to_json().finish().contains("\"ready\":true"));
        assert!(!v.ready);
    }

    #[test]
    fn verdict_serializes_blockers_and_summary() {
        let v = Verdict {
            ready: false,
            root_cn: "Self CA".into(),
            leaf_days: 30,
            ta_loaded: true,
            attest_version: 200,
            pool: 2,
            successors: 1,
            blockers: vec!["根不是 Google".into()],
            notes: vec!["还有 30 天".into()],
        };
        let s = v.to_json().finish();
        assert!(s.contains("\"root_cn\":\"Self CA\""));
        assert!(s.contains("\"blockers\":[\"根不是 Google\"]"));
        assert!(s.contains("\"notes\":[\"还有 30 天\"]"));
    }
}
