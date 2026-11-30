//! 诊断类：日志尾、清日志、体检 21 项。
//!
//! 体检的输出形状从「kv + TSV 混排」改成 JSON 数组，但**判定与文案沿用 v4**，
//! 这样 WebUI 只需要换渲染，不需要重新推敲每一项的语义。

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::Path;
use std::process::Command;

use crate::cmd::status::now_ms;
use crate::cmd::Args;
use crate::error::{Error, Result};
use crate::json::J;
use crate::paths::Paths;
use crate::props;
use crate::sha256;
use crate::state;

struct Row {
    name: &'static str,
    status: &'static str,
    detail: String,
    hint: &'static str,
}

impl Row {
    fn ok(name: &'static str, detail: impl Into<String>) -> Row {
        Row { name, status: "ok", detail: detail.into(), hint: "" }
    }
    fn warn(name: &'static str, detail: impl Into<String>, hint: &'static str) -> Row {
        Row { name, status: "warn", detail: detail.into(), hint }
    }
    fn bad(name: &'static str, detail: impl Into<String>, hint: &'static str) -> Row {
        Row { name, status: "bad", detail: detail.into(), hint }
    }
}

pub fn run(name: &str, args: &Args, paths: &Paths) -> Result<J> {
    match name {
        "log" => log_cmd(args, paths),
        "clear-log" => clear_log(paths),
        "doctor" => doctor(paths),
        "compat" => compat(paths),
        "auth-token" => auth_token(paths, args),
        "boot-source" => boot_source_cmd(paths, args),
        other => unreachable!("diag::run {other}"),
    }
}

/// 读/写 authToken 校验策略。写完之后要重启 keystore2（或重启手机）才生效：
/// `native/keymint_local.cpp` 只在进程启动时读一次 `.kl-auth-mode`。
fn auth_token(paths: &Paths, args: &Args) -> Result<J> {
    const MODES: [&str; 2] = ["strict", "relaxed"];
    let file = paths.file("auth_mode");
    let current = fs::read_to_string(&file)
        .ok()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "strict".to_string());
    let current = if MODES.contains(&current.as_str()) { current } else { "strict".to_string() };

    if let Some(want) = args.get("mode") {
        let want = want.trim().to_ascii_lowercase();
        if !MODES.contains(&want.as_str()) {
            return Err(Error::Usage("auth-token 的 mode 只能是 strict / relaxed".to_string()));
        }
        state::write_atomic(
            &file,
            format!("{want}\n").as_bytes(),
            "keystore:keystore",
            0o600,
            Some("keystore_data_file"),
        )
        .map_err(|e| Error::io("写 .kl-auth-mode", e))?;
        let mut d = J::obj();
        d.str("mode", &want)
            .str("previous", &current)
            .str("takes_effect", "重启 keystore2 或重启手机后生效")
            .str(
                "note",
                "relaxed 跳过 authToken 的 MAC 校验（认证类型 / user id / 时间窗 / challenge 仍然校验），\
                 认证绑定密钥于是也走软件证明链",
            );
        return Ok(d);
    }

    let takers = if current == "relaxed" { "认证绑定密钥走软件 TA" } else { "认证绑定密钥转发真 TEE" };
    let mut d = J::obj();
    d.str("mode", &current)
        .str("effect", takers)
        .str("file", &file.to_string_lossy())
        .str("takes_effect", "改完要重启 keystore2 或重启手机");
    Ok(d)
}

/// 读/写证词里 RootOfTrust 的来源。`keybox`（默认）= 用生效 keybox 叶证书的
/// attestation 扩展，没有就回落 seed；`system` = 用本机真实的 `ro.boot.vbmeta.*`；
/// `seed` = 强制 sha256(seed||label)。写完立刻刷新 `.kl-rot`，重启 keystore2 生效。
fn boot_source_cmd(paths: &Paths, args: &Args) -> Result<J> {
    let current = crate::rot::mode(paths);
    let file = paths.file("boot_source");
    if let Some(want) = args.get("mode") {
        crate::rot::set_mode(paths, want)?;
        let synced = crate::rot::sync(paths, now_ms())?;
        let mut d = J::obj();
        d.str("mode", crate::rot::mode(paths))
            .str("previous", current)
            .str("rot", synced.unwrap_or("seed"))
            .str("file", &file.to_string_lossy())
            .str("takes_effect", "重启 keystore2 或重启手机后生效")
            .str(
                "note",
                "system 用本机真实 vbmeta 摘要；keybox 用生效箱子里的 attestation 扩展；\
                 seed 用安装种子派生",
            );
        return Ok(d);
    }
    let rot = crate::rot::load(paths);
    let mut d = J::obj();
    d.str("mode", current)
        .str("file", &file.to_string_lossy())
        .str("takes_effect", "改完要重启 keystore2 或重启手机");
    match rot {
        Some(v) => d.str("vb_hash", &v.vb_hash).str("vb_key", &v.vb_key).uint("state", v.state as u64),
        None => d.str("rot", "seed"),
    };
    Ok(d)
}

fn log_cmd(args: &Args, paths: &Paths) -> Result<J> {
    let lines = args.int_or("lines", 60)?.clamp(1, 400) as usize;
    let path = paths.file("log");
    let text = match fs::read(&path) {
        Ok(b) => String::from_utf8_lossy(&b).to_string(),
        Err(_) => return Err(Error::NotFound(format!("日志不可读：{}", path.display()))),
    };
    let tail: Vec<&str> = text.lines().rev().take(lines).collect::<Vec<_>>().into_iter().rev().collect();
    let mut d = J::obj();
    d.uint("lines", tail.len() as u64).str("file", &path.to_string_lossy());
    d.arr_str("text", &tail.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    Ok(d)
}

fn clear_log(paths: &Paths) -> Result<J> {
    let path = paths.file("log");
    fs::write(&path, b"").map_err(|e| Error::io("清空日志", e))?;
    let mut d = J::obj();
    d.boolean("cleared", true).str("file", &path.to_string_lossy());
    Ok(d)
}

fn module_prop(paths: &Paths) -> BTreeMap<String, String> {
    crate::state::read_kv(&paths.moddir.join("module.prop"))
}

fn file_lines(path: &std::path::Path) -> usize {
    fs::read_to_string(path)
        .map(|t| t.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0)
}

/// 生效那份 keybox 快到期时，看池里有没有「更晚、且 Google 根」的接替者。
/// 有的话到期就是自动换箱（管家六小时一轮），没有就得人去换。
fn successor_hint(paths: &Paths, active_sec: i64) -> &'static str {
    let active = fs::read(paths.file("keybox")).unwrap_or_default();
    let dir = paths.file("pool_dir");
    for e in crate::keybox::pool(paths) {
        let Ok(bytes) = fs::read(dir.join(&e.name)) else { continue };
        if bytes == active {
            continue;
        }
        let chain = crate::x509::analyze_xml(&String::from_utf8_lossy(&bytes));
        if chain.google_root && chain.not_after > active_sec {
            return "到期后会自动换到池里那份更晚的 Google 根";
        }
    }
    "池里没有更晚的 Google 根，到期后 STRONG 会掉；现在换一份长期有效的"
}

fn selftest(paths: &Paths) -> Option<BTreeMap<String, String>> {
    let bin = paths.moddir.join("bin/keylens-km-selftest");
    let keybox = paths.file("keybox");
    if !bin.is_file() || !keybox.is_file() {
        return None;
    }
    cached_selftest(paths, &bin, &keybox, Path::new("/proc/sys/kernel/random/boot_id"))
}

fn selftest_stamp(paths: &Paths, bin: &Path, keybox: &Path, boot_id: &Path) -> Option<String> {
    let boot = fs::read_to_string(boot_id).ok()?;
    if boot.trim().is_empty() {
        return None;
    }
    let mut stamp = format!("1:{}", boot.trim());
    let state_inputs = ["seed", "hal_info", "attest_ids", "rot"].map(|id| paths.file(id));
    for input in [bin, keybox].into_iter().chain(state_inputs.iter().map(|p| p.as_path())) {
        match fs::metadata(input) {
            Ok(m) => {
                use std::fmt::Write;
                let _ = write!(stamp, ":{},{},{},{},{}", m.dev(), m.ino(), m.len(), m.ctime(), m.ctime_nsec());
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => stamp.push_str(":missing"),
            Err(_) => return None,
        }
    }
    Some(stamp)
}

fn cached_selftest(paths: &Paths, bin: &Path, keybox: &Path, boot_id: &Path) -> Option<BTreeMap<String, String>> {
    use crate::state;

    let cache = paths.file("selftest_cache");
    let stamp = selftest_stamp(paths, bin, keybox, boot_id);
    if let Some(stamp) = &stamp {
        let cached = state::read_kv(&cache);
        if cached.get("stamp") == Some(stamp) && ids_selftest_passed(&cached) {
            return Some(cached);
        }
    }

    let out = Command::new(bin).arg(keybox).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    let mut map = BTreeMap::new();
    for line in text.lines() {
        if let Some((k, v)) = line.split_once('=') {
            map.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    // Cache only a complete pass observed with stable inputs. Transient failures can retry.
    if paths.home.is_dir() && out.status.success() && ids_selftest_passed(&map) {
        if let Some(stamp) = stamp.filter(|before| selftest_stamp(paths, bin, keybox, boot_id).as_ref() == Some(before)) {
            let body = state::kv_text(&[("stamp", &stamp), ("ids_match", "ok"), ("ids_echo", "ok")]);
            let _ = state::write_atomic(&cache, body.as_bytes(), "root:root", 0o600, None);
        }
    }
    Some(map)
}

fn ids_selftest_passed(result: &BTreeMap<String, String>) -> bool {
    ["ids_match", "ids_echo"].iter().all(|key| result.get(*key).is_some_and(|value| value == "ok"))
}

fn doctor(paths: &Paths) -> Result<J> {
    let mut rows: Vec<Row> = Vec::with_capacity(21);
    let prop = module_prop(paths);
    let version = prop.get("version").cloned().unwrap_or_default();
    let now_s = now_ms() / 1000;

    // 1 权限
    match crate::sys::self_uid() {
        Some(0) => rows.push(Row::ok("权限", "以 root 运行")),
        _ => rows.push(Row::bad("权限", "当前不是 root", "从管理器打开 WebUI")),
    }
    // 2 模块身份
    match prop.get("id").map(String::as_str) {
        Some("keylens") => rows.push(Row::ok("模块身份", format!("id=keylens · {version}"))),
        other => rows.push(Row::bad(
            "模块身份",
            format!("id={}", other.unwrap_or("读不到")),
            "重装 KeyLens 模块",
        )),
    }
    // 3 种子
    let seed_bytes = fs::metadata(paths.file("seed")).map(|m| m.len() as i64).unwrap_or(0);
    if seed_bytes >= 32 {
        rows.push(Row::ok("种子", format!("{seed_bytes} 字节")));
    } else {
        rows.push(Row::bad(
            "种子",
            "缺失或不足 32 字节",
            "重装模块或删除 /data/misc/keystore/.kl-seed 后运行 service",
        ));
    }
    // 4 软件库
    let modlib = paths.moddir.join("lib/libkeylens.so");
    let live = paths.file("keylens_so");
    let mapped = crate::sys::find_process("keystore2")
        .map(|p| crate::sys::process_mapped(p, ".kl-keylens.so"))
        .unwrap_or(false);
    if !modlib.exists() {
        rows.push(Row::bad("软件库", "模块库缺失", "重装模块"));
    } else if live.exists() {
        if fs::read(&modlib).ok() == fs::read(&live).ok() {
            rows.push(Row::ok("软件库", "模块库与正在使用的库一致"));
        } else {
            rows.push(Row::warn(
                "软件库",
                "当前库与模块库不一致",
                "重启 keystore2 或重启手机",
            ));
        }
    } else if mapped {
        if crate::boot::lib_mapped_stale(paths) {
            rows.push(Row::warn(
                "软件库",
                "运行中的库比模块库旧（升级后没重启 keystore2）",
                "重启 keystore2 或重新安装模块",
            ));
        } else {
            rows.push(Row::ok("软件库", "已注入，磁盘副本已删（只留映射）"));
        }
    } else {
        rows.push(Row::bad(
            "软件库",
            "keystore 侧没有库且未注入",
            "重启 keystore2 或重启手机",
        ));
    }
    // 5 证词版本
    let hal = crate::state::read_kv(&paths.file("hal_info"));
    let halv = hal.get("attest_version").cloned().unwrap_or_default();
    let status = crate::state::read_kv(&paths.file("status"));
    let tv = status.get("attest_version").cloned().unwrap_or_default();
    let patch = hal
        .get("os_patch")
        .filter(|s| s.len() == 6)
        .map(|s| format!("{}-{}", &s[..4], &s[4..]))
        .unwrap_or_default();
    if halv.is_empty() {
        rows.push(Row::warn("证词版本", "未写入", "运行 service 或重启手机"));
    } else if !tv.is_empty() && tv != halv {
        let tvn = tv.parse::<i64>().unwrap_or(0) / 100;
        let hvn = halv.parse::<i64>().unwrap_or(0) / 100;
        rows.push(Row::warn(
            "证词版本",
            format!("库 v{tvn} · 文件 v{hvn}"),
            "重启 keystore2 让新版本生效",
        ));
    } else {
        let mut s = format!("v{}", halv.parse::<i64>().unwrap_or(0) / 100);
        if !patch.is_empty() {
            s.push_str(&format!(" · 补丁 {patch}"));
        }
        rows.push(Row::ok("证词版本", s));
    }
    // 6 设备标识
    let idsn = file_lines(&paths.file("attest_ids"));
    let tids = status.get("attest_ids").cloned().unwrap_or_default();
    if idsn >= 6 {
        let detail = if tids.is_empty() {
            format!("{idsn} 项（含序列号）")
        } else if tids.parse::<usize>().ok() == Some(idsn) {
            format!("{idsn} 项（含序列号）· TA 已读到")
        } else {
            format!("文件 {idsn} 项 · TA 读到 {tids} 项")
        };
        if !tids.is_empty() && tids.parse::<usize>().ok() != Some(idsn) {
            rows.push(Row::warn("设备标识", detail, "重启 keystore2 让新标识生效"));
        } else {
            rows.push(Row::ok("设备标识", detail));
        }
    } else if idsn > 0 {
        rows.push(Row::warn("设备标识", format!("{idsn} 项"), "序列号/IMEI 可能读不到"));
    } else {
        rows.push(Row::warn("设备标识", "未写入", "运行 service 或重启手机"));
    }
    // 7 keystore2
    match keystore2_probe() {
        Some((p, true)) => rows.push(Row::ok("keystore2", format!("pid={p} · 已注入"))),
        Some((p, false)) => rows.push(Row::bad(
            "keystore2",
            format!("pid={p} · 未注入"),
            "运行 service 或重启手机",
        )),
        None => rows.push(Row::bad("keystore2", "进程不在", "检查 keystore2 是否正常")),
    }
    // 8 旧名残留
    let mut old = String::new();
    if std::path::Path::new("/data/adb/modules/keylens_keymint").exists() {
        old.push_str("旧模块目录");
    }
    if paths.ks.join(".kl-keymint.so").exists() {
        old.push_str(" 旧库文件");
    }
    if let Some((pid, _)) = keystore2_probe() {
        let maps = fs::read_to_string(format!("/proc/{pid}/maps")).unwrap_or_default();
        if maps.contains("kl-keymint") {
            old.push_str(" 旧注入");
        }
    }
    if old.is_empty() {
        rows.push(Row::ok("旧名残留", "clean"));
    } else {
        rows.push(Row::warn("旧名残留", old.trim().to_string(), "重启后由 service 清理"));
    }
    // 9 keybox
    let kb = paths.file("keybox");
    if !kb.exists() {
        rows.push(Row::bad("keybox", "文件缺失", "到 keybox 页安装一份"));
    } else if status.get("not_after").filter(|s| !s.is_empty()).is_none() {
        rows.push(Row::warn("keybox", "有文件但没有状态", "确认 hook 已注入"));
    } else {
        let ms = status.get("not_after").unwrap().parse::<i64>().unwrap_or(0);
        let sec = if ms > 10_000_000_000 { ms / 1000 } else { ms };
        let days = (sec - now_s).div_euclid(86_400);
        let row = if days < 0 {
            Row::bad(
                "keybox",
                format!("已过期 {} 天", -days),
                "出证会失败：换一份 keybox，再重启 keystore2（或重启手机）",
            )
        } else if days == 0 {
            let hours = (sec - now_s) / 3600;
            let hint = successor_hint(paths, sec);
            if hours < 1 {
                Row::warn("keybox", "还有 <1 小时到期", hint)
            } else {
                Row::warn("keybox", format!("还有 {hours} 小时到期"), hint)
            }
        } else if days <= 7 {
            Row::warn("keybox", format!("还有 {days} 天到期"), successor_hint(paths, sec))
        } else {
            Row::ok("keybox", format!("还有 {days} 天到期"))
        };
        rows.push(row);
    }
    // 10 keybox链 —— 自己解析 PEM/链关系，不依赖 selftest 二进制
    match fs::read(&kb) {
        Ok(bytes) => {
            let chain = crate::x509::analyze_xml(&String::from_utf8_lossy(&bytes));
            let root = if chain.root_cn.is_empty() { "无 CN".to_string() } else { chain.root_cn.clone() };
            if chain.certs < 2 {
                rows.push(Row::bad("keybox链", format!("只认出 {} 张证书 · 根={root}", chain.certs), "换成标准 PEM 格式的 keybox"));
            } else if !chain.linked {
                rows.push(Row::bad("keybox链", format!("{} 张 · 根={root} · 链不连续", chain.certs), "换一份完整链的 keybox"));
            } else if !chain.google_root {
                rows.push(Row::bad(
                    "keybox链",
                    format!("{} 张 · 根={root}（非 Google）· 链接完整", chain.certs),
                    "换一份 Google 根的 keybox，否则 STRONG 必红",
                ));
            } else {
                rows.push(Row::ok("keybox链", format!("{} 张 · 根={root} · 链接完整", chain.certs)));
            }
        }
        Err(_) => rows.push(Row::warn("keybox链", "读不到 keybox", "到 keybox 页安装一份")),
    }
    // 11 标识校验（真实的签名/校验只能由 selftest 二进制做）
    match selftest(paths) {
        Some(m) => {
            let im = m.get("ids_match").map(String::as_str).unwrap_or("");
            let ie = m.get("ids_echo").map(String::as_str).unwrap_or("");
            if im.is_empty() {
                rows.push(Row::warn("标识校验", "自检未产出结果", "看 keylens.log 或重装模块"));
            } else if im == "ok" && (ie.is_empty() || ie == "ok") {
                rows.push(Row::ok("标识校验", "本机标识可出证 · 请求的标识会回显进证书"));
            } else {
                rows.push(Row::bad(
                    "标识校验",
                    format!("match={} echo={}", if im.is_empty() { "?" } else { im }, if ie.is_empty() { "?" } else { ie }),
                    "检查 .kl-attest-ids 或重启 keystore2",
                ));
            }
        }
        None => rows.push(Row::warn("标识校验", "自检工具缺失", "重装模块")),
    }
    // 12 旧链（换 keybox 前后出证的 uid 差）
    if let (Ok(log), Ok(meta)) = (fs::read_to_string(paths.file("attest_log")), fs::metadata(&kb)) {
        let kcut = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        if kcut > 0 {
            // 按 uid 去重：日志里每次出证一行，同一应用会反复出现，
            // 直接数行会把「357 条记录」说成「357 个应用」。
            let mut old_u: BTreeSet<String> = BTreeSet::new();
            let mut new_u: BTreeSet<String> = BTreeSet::new();
            for line in log.lines() {
                let c: Vec<&str> = line.split('\t').collect();
                if c.len() < 4 || !matches!(c[3], "generate" | "import") {
                    continue;
                }
                if c[0].parse::<i64>().unwrap_or(0) < kcut {
                    old_u.insert(c[1].to_string());
                } else {
                    new_u.insert(c[1].to_string());
                }
            }
            let stale = old_u.difference(&new_u).count();
            if stale > 0 {
                rows.push(Row::warn(
                    "旧链",
                    format!("{stale} 个应用只有换 keybox 前的出证"),
                    "旧别名可能仍带旧链；可用 keylens-core keys uid=<uid> 重签（或重装该应用）",
                ));
            } else {
                rows.push(Row::ok("旧链", "没有换 keybox 前的残留"));
            }
        }
    }
    // 13 keybox池
    let pooln = file_lines(&paths.file("pool_dir").join("manifest.tsv"));
    if pooln > 0 {
        rows.push(Row::ok("keybox池", format!("{pooln} 份")));
    } else {
        rows.push(Row::warn("keybox池", "池子为空", "用 host 工具或本页安装 keybox"));
    }
    // 14 目标名单
    let list = fs::read_to_string(paths.file("targets")).unwrap_or_default();
    let n = list.lines().filter(|l| !l.trim().is_empty()).count();
    if n == 0 {
        rows.push(Row::warn("目标名单", "名单为空", "到目标名单页加入应用"));
    } else if !list.lines().any(|l| l.trim() == "com.google.android.gms") {
        rows.push(Row::warn(
            "目标名单",
            format!("{n} 个包 · GMS 不在名单里"),
            "到目标名单页加入 com.google.android.gms",
        ));
    } else {
        rows.push(Row::ok("目标名单", format!("{n} 个包")));
    }
    // 15 属性（优先读开机/应用时留下的缓存；缓存过期就现查一次并回写，免得下次又 fork getprop）
    // 用户主动关了属性伪装时不再比对——期望值还在，但没应用是有意的，报「不符」只会误导。
    const PROPS_CACHE_MAX_AGE_MS: i64 = 15 * 60 * 1000;
    if paths.file("props_off").exists() {
        rows.push(Row::ok("属性", "属性伪装已关闭，不做比对".to_string()));
    } else {
        let stale = match crate::props::cached_mismatch(paths, PROPS_CACHE_MAX_AGE_MS) {
            Some(n) => n,
            None => crate::props::refresh_cache(paths),
        };
        if stale == 0 {
            rows.push(Row::ok("属性", format!("{} 项与期望一致", props::expected(paths).len())));
        } else {
            rows.push(Row::warn(
                "属性",
                format!("{stale} 项与期望不符"),
                "到属性伪装页立即应用",
            ));
        }
    }
    // 16 身份一致性
    let id = crate::state::read_kv(&paths.file("identity"));
    let idman = id.get("MANUFACTURER").cloned().unwrap_or_default();
    let idmodel = id.get("MODEL").cloned().unwrap_or_default();
    let real_man = real_manufacturer();
    if !idman.is_empty() && !real_man.is_empty() && idman != real_man {
        rows.push(Row::warn(
            "身份一致性",
            format!("身份 {idmodel} / {idman} · 真机 {real_man}"),
            "Play 可能不核对，检测方可交叉核对原生字段",
        ));
    } else {
        rows.push(Row::ok("身份一致性", "与真机一致"));
    }
    // 17 补丁时效
    let sp = id.get("SECURITY_PATCH").cloned().unwrap_or_default();
    if sp.is_empty() {
        rows.push(Row::warn("补丁时效", "没有 SECURITY_PATCH", "在身份页补齐"));
    } else if let Some(age) = patch_age_days(&sp, now_s) {
        if age > 180 {
            rows.push(Row::warn("补丁时效", format!("身份补丁 {sp} · 已 {age} 天"), "换一份更新的身份"));
        } else {
            rows.push(Row::ok("补丁时效", format!("{sp} · {age} 天")));
        }
    } else {
        rows.push(Row::ok("补丁时效", &sp));
    }
    // 18 审计
    rows.push(Row::ok(
        "审计",
        format!("{} 条出证记录", file_lines(&paths.file("attest_log"))),
    ));
    // 19 watchdog
    let wpid = fs::read_to_string(paths.file("watchdog_pid"))
        .ok()
        .and_then(|s| s.trim().parse::<i32>().ok());
    match wpid.filter(|p| pid_alive(*p)) {
        Some(p) => rows.push(Row::ok("watchdog", format!("pid={p}"))),
        None => rows.push(Row::warn("watchdog", "未运行", "重启手机或运行 service")),
    }
    // 20 zygisk
    if crate::sys::find_process("zygiskd64-keylens").is_some() {
        rows.push(Row::ok("zygisk", "keylens 进程在跑"));
    } else if crate::sys::find_process("zygiskd64-keylens_keymint").is_some() {
        rows.push(Row::warn("zygisk", "还是旧 keylens_keymint 进程", "重启手机"));
    } else {
        rows.push(Row::warn("zygisk", "未运行", "确认 OnyxZygisk 已启用"));
    }
    // 21 三绿就绪（模块自己看得见的前置条件；与 `pi` 命令同一套判定）
    match crate::pi::inspect(paths) {
        Ok(v) => {
            if v.ready {
                rows.push(Row::ok("三绿就绪", "链到 Google 根 · 名单含 GMS/Vending"));
            } else {
                rows.push(Row::bad("三绿就绪", v.blockers.join("；"), "先修上面这些，再看本行"));
            }
        }
        Err(_) => rows.push(Row::warn("三绿就绪", "自检失败", "看 keylens.log")),
    }
    // 22 版本
    rows.push(Row::ok("版本", version));

    // 身份层作用域：开关开着却没有 Zygisk 时，per-app 伪装其实没生效（只剩全局属性）。
    let scope = crate::identity::scope(paths);
    let spoof_on = crate::identity::get(paths, "spoofBuild").as_deref() == Some("true")
        || crate::identity::get(paths, "spoofProps").as_deref() == Some("true");
    let zygisk_on = crate::sys::find_process("zygiskd64").is_some()
        || crate::sys::find_process("zygiskd64-keylens").is_some();
    if !spoof_on {
        rows.push(Row::ok("身份层", "per-app 伪装关着，只有全局属性"));
    } else if zygisk_on {
        rows.push(Row::ok("身份层", &format!("Zygisk 在跑 · 作用域 {scope}")));
    } else {
        rows.push(Row::warn(
            "身份层",
            "伪装开关开着但 Zygisk 没跑，per-app 伪装未生效",
            "装 Zygisk（Zygisk Next / OnyxZygisk）后重启",
        ));
    }
    let bad_n = rows.iter().filter(|r| r.status == "bad").count();
    let warn_n = rows.iter().filter(|r| r.status == "warn").count();
    let mut d = J::obj();
    d.uint("checks", rows.len() as u64)
        .uint("bad", bad_n as u64)
        .uint("warn", warn_n as u64)
        .uint("skip", 0u64)
        .boolean("healthy", bad_n == 0);
    d.arr_with("rows", |arr| {
        for r in &rows {
            let mut o = J::obj();
            o.str("name", r.name)
                .str("status", r.status)
                .str("detail", &r.detail)
                .str("hint", r.hint);
            arr.push_raw(&o.finish());
        }
    });
    Ok(d)
}

/// compat：换一台设备 / 换一个 ROM 时先跑它。
///
/// 模块只在 XQ-DQ72 + Android 17 上完整验证过；这里把「哪些环境假设被验证过」
/// 逐条量出来，让新机器上的失败能定位到具体一层，而不是笼统的「三绿没了」。
fn compat(paths: &Paths) -> Result<J> {
    let mut rows: Vec<Row> = Vec::with_capacity(9);

    // 1 架构：只有 arm64-v8a 的 zygisk 与 hook 模板（与 NeoZygisk 同取舍）。
    let abi = crate::sys::getprop_any("ro.product.cpu.abilist")
        .or_else(|| crate::sys::getprop_any("ro.product.cpu.abi"))
        .unwrap_or_default();
    if abi.contains("arm64-v8a") {
        rows.push(Row::ok("架构", format!("{abi} · 有 arm64-v8a")));
    } else {
        rows.push(Row::bad(
            "架构",
            if abi.is_empty() { "读不到 CPU 架构".to_string() } else { format!("{abi} · 没有 arm64-v8a") },
            "模块只支持 64 位 arm64（32 位已决定不做）",
        ));
    }

    // 2 系统版本：注入用 AIDL keystore2 + KeyMint HAL，Android 12 起才稳定。
    let sdk = crate::sys::getprop_any("ro.build.version.sdk")
        .and_then(|v| v.trim().parse::<i64>().ok())
        .unwrap_or(0);
    if sdk >= 31 {
        rows.push(Row::ok("系统版本", format!("SDK {sdk}")));
    } else if sdk > 0 {
        rows.push(Row::warn(
            "系统版本",
            format!("SDK {sdk}（低于 31）"),
            "Android 12 以下没有稳定的 AIDL keystore2 + KeyMint HAL v5，未验证",
        ));
    } else {
        rows.push(Row::bad("系统版本", "读不到 ro.build.version.sdk", "重刷或检查 build.prop"));
    }

    // 3 keystore2 进程与注入（旧 ROM 用的是 keystore + keymaster，本模块不覆盖）。
    match keystore2_probe() {
        Some((pid, true)) => {
            rows.push(Row::ok("keystore2", format!("pid {pid} · 已注入")));
        }
        Some((pid, false)) => {
            rows.push(Row::warn(
                "keystore2",
                format!("pid {pid} · 未注入"),
                "等 boot late / 管家重注入；一直不注入看 keylens.log",
            ));
        }
        None => rows.push(Row::bad(
            "keystore2",
            "进程不在",
            "这个 ROM 不是 AIDL keystore2（Android 11+ 默认），本模块不支持旧 keystore",
        )),
    }

    // 4 HAL 版本门禁：hook 跑在 keystore2 里，只能靠状态文件带出来。
    let hook = crate::state::read_kv(&paths.file("hook_state"));
    let hal = hook.get("hal_version").cloned().unwrap_or_default();
    let supported = hook.get("supported").map(|s| s == "1").unwrap_or(true);
    if hal.is_empty() {
        rows.push(Row::warn("KeyMint HAL", "状态文件里没有版本号", "重启一次让 hook 重新写状态"));
    } else if supported {
        rows.push(Row::ok("KeyMint HAL", format!("v{hal} · 门禁通过")));
    } else {
        rows.push(Row::bad(
            "KeyMint HAL",
            format!("v{hal} · 门禁拒绝"),
            "这版模块按 HAL v5 的接口出证；换 ROM 后先确认 vendor 的 keymint 版本",
        ));
    }

    // 5 SELinux：permissive 能跑，但反检测那层（私有目录 / 标签）意义会打折。
    match crate::sys::selinux_enforcing() {
        Some(true) => rows.push(Row::ok("SELinux", "enforcing")),
        Some(false) => rows.push(Row::warn(
            "SELinux",
            "permissive",
            "能跑，但「目录 0700 + 不写专属属性」这层掩护在 permissive ROM 上意义有限",
        )),
        None => rows.push(Row::warn("SELinux", "读不到状态", "检查 /sys/fs/selinux/enforce")),
    }

    // 6 身份层载体：zygisk 只有 arm64-v8a 这份。
    let zy = paths.moddir.join("zygisk/arm64-v8a.so");
    match fs::metadata(&zy) {
        Ok(m) if m.len() > 0 => rows.push(Row::ok("身份层文件", format!("zygisk/arm64-v8a.so {} 字节", m.len()))),
        _ => rows.push(Row::bad(
            "身份层文件",
            "zygisk/arm64-v8a.so 缺失",
            "重装模块；身份层（spoofBuild / spoofSignature）靠它",
        )),
    }

    // 7 当前 keybox：链必须是 Google 根，否则 STRONG 一定不过（换机时最容易踩）。
    match crate::keybox::active_name_public(paths) {
        Some(name) => match fs::read(paths.file("pool_dir").join(&name)) {
            Ok(bytes) => {
                let chain = crate::x509::analyze_xml(&String::from_utf8_lossy(&bytes));
                if chain.google_root {
                    rows.push(Row::ok("keybox", format!("{name} · {} 张 · Google 根", chain.certs)));
                } else {
                    rows.push(Row::bad(
                        "keybox",
                        format!("{name} · 根是 {}", if chain.root_cn.is_empty() { "未知" } else { &chain.root_cn }),
                        "导入一份 Google Key Attestation CA 链的 keybox",
                    ));
                }
            }
            Err(_) => rows.push(Row::bad("keybox", format!("{name} 读不出来"), "重装或重新导入")),
        },
        None => rows.push(Row::bad(
            "keybox",
            "没有生效的 keybox",
            "keybox-save 或 keybox-fetch 放一份",
        )),
    }

    // 8 身份一致性：伪装机型与真机不同是设计，不是错误；只提示「虚拟出的机型」。
    let ident = crate::identity::fields(paths);
    let model = ident.iter().find(|(k, _)| k == "MODEL").map(|(_, v)| v.clone()).unwrap_or_default();
    let real = real_manufacturer();
    rows.push(Row::ok(
        "身份",
        format!("伪装 {model} · 真机 {real}"),
    ));

    let bad_n = rows.iter().filter(|r| r.status == "bad").count();
    let warn_n = rows.iter().filter(|r| r.status == "warn").count();
    let mut d = J::obj();
    d.uint("checks", rows.len() as u64)
        .uint("bad", bad_n as u64)
        .uint("warn", warn_n as u64)
        .boolean("ready", bad_n == 0)
        .str(
            "note",
            "只在 XQ-DQ72 / Android 17 上完整验证过；换机后重点看架构、keystore2 注入、KeyMint HAL 三项",
        );
    d.arr_with("rows", |arr| {
        for r in &rows {
            let mut o = J::obj();
            o.str("name", r.name)
                .str("status", r.status)
                .str("detail", &r.detail)
                .str("hint", r.hint);
            arr.push_raw(&o.finish());
        }
    });
    Ok(d)
}

/// keystore2 的 pid 与「注入库是否已映射进来」。doctor 与 compat 都要问这一句，
/// 以前各写一遍（一个读 /proc/maps，一个走 sys::process_mapped），现在只留一份。
fn keystore2_probe() -> Option<(i32, bool)> {
    let pid = crate::sys::find_process("keystore2")?;
    Some((pid, crate::sys::process_mapped(pid, ".kl-keylens.so")))
}

/// 真机厂商名：先在各个分区的 build.prop 里找，找不到才 fork getprop
/// （doctor 少一次进程创建，真机上省 30ms 上下）。
fn real_manufacturer() -> String {
    for file in [
        "/system/build.prop",
        "/vendor/build.prop",
        "/product/build.prop",
        "/odm/build.prop",
        "/system_ext/build.prop",
    ] {
        if let Some(v) = getprop_in_file(file) {
            return v;
        }
    }
    crate::sys::getprop_any("ro.product.manufacturer").unwrap_or_default()
}

fn getprop_in_file(path: &str) -> Option<String> {
    for key in ["ro.product.manufacturer", "ro.product.vendor.manufacturer"] {
        if let Some(v) = crate::sys::read_prop_file(path, key) {
            if !v.trim().is_empty() {
                return Some(v.trim().to_string());
            }
        }
    }
    None
}

fn pid_alive(pid: i32) -> bool {
    std::path::Path::new(&format!("/proc/{pid}")).exists()
}

/// SECURITY_PATCH（YYYY-MM-DD / YYYYMMDD）→ 距离今天的天数。
fn patch_age_days(sp: &str, now_s: i64) -> Option<i64> {
    let digits: String = sp.chars().filter(|c| c.is_ascii_digit()).collect();
    if digits.len() < 6 {
        return None;
    }
    let y: i64 = digits[0..4].parse().ok()?;
    let m: i64 = digits[4..6].parse().ok()?;
    if !(1..=12).contains(&m) {
        return None;
    }
    let d: i64 = if digits.len() >= 8 { digits[6..8].parse().ok()? } else { 1 };
    // 民用历法 → 天：不想引 chrono，按 1970 起的闰年规则算。
    let mut days = 0i64;
    for year in 1970..y {
        days += if is_leap(year) { 366 } else { 365 };
    }
    for month in 1..m {
        days += days_in_month(y, month);
    }
    days += d - 1;
    Some((now_s / 86_400) - days)
}

fn is_leap(y: i64) -> bool {
    (y % 4 == 0 && y % 100 != 0) || y % 400 == 0
}

fn days_in_month(y: i64, m: i64) -> i64 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if is_leap(y) {
                29
            } else {
                28
            }
        }
        _ => 0,
    }
}

/// 供 attest 命令复用：verify boot 的期望值。
/// 优先级：boot.cache 里用户显式配置的 > keybox 叶证书的 attestation 扩展 > seed 派生。
pub fn boot_values(paths: &Paths) -> (String, String) {
    let cache = crate::state::read_kv(&paths.file("boot_cache"));
    let explicit_key = cache.get("bootkey").cloned().filter(|s| !s.is_empty());
    let explicit_hash = cache.get("boothash").cloned().filter(|s| !s.is_empty());
    if let (Some(k), Some(h)) = (explicit_key.clone(), explicit_hash.clone()) {
        return (k, h);
    }
    let rot = crate::rot::load(paths);
    let seed = fs::read(paths.file("seed")).unwrap_or_default();
    let key = explicit_key.unwrap_or_else(|| {
        rot.as_ref()
            .map(|r| r.vb_key.clone())
            .unwrap_or_else(|| sha256::derive_hex(&seed, "bootkey"))
    });
    let hash = explicit_hash.unwrap_or_else(|| {
        rot.as_ref()
            .map(|r| r.vb_hash.clone())
            .unwrap_or_else(|| sha256::derive_hex(&seed, "boothash"))
    });
    (key, hash)
}

/// 当前 ROT 的来源：`cache`（boot.cache 显式配置）/ `system`（本机真实 vbmeta）/
/// `keybox`（生效箱子的 attestation 扩展）/ `seed`（安装种子派生）。
pub fn boot_source(paths: &Paths) -> &'static str {
    let cache = crate::state::read_kv(&paths.file("boot_cache"));
    let has_cache = ["bootkey", "boothash"]
        .iter()
        .all(|k| cache.get(*k).map(|v| !v.is_empty()).unwrap_or(false));
    if has_cache {
        return "cache";
    }
    if crate::rot::load(paths).is_some() {
        return if crate::rot::mode(paths) == crate::rot::MODE_SYSTEM { "system" } else { "keybox" };
    }
    "seed"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selftest_cache_reuses_passes_and_retries_changed_inputs_or_failures() {
        use std::os::unix::fs::PermissionsExt;
        use std::time::{SystemTime, UNIX_EPOCH};

        let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("keylens-selftest-{}-{nonce}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let paths = Paths { home: dir.clone(), moddir: dir.clone(), ks: dir.clone() };
        let bin = dir.join("selftest");
        let boot_id = dir.join("boot_id");
        let keybox = paths.file("keybox");
        let ids = paths.file("attest_ids");
        let runs = dir.join("selftest.runs");
        fs::write(&boot_id, "boot-1").unwrap();
        fs::write(&keybox, "fixture").unwrap();
        fs::write(&bin, r#"#!/bin/sh
printf 'run\n' >> "$0.runs"
printf 'ids_match=ok\nids_echo=ok\n'
test ! -e "$0.fail"
"#).unwrap();
        fs::set_permissions(&bin, fs::Permissions::from_mode(0o700)).unwrap();
        let run = || cached_selftest(&paths, &bin, &keybox, &boot_id).unwrap();
        let count = || fs::read_to_string(&runs).unwrap().lines().count();
        assert!(ids_selftest_passed(&run()));
        assert!(ids_selftest_passed(&run()));
        assert_eq!(count(), 1);

        fs::write(&ids, "new state").unwrap();
        run();
        assert_eq!(count(), 2);
        fs::write(&keybox, "updated fixture").unwrap();
        run();
        assert_eq!(count(), 3);

        fs::write(&boot_id, "boot-2").unwrap();
        fs::write(dir.join("selftest.fail"), "").unwrap();
        run();
        run();
        assert_eq!(count(), 5);
        fs::remove_file(dir.join("selftest.fail")).unwrap();
        run();
        run();
        assert_eq!(count(), 6);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn patch_age_counts_days() {
        // 2026-11-01 00:00:00 UTC
        assert_eq!(patch_age_days("2026-11-01", 1_793_491_200), Some(0));
        assert_eq!(patch_age_days("2026-10-01", 1_793_491_200), Some(31));
        assert_eq!(patch_age_days("20261101", 1_793_491_200), Some(0));
        assert_eq!(patch_age_days("garbage", 0), None);
    }
}
